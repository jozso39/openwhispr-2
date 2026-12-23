// Hotkey slots for the language modes. Each mode with its own hotkey has a slot that
// records like "dictation" does (tap or hold); one shared slot only switches the mode.
const PROFILE_SLOT_PREFIX = "languageProfile:";
const LANGUAGE_PROFILE_CYCLE_SLOT = "languageProfileCycle";

const languageProfileSlot = (id) => `${PROFILE_SLOT_PREFIX}${id}`;

/** The mode a slot records in, or null for any other slot. */
const languageProfileIdOf = (slotName) =>
  slotName.startsWith(PROFILE_SLOT_PREFIX) ? slotName.slice(PROFILE_SLOT_PREFIX.length) : null;

const isLanguageProfileSlot = (slotName) =>
  slotName === LANGUAGE_PROFILE_CYCLE_SLOT || languageProfileIdOf(slotName) !== null;

/** Slots whose hotkey records a dictation, so they follow the Tap or Hold setting. */
const isDictationSlot = (slotName) =>
  slotName === "dictation" || languageProfileIdOf(slotName) !== null;

module.exports = {
  LANGUAGE_PROFILE_CYCLE_SLOT,
  isDictationSlot,
  isLanguageProfileSlot,
  languageProfileIdOf,
  languageProfileSlot,
};
