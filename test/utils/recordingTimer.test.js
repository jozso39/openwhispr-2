const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/utils/recordingTimer.ts");

test("elapsed time reads m:ss and starts at 0:00", async () => {
  const { formatRecordingElapsed } = await load();

  assert.equal(formatRecordingElapsed(0), "0:00");
  assert.equal(formatRecordingElapsed(999), "0:00");
  assert.equal(formatRecordingElapsed(1000), "0:01");
  assert.equal(formatRecordingElapsed(59_999), "0:59");
  assert.equal(formatRecordingElapsed(60_000), "1:00");
  assert.equal(formatRecordingElapsed(9 * 60_000 + 59_000), "9:59");
  assert.equal(formatRecordingElapsed(10 * 60_000), "10:00");
});

test("minutes keep counting past an hour", async () => {
  const { formatRecordingElapsed } = await load();

  assert.equal(formatRecordingElapsed(3_599_000), "59:59");
  assert.equal(formatRecordingElapsed(3_600_000), "60:00");
  assert.equal(formatRecordingElapsed(75 * 60_000 + 3_000), "75:03");
  assert.equal(formatRecordingElapsed(100 * 60_000), "100:00");
});

test("a late tick still lands on the next second boundary", async () => {
  const { msUntilNextSecond } = await load();

  assert.equal(msUntilNextSecond(0), 1000);
  assert.equal(msUntilNextSecond(1000), 1000);
  assert.equal(msUntilNextSecond(1040), 960);
  assert.equal(msUntilNextSecond(2999), 1);
});
