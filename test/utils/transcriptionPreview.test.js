const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/utils/transcriptionPreview.ts");

test("live transcription preview remains available for local transcription", async () => {
  const { supportsLiveTranscriptionPreview } = await load();

  assert.equal(supportsLiveTranscriptionPreview("local"), true);
});

test("managed OpenWhispr Cloud advertises live transcription preview", async () => {
  const { supportsLiveTranscriptionPreview } = await load();

  assert.equal(supportsLiveTranscriptionPreview("openwhispr", false), true);
  assert.equal(supportsLiveTranscriptionPreview("openwhispr", true), true);
});

test("BYOK preview availability follows the selected model's streaming capability", async () => {
  const { supportsLiveTranscriptionPreview } = await load();

  assert.equal(supportsLiveTranscriptionPreview("providers", true), true);
  assert.equal(supportsLiveTranscriptionPreview("providers", false), false);
});

test("batch-only self-hosted transcription does not advertise live preview", async () => {
  const { supportsLiveTranscriptionPreview } = await load();

  assert.equal(supportsLiveTranscriptionPreview("self-hosted", true), false);
});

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

test("streaming preview runs for BYOK and live-partial OpenWhispr Cloud routes, while suppressing micro-batched routes", async () => {
  const { shouldShowStreamingPreview } = await load();

  assert.equal(shouldShowStreamingPreview(true, "byok", true), true);
  assert.equal(shouldShowStreamingPreview(true, "byok", false), true);
  assert.equal(shouldShowStreamingPreview(true, "openwhispr", true), true);
  assert.equal(shouldShowStreamingPreview(true, "openwhispr"), true);
  assert.equal(shouldShowStreamingPreview(true, "openwhispr", false), false);
  assert.equal(shouldShowStreamingPreview(false, "openwhispr", true), false);
  assert.equal(shouldShowStreamingPreview(false, "byok"), false);
});
