const test = require("node:test");
const assert = require("node:assert/strict");

test("a shorter waveform keeps the bar pitch and scales only its edge fades", async () => {
  const { WAVEFORM_BAR_COUNT, waveformEdgeFades, waveformLaneWidth } =
    await import("../../src/components/dictation/waveformMath.ts");

  assert.equal(waveformLaneWidth(WAVEFORM_BAR_COUNT), 74);
  assert.deepEqual(waveformEdgeFades(WAVEFORM_BAR_COUNT), { leftPx: 8, rightPx: 6 });

  assert.equal(waveformLaneWidth(11), 42);
  const short = waveformEdgeFades(11);
  assert.ok(Math.abs(short.leftPx - (8 * 42) / 74) < 1e-9);
  assert.ok(Math.abs(short.rightPx - (6 * 42) / 74) < 1e-9);
});
