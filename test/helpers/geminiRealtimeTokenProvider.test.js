const test = require("node:test");
const assert = require("node:assert/strict");
const { REALTIME_TOKEN_PROVIDERS } = require("../../src/helpers/realtimeTokenProviders");

test("gemini-realtime token provider forwards supportsLivePartials and preserves compatibility with older API responses", async () => {
  const streamingToken = await REALTIME_TOKEN_PROVIDERS["gemini-realtime"](
    {
      postServerToken: async () => ({
        token: "gw-token-live",
        websocketUrl: "wss://gw.openwhispr.com/v1/gemini/live",
        model: "gemini-transcribe-live-1",
        routedBackend: "vertex-gemini-live",
        supportsLivePartials: true,
        cleanup: true,
        cleanupModel: "gemma-4-31b",
      }),
    },
    { mode: "openwhispr", purpose: "dictation", gatewayVersion: 1, language: "nl" },
    1
  );
  assert.equal(streamingToken.supportsLivePartials, true);
  assert.equal(streamingToken.routedBackend, "vertex-gemini-live");

  const batchedToken = await REALTIME_TOKEN_PROVIDERS["gemini-realtime"](
    {
      postServerToken: async () => ({
        token: "gw-token-batch",
        websocketUrl: "wss://gw.openwhispr.com/v1/gemini/live",
        model: "gpt-transcribe",
        routedBackend: "openai-gpt-transcribe",
        supportsLivePartials: false,
        cleanup: true,
      }),
    },
    { mode: "openwhispr", purpose: "dictation", gatewayVersion: 1, language: "ru" },
    1
  );
  assert.equal(batchedToken.supportsLivePartials, false);
  assert.equal(batchedToken.routedBackend, "openai-gpt-transcribe");

  const legacyServerToken = await REALTIME_TOKEN_PROVIDERS["gemini-realtime"](
    {
      postServerToken: async () => ({
        token: "gw-token-legacy",
        websocketUrl: "wss://gw.openwhispr.com/v1/gemini/live",
        model: "gpt-transcribe",
        routedBackend: "openai-gpt-transcribe",
        cleanup: false,
      }),
    },
    { mode: "openwhispr", purpose: "dictation", gatewayVersion: 1, language: "ru" },
    1
  );
  assert.equal("supportsLivePartials" in legacyServerToken, false);
  assert.equal(legacyServerToken.routedBackend, "openai-gpt-transcribe");
});
