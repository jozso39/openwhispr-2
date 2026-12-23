const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/utils/transcriptionPreview.ts");

test("live preview joins completed cloud turns with the current partial turn", async () => {
  const { buildLiveTranscriptionPreview } = await load();

  assert.equal(
    buildLiveTranscriptionPreview("First sentence.", "Second sentence"),
    "First sentence. Second sentence"
  );
  assert.equal(buildLiveTranscriptionPreview("", "  Starting now  "), "Starting now");
});

test("live preview keeps Chinese turns together while keeping Latin word spaces", async () => {
  const { buildLiveTranscriptionPreview } = await load();

  // A zh-TW dictation shows the same spacing rule as the pasted transcript (#3196).
  assert.equal(buildLiveTranscriptionPreview("現在語音", "識別"), "現在語音識別");
  assert.equal(buildLiveTranscriptionPreview("用 Gemini 3.5", "很快"), "用 Gemini 3.5 很快");
});
