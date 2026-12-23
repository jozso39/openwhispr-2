const { i18nMain } = require("./i18nMain");
const {
  LANGUAGE_PROFILE_CYCLE_SLOT,
  isLanguageProfileSlot,
  languageProfileSlot,
} = require("./languageProfileSlots");
const { createHotkeyRepeatGate } = require("./hotkeyRepeatGate");

// Shorter than the recording hotkeys' window, so that walking through several modes isn't
// swallowed, but past the first autorepeat of a held key (375 ms by default on macOS).
const CYCLE_REPEAT_WINDOW_MS = 450;

/**
 * Registers the modes' hotkeys. The renderer owns them (they are saved with the modes);
 * main only keeps the slots in step. Callers run this inside the hotkey queue.
 */
class LanguageProfileHotkeys {
  constructor(windowManager) {
    this.windowManager = windowManager;
    // What each slot was last asked for. A hotkey that failed at start-up is not tried,
    // and reported, again on every later edit of a mode.
    this.requested = new Map();
  }

  get hotkeyManager() {
    return this.windowManager.hotkeyManager;
  }

  _callbackFor(slotName, id) {
    if (slotName !== LANGUAGE_PROFILE_CYCLE_SLOT) {
      return this.windowManager.createHotkeyCallback({ languageProfileId: id });
    }
    const isPress = createHotkeyRepeatGate(CYCLE_REPEAT_WINDOW_MS);
    return () => {
      if (isPress()) this.windowManager.sendCycleLanguageProfile();
    };
  }

  _refusal(slotName, hotkey) {
    // GNOME, KDE, Hyprland and COSMIC shortcuts are bound to a fixed set of actions.
    if (this.hotkeyManager.isUsingNativeShortcut()) {
      return { success: false, error: i18nMain.t("hotkey.errors.modeHotkeyUnsupported") };
    }
    if (
      slotName !== LANGUAGE_PROFILE_CYCLE_SLOT &&
      this.windowManager.getActivationMode() === "push"
    ) {
      const failure = this.hotkeyManager.getHoldFailure(hotkey);
      if (failure) return { success: false, error: failure.error };
    }
    return null;
  }

  async _release(slotName) {
    if ((await this.hotkeyManager.unregisterSlot(slotName)) === false) return false;
    this.hotkeyManager.slots.delete(slotName);
    this.requested.delete(slotName);
    return true;
  }

  async _register(slotName, { id, name, hotkey }, options) {
    const refusal = this._refusal(slotName, hotkey);
    if (refusal) return refusal;
    const result = await this.hotkeyManager.registerSlot(
      slotName,
      hotkey,
      this._callbackFor(slotName, id),
      options
    );
    if (result.success) this._setLabel(slotName, name);
    return result;
  }

  _setLabel(slotName, name) {
    const slot = this.hotkeyManager.slots.get(slotName);
    if (slot && name) slot.label = name;
  }

  /** One hotkey the user just changed; an empty one clears it. */
  async update(slotName, profile) {
    if (!profile.hotkey) return { success: await this._release(slotName) };
    const result = await this._register(slotName, profile, { atomic: true });
    if (!result.success) return { success: false, message: result.error };
    this.requested.set(slotName, profile.hotkey);
    return { success: true };
  }

  updateProfile(profile) {
    return this.update(languageProfileSlot(profile.id), profile);
  }

  updateCycle(hotkey) {
    return this.update(LANGUAGE_PROFILE_CYCLE_SLOT, { hotkey });
  }

  /**
   * Brings every slot in line with the saved modes: at start-up, and after a change made
   * without a hotkey edit. Returns whether any slot changed.
   */
  async sync({ cycle, profiles }) {
    const wanted = new Map(
      profiles
        .filter(({ hotkey }) => hotkey)
        .map((profile) => [languageProfileSlot(profile.id), profile])
    );
    if (cycle) wanted.set(LANGUAGE_PROFILE_CYCLE_SLOT, { hotkey: cycle });

    // Release first, so two modes can trade hotkeys.
    const held = [...this.hotkeyManager.slots.keys()].filter(isLanguageProfileSlot);
    const outdated = held.filter(
      (slotName) => wanted.get(slotName)?.hotkey !== this.requested.get(slotName)
    );
    for (const slotName of outdated) await this._release(slotName);

    let changed = outdated.length > 0;
    for (const [slotName, profile] of wanted) {
      if (this.requested.get(slotName) === profile.hotkey) {
        this._setLabel(slotName, profile.name);
        continue;
      }
      this.requested.set(slotName, profile.hotkey);
      const result = await this._register(slotName, profile);
      this.hotkeyManager.notifyRestoreFailures(profile.hotkey, result);
      changed = true;
    }
    return changed;
  }
}

module.exports = LanguageProfileHotkeys;
