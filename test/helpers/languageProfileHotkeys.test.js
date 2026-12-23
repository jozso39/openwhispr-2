const test = require("node:test");
const assert = require("node:assert/strict");

const HotkeyManager = require("../../src/helpers/hotkeyManager.js");
const LanguageProfileHotkeys = require("../../src/helpers/languageProfileHotkeys.js");

// A real HotkeyManager with only its operating-system edge replaced.
function makeHotkeys({ activationMode = "tap", taken = [] } = {}) {
  const manager = new HotkeyManager();
  const failures = [];
  manager.slots.set("dictation", { hotkeys: ["F8"], callback: () => {}, accelerators: ["F8"] });
  manager.activationMode = activationMode;
  manager.registerSlot = async function (slotName, hotkey, callback) {
    const conflict = this._findSlotConflict(slotName, hotkey);
    if (conflict) return conflict;
    if (taken.includes(hotkey)) return { success: false, error: "taken" };
    this.slots.set(slotName, { hotkeys: [hotkey], callback, accelerators: [null] });
    return { success: true, hotkey };
  };
  manager.notifyHotkeyFailure = (hotkey) => failures.push(hotkey);
  const sent = [];
  const windowManager = {
    hotkeyManager: manager,
    getActivationMode: () => activationMode,
    createHotkeyCallback: (start) => () => sent.push(["dictate", start]),
    sendCycleLanguageProfile: () => sent.push(["cycle"]),
  };
  return { manager, failures, sent, hotkeys: new LanguageProfileHotkeys(windowManager) };
}

const EN = { id: "en", name: "English", hotkey: "F9" };

test("a mode's hotkey records in that mode and the shared one only switches", async () => {
  const { manager, hotkeys, sent } = makeHotkeys();
  assert.deepEqual(await hotkeys.updateProfile(EN), { success: true });
  assert.deepEqual(await hotkeys.updateCycle("F10"), { success: true });

  assert.deepEqual(manager.getDictationStart("F9"), { languageProfileId: "en" });
  assert.deepEqual(manager.getDictationStart("F8"), {});
  assert.equal(manager.getDictationStart("F10"), null);
  assert.equal(manager.isLanguageProfileCycleKey("F10"), true);

  manager.slots.get("languageProfile:en").callback();
  manager.slots.get("languageProfileCycle").callback();
  assert.deepEqual(sent, [["dictate", { languageProfileId: "en" }], ["cycle"]]);
});

test("a mode can sit on Globe, which macOS then leaves to the app", async () => {
  const { manager, hotkeys } = makeHotkeys();
  await hotkeys.updateProfile({ ...EN, hotkey: "Fn" });
  assert.deepEqual(manager.getDictationStart("GLOBE"), { languageProfileId: "en" });
  const config = manager.getMacNativeListenerConfig(manager.getMacNativeHotkeySlots());
  assert.equal(config.suppressGlobeAction, true);
});

test("in Hold the listeners watch the modes' keys, never the switch key", async () => {
  const { manager, hotkeys } = makeHotkeys();
  await hotkeys.updateProfile(EN);
  await hotkeys.updateCycle("F10");
  manager.slots.get("languageProfile:en").accelerators = ["F9"];
  manager.slots.get("languageProfileCycle").accelerators = ["F10"];
  assert.deepEqual(manager.getNativeListenerKeys("push"), ["F8", "F9"]);
  assert.deepEqual(manager.getNativeListenerKeys("tap"), []);
});

test("a conflict names the mode, not its internal slot", async () => {
  const { hotkeys } = makeHotkeys();
  await hotkeys.updateProfile(EN);
  const refused = await hotkeys.updateProfile({ id: "sk", name: "Slovak", hotkey: "F9" });
  assert.equal(refused.success, false);
  assert.match(refused.message, /English/);
});

test("a key that cannot hold is refused for a mode while Hold is on", async () => {
  const { manager, hotkeys } = makeHotkeys({ activationMode: "push" });
  manager.getHoldFailure = (hotkey) => (hotkey === "F9" ? { hotkey, error: "cannot hold" } : null);
  assert.deepEqual(await hotkeys.updateProfile(EN), { success: false, message: "cannot hold" });
  assert.deepEqual(await hotkeys.updateCycle("F9"), { success: true });
});

test("Hold is refused while a mode's hotkey cannot hold", async () => {
  const { manager, hotkeys, failures } = makeHotkeys();
  await hotkeys.updateProfile(EN);
  manager._getHotkeyHoldFailure = (hotkey) =>
    hotkey === "F9" ? { hotkey, error: "cannot hold" } : null;
  assert.equal(await manager.setActivationMode("push"), false);
  assert.deepEqual(failures, ["F9"]);
  await hotkeys.updateProfile({ ...EN, hotkey: "" });
  assert.equal(await manager.setActivationMode("push"), true);
});

test("desktop-managed shortcuts refuse a mode hotkey but let one be cleared", async () => {
  const { manager, hotkeys } = makeHotkeys();
  manager.isUsingNativeShortcut = () => true;
  assert.equal((await hotkeys.updateProfile(EN)).success, false);
  assert.equal((await hotkeys.updateCycle("F10")).success, false);
  assert.equal((await hotkeys.updateProfile({ ...EN, hotkey: "" })).success, true);
});

test("start-up registers every saved hotkey, and repeating it changes nothing", async () => {
  const { manager, hotkeys } = makeHotkeys();
  const saved = { cycle: "F10", profiles: [EN, { id: "sk", name: "Slovak", hotkey: "" }] };
  assert.equal(await hotkeys.sync(saved), true);
  const slot = manager.slots.get("languageProfile:en");
  assert.equal(await hotkeys.sync(saved), false);
  assert.equal(manager.slots.get("languageProfile:en"), slot);
  assert.equal(manager.slots.has("languageProfile:sk"), false);
});

test("a rename reaches conflict messages without touching the hotkey", async () => {
  const { manager, hotkeys } = makeHotkeys();
  await hotkeys.sync({ cycle: "", profiles: [EN] });
  assert.equal(await hotkeys.sync({ cycle: "", profiles: [{ ...EN, name: "Work" }] }), false);
  assert.match(manager._findSlotConflict("meeting", "F9").error, /Work/);
});

test("two modes can trade hotkeys, and a deleted one gives its key back", async () => {
  const { manager, hotkeys } = makeHotkeys();
  const SK = { id: "sk", name: "Slovak", hotkey: "F11" };
  await hotkeys.sync({ cycle: "", profiles: [EN, SK] });
  await hotkeys.sync({
    cycle: "",
    profiles: [
      { ...EN, hotkey: "F11" },
      { ...SK, hotkey: "F9" },
    ],
  });
  assert.deepEqual(manager.getDictationStart("F9"), { languageProfileId: "sk" });
  assert.deepEqual(manager.getDictationStart("F11"), { languageProfileId: "en" });
  await hotkeys.sync({ cycle: "", profiles: [EN] });
  assert.equal(manager.getDictationStart("F11"), null);
});

test("a hotkey that fails at start-up is reported once", async () => {
  const { hotkeys, failures } = makeHotkeys({ taken: ["F9"] });
  await hotkeys.sync({ cycle: "", profiles: [EN] });
  await hotkeys.sync({ cycle: "", profiles: [{ ...EN, name: "Work" }] });
  assert.deepEqual(failures, ["F9"]);
});
