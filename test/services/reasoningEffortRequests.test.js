const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

// The per-scope reasoning effort must reach every transport a scope can use:
// the Responses API body, Gemini's native thinkingConfig, and the AI SDK
// streaming requests behind the assistant panel and typed chat.

const CHOSEN = (reasoningEffort, extra = {}) => ({
  disableThinking: false,
  reasoningEffort,
  ...extra,
});

test("picker: offered for a registry model even with the toggle at its default", async () => {
  const { selectableReasoningEffort } = await import("../../src/services/ai/chatRequestBody.ts");

  assert.deepEqual(selectableReasoningEffort("openai", "gpt-5.5", { disableThinking: true }), {
    options: ["none", "low", "medium", "high", "xhigh"],
    defaultValue: "medium",
  });
  assert.equal(selectableReasoningEffort("openai", "gpt-4.1", {}), null);
});

test("picker: hidden for a Custom model while thinking is disabled", async () => {
  const { selectableReasoningEffort } = await import("../../src/services/ai/chatRequestBody.ts");

  assert.equal(selectableReasoningEffort("custom", "grok-4.3", { disableThinking: true }), null);
  assert.deepEqual(selectableReasoningEffort("custom", "grok-4.3", { disableThinking: false }), {
    options: ["none", "minimal", "low", "medium", "high", "xhigh"],
  });
});

test("picker: Custom and OpenRouter offer only what the model family accepts", async () => {
  const { selectableReasoningEffort } = await import("../../src/services/ai/chatRequestBody.ts");
  const on = { disableThinking: false };

  assert.deepEqual(selectableReasoningEffort("custom", "gpt-oss-20b", on).options, [
    "low",
    "medium",
    "high",
  ]);
  assert.deepEqual(selectableReasoningEffort("openrouter", "z-ai/glm-5.3", on).options, [
    "low",
    "high",
  ]);
  assert.equal(selectableReasoningEffort("custom", "qwen3:32b", on), null);
  assert.equal(selectableReasoningEffort("custom", "magistral-small-latest", on), null);
});

test("picker: Custom offers the levels its endpoint's host takes", async () => {
  const { selectableReasoningEffort } = await import("../../src/services/ai/chatRequestBody.ts");
  const on = { disableThinking: false };

  assert.deepEqual(
    selectableReasoningEffort("custom", "grok-4.7", on, "https://api.x.ai/v1").options,
    ["low", "medium", "high", "xhigh"]
  );
  // DeepSeek's API rejects "none" (#1260).
  assert.deepEqual(
    selectableReasoningEffort("custom", "deepseek-chat", on, "https://api.deepseek.com").options,
    ["low", "high"]
  );
});

test("picker: Custom and OpenRouter take a registry model's own levels", async () => {
  const { selectableReasoningEffort } = await import("../../src/services/ai/chatRequestBody.ts");
  const on = { disableThinking: false };

  // No "minimal" for gpt-5.5, and no server default named for an unknown server.
  assert.deepEqual(selectableReasoningEffort("custom", "gpt-5.5", on), {
    options: ["none", "low", "medium", "high", "xhigh"],
  });
  // A streamed Custom turn can't carry "max"; OpenRouter's reasoning object can.
  assert.deepEqual(selectableReasoningEffort("custom", "gpt-6-astra", on).options, [
    "low",
    "medium",
    "high",
    "xhigh",
  ]);
  assert.deepEqual(selectableReasoningEffort("openrouter", "openai/gpt-6-astra", on).options, [
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ]);
});

test("picker: the toggle Custom always shows hides the picker, registry model or not", async () => {
  const { chosenReasoningEffort, selectableReasoningEffort } =
    await import("../../src/services/ai/chatRequestBody.ts");

  assert.equal(selectableReasoningEffort("custom", "gpt-5.5", { disableThinking: true }), null);
  assert.equal(
    chosenReasoningEffort("custom", "gpt-5.5", { disableThinking: true, reasoningEffort: "high" }),
    undefined
  );
});

test("a level saved for a cloud provider never reaches a self-hosted server", async () => {
  const { chosenReasoningEffort, selectableReasoningEffort } =
    await import("../../src/services/ai/chatRequestBody.ts");
  const config = { disableThinking: false, reasoningEffort: "high" };

  assert.equal(chosenReasoningEffort("groq", "openai/gpt-oss-120b", config), "high");
  assert.equal(selectableReasoningEffort("lan", "openai/gpt-oss-120b", config), null);
  assert.equal(chosenReasoningEffort("lan", "openai/gpt-oss-120b", config), undefined);
});

for (const [host, endpoint, options, suppressed, savedNone, automatic] of [
  ["Tinfoil", "https://inference.tinfoil.sh/v1", ["low", "high"], "low", "high", "high"],
  ["Verda", "https://inference.verda.com/v1", ["none", "low", "high"], "none", "none", undefined],
]) {
  test(`Custom Kimi K3.1 on ${host} uses the same effort policy in Settings, Chat and Responses`, async () => {
    const { applyChatCompletionsParams, selectableReasoningEffort, responsesReasoningEffort } =
      await import("../../src/services/ai/chatRequestBody.ts");
    const model = "kimi-k3-1-pro";
    assert.deepEqual(selectableReasoningEffort("custom", model, {}, endpoint)?.options, options);

    for (const [config, expected] of [
      [{ disableThinking: true }, suppressed],
      [CHOSEN("none"), savedNone],
      [CHOSEN("low"), "low"],
      [{}, automatic],
    ]) {
      const body = { model, messages: [] };
      applyChatCompletionsParams(body, {
        model,
        provider: "custom",
        endpoint,
        config,
        maxTokens: 4096,
      });
      assert.equal(body.reasoning_effort, expected);
      assert.equal(responsesReasoningEffort(model, "custom", config, endpoint), expected);
    }
  });
}

test("Responses effort: OpenAI sends the chosen level the model offers", async () => {
  const { responsesReasoningEffort } = await import("../../src/services/ai/chatRequestBody.ts");

  assert.equal(responsesReasoningEffort("gpt-5.5", "openai", CHOSEN("high")), "high");
  assert.equal(responsesReasoningEffort("gpt-6-astra", "openai", CHOSEN("max")), "max");
  // GPT-6 Astra rejects "none", so a stored "none" from another model is dropped.
  assert.equal(responsesReasoningEffort("gpt-6-astra", "openai", CHOSEN("none")), undefined);
});

test("Responses effort: Auto leaves OpenAI at the server default, toggle or not", async () => {
  const { responsesReasoningEffort } = await import("../../src/services/ai/chatRequestBody.ts");

  assert.equal(responsesReasoningEffort("gpt-5.5", "openai", {}), undefined);
  assert.equal(responsesReasoningEffort("gpt-5.5", "openai", { disableThinking: true }), undefined);
  // An id the registry no longer lists: OpenAI hides the toggle, so its
  // default-on value never turns into "none".
  assert.equal(responsesReasoningEffort("gpt-5.4", "openai", { disableThinking: true }), undefined);
  assert.equal(responsesReasoningEffort("o4-mini", "openai", { disableThinking: true }), undefined);
});

test("Responses effort: a Custom endpoint sends any listed level (#791)", async () => {
  const { responsesReasoningEffort } = await import("../../src/services/ai/chatRequestBody.ts");

  assert.equal(responsesReasoningEffort("grok-4.3", "custom", CHOSEN("none")), "none");
  assert.equal(responsesReasoningEffort("grok-4.3", "custom", CHOSEN("max")), undefined);
});

test("Responses effort: the thinking toggle reaches a Custom endpoint's Responses API (#791)", async () => {
  const { responsesReasoningEffort } = await import("../../src/services/ai/chatRequestBody.ts");

  assert.equal(responsesReasoningEffort("grok-4.3", "custom", { disableThinking: true }), "none");
  // A family without an off switch keeps its floor.
  assert.equal(
    responsesReasoningEffort("gpt-oss-120b", "custom", { disableThinking: true }),
    "low"
  );
});

test("Gemini native: a chosen level becomes thinkingLevel; the toggle still wins", async (t) => {
  const { geminiProvider } = await import("../../src/services/ai/inferenceProviders/gemini.ts");
  const requests = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return Response.json({
      candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Clean text." }] } }],
    });
  });
  const call = (model, config) =>
    geminiProvider.call({
      text: "transcript",
      model,
      agentName: null,
      config,
      ctx: { getApiKey: async () => "test-key", getSystemPrompt: () => "Clean." },
    });

  await call("gemini-3.1-pro-preview", CHOSEN("medium"));
  assert.deepEqual(requests[0].generationConfig.thinkingConfig, {
    thinkingLevel: "medium",
    includeThoughts: false,
  });

  await call("gemini-3-flash-preview", { disableThinking: true, reasoningEffort: "high" });
  assert.deepEqual(requests[1].generationConfig.thinkingConfig, {
    thinkingLevel: "minimal",
    includeThoughts: false,
  });
});

test("Gemini 3.1 Flash Lite: no toggle, so a chosen level beats the minimal floor", async (t) => {
  const { selectableReasoningEffort } = await import("../../src/services/ai/chatRequestBody.ts");
  const { geminiProvider } = await import("../../src/services/ai/inferenceProviders/gemini.ts");
  const requests = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return Response.json({
      candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Clean text." }] } }],
    });
  });
  const call = (config) =>
    geminiProvider.call({
      text: "transcript",
      model: "gemini-3.1-flash-lite",
      agentName: null,
      config,
      ctx: { getApiKey: async () => "test-key", getSystemPrompt: () => "Clean." },
    });

  // The toggle is hidden for this model and stays at its default, on.
  assert.deepEqual(
    selectableReasoningEffort("gemini", "gemini-3.1-flash-lite", { disableThinking: true }),
    { options: ["minimal", "low", "medium", "high"] }
  );

  await call({ disableThinking: true, reasoningEffort: "low" });
  assert.equal(requests[0].generationConfig.thinkingConfig.thinkingLevel, "low");

  await call({ disableThinking: true });
  assert.equal(requests[1].generationConfig.thinkingConfig.thinkingLevel, "minimal");
});

// The AI SDK validates thinkingLevel against its own enum and throws before any
// request on a level it doesn't know; 3.0.88 had no xhigh (Gemini 4 Neon/Hydrogen).

test("settings: each scope keeps its own effort", async (t) => {
  installBrowserGlobals(t, {
    initialStorage: { _llmScopeKeysMigrated: "1", _dictationAgentSeeded: "1" },
  });
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-effort-settings-",
    resolveAlias: { "@": path.resolve(__dirname, "../../src") },
  });
  await vite.ssrLoadModule("/models/ModelRegistry.ts");
  const s = await vite.ssrLoadModule("/stores/settingsStore.ts");

  s.setResolvedLLMConfig("dictationCleanup", { reasoningEffort: "low" });
  assert.equal(localStorage.getItem("cleanupReasoningEffort"), "low");
  // Note formatting inherits cleanup's model, not its effort.
  let state = s.useSettingsStore.getState();
  assert.equal(s.selectResolvedLLMConfig(state, "noteFormatting").reasoningEffort, undefined);

  s.setResolvedLLMConfig("noteFormatting", { reasoningEffort: "high" });
  state = s.useSettingsStore.getState();
  assert.equal(s.selectResolvedLLMConfig(state, "dictationCleanup").reasoningEffort, "low");
  assert.equal(s.selectResolvedLLMConfig(state, "noteFormatting").reasoningEffort, "high");
});
