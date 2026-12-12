// Zero already means "store no audio", and dictation only saves a recording
// when the value is positive, so "keep forever" is a number of days no
// recording reaches. ESM so Settings (renderer) and the sweep (main, via
// require(esm)) read the same value.
export const KEEP_AUDIO_FOREVER_DAYS = 36500;

export const audioNeverExpires = (days) => days >= KEEP_AUDIO_FOREVER_DAYS;
