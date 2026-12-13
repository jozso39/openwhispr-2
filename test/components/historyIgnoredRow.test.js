const test = require("node:test");
const assert = require("node:assert/strict");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

// A dictation the speech gate ignored is kept as a discarded row tagged
// SILENCE_GATE. Its text names the rule, the recording's length and the speech
// measured, not the generic "Discarded recording". Untranslated i18n fallback:
// t() returns the key, so the markup names the string shown.
async function renderDiscardedRow(t, { errorCode, errorMessage }) {
  installBrowserGlobals(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-history-ignored-row-test-",
  });
  const { default: TranscriptionItem } = await vite.ssrLoadModule(
    "/components/ui/TranscriptionItem.tsx"
  );
  return renderToStaticMarkup(
    createElement(TranscriptionItem, {
      item: {
        id: 1,
        text: "",
        raw_text: null,
        timestamp: "2026-12-13T10:00:00",
        created_at: "2026-12-13T10:00:00",
        has_audio: 1,
        audio_duration_ms: 2100,
        provider: null,
        model: null,
        status: "discarded",
        error_message: errorMessage,
        error_code: errorCode,
        client_transcription_id: "row-1",
        cloud_id: null,
        sync_status: "synced",
        deleted_at: null,
      },
      onCopy: () => {},
      onDelete: () => {},
    })
  );
}

const gateRecord = (rule, durationMs, speechMs) =>
  JSON.stringify({ rule, durationMs, speechMs, minRecordingMs: 250, minSpeechMs: 224 });

test("an ignored dictation's row names the rule, not a discarded recording", async (t) => {
  for (const [rule, speechMs, key] of [
    ["too_short", null, "silenceGate.tooShort"],
    ["too_little_speech", 192, "silenceGate.littleSpeech"],
    ["energy_silence", null, "silenceGate.energySilence"],
    ["empty_transcript", 640, "silenceGate.emptyTranscript"],
    ["empty_transcript", null, "silenceGate.emptyTranscriptNoSpeech"],
  ]) {
    const html = await renderDiscardedRow(t, {
      errorCode: "SILENCE_GATE",
      errorMessage: gateRecord(rule, 2100, speechMs),
    });
    assert.ok(html.includes("controlPanel.history.discarded.silenceGate.badge"), rule);
    assert.ok(html.includes(`controlPanel.history.discarded.${key}`), `${rule}: ${html}`);
    assert.ok(!html.includes("discarded.recordingWithDuration"), rule);
    assert.ok(!html.includes("discarded.recording<"), rule);
  }
});

test("other discarded rows keep the generic text", async (t) => {
  const html = await renderDiscardedRow(t, { errorCode: null, errorMessage: null });
  assert.ok(html.includes("controlPanel.history.discarded.badge"));
  assert.ok(html.includes("controlPanel.history.discarded.recordingWithDuration"));
  assert.ok(!html.includes("silenceGate"));
});
