const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/helpers/localServerPolicy.js");

// Every scope off local: the baseline each test switches one scope away from.
const NOTHING_LOCAL = {
  useCleanupModel: true,
  cleanupMode: "openwhispr",
  cleanupModel: "",
  noteFormattingMode: "openwhispr",
  noteFormattingModel: "",
};

const LOCAL_CLEANUP = {
  ...NOTHING_LOCAL,
  cleanupMode: "local",
  cleanupModel: "qwen3-8b-q4_k_m",
};

test("a local scope pre-warms the model it selected", async () => {
  const { resolveLocalServerNeeds } = await load();

  assert.deepEqual(resolveLocalServerNeeds(LOCAL_CLEANUP), {
    cleanup: "qwen3-8b-q4_k_m",
    models: ["qwen3-8b-q4_k_m"],
  });
});

test("a local selection is recognized by its mode, not its provider id", async () => {
  const { resolveLocalServerNeeds } = await load();

  // Regression guard: scopes store the catalog family id (qwen, gemma, …) as
  // their provider, never the literal "local". Keying off the provider left
  // pre-warming permanently off and stopped the server for active local users.
  const needs = resolveLocalServerNeeds({ ...LOCAL_CLEANUP, cleanupProvider: "qwen" });

  assert.equal(needs.cleanup, "qwen3-8b-q4_k_m");
  assert.deepEqual(needs.models, ["qwen3-8b-q4_k_m"]);
});

test("a switched-off scope needs no server even with a local model selected", async () => {
  const { resolveLocalServerNeeds } = await load();

  assert.deepEqual(resolveLocalServerNeeds({ ...LOCAL_CLEANUP, useCleanupModel: false }), {
    cleanup: "",
    models: [],
  });
});

test("local mode without a downloaded model pre-warms nothing", async () => {
  const { resolveLocalServerNeeds } = await load();

  const needs = resolveLocalServerNeeds({ ...LOCAL_CLEANUP, cleanupModel: "  " });

  assert.equal(needs.cleanup, "");
  assert.deepEqual(needs.models, []);
});

test("the server has no consumer once no scope runs locally", async () => {
  const { resolveLocalServerNeeds } = await load();

  for (const mode of ["openwhispr", "providers", "self-hosted", "enterprise"]) {
    const needs = resolveLocalServerNeeds({
      ...NOTHING_LOCAL,
      cleanupMode: mode,
      cleanupModel: "gpt-5-mini",
      noteFormattingMode: mode,
      noteFormattingModel: "gpt-5-mini",
    });

    assert.deepEqual(needs, { cleanup: "", models: [] }, mode);
  }
});

// Moving cleanup to the cloud must not stop a server note formatting still uses.
test("a local note formatting scope still needs the server after cleanup leaves", async () => {
  const { resolveLocalServerNeeds } = await load();

  const needs = resolveLocalServerNeeds({
    ...NOTHING_LOCAL,
    cleanupMode: "providers",
    cleanupModel: "gpt-5-mini",
    noteFormattingMode: "local",
    noteFormattingModel: "gemma-4-e4b-it-q4_k_m",
  });

  assert.deepEqual(needs, { cleanup: "", models: ["gemma-4-e4b-it-q4_k_m"] });
});

test("scopes sharing a model list it once", async () => {
  const { resolveLocalServerNeeds } = await load();

  const shared = resolveLocalServerNeeds({
    ...LOCAL_CLEANUP,
    noteFormattingMode: "local",
    noteFormattingModel: "qwen3-8b-q4_k_m",
  });
  assert.deepEqual(shared.models, ["qwen3-8b-q4_k_m"]);

  const different = resolveLocalServerNeeds({
    ...LOCAL_CLEANUP,
    noteFormattingMode: "local",
    noteFormattingModel: "gemma-4-e4b-it-q4_k_m",
  });
  assert.deepEqual(different.models, ["qwen3-8b-q4_k_m", "gemma-4-e4b-it-q4_k_m"]);
});

test("the server keeps running while its loaded model is still needed", async () => {
  const { shouldStopLocalServer } = await load();

  const needs = { models: ["qwen3-8b-q4_k_m", "gemma-4-e4b-it-q4_k_m"] };

  assert.equal(shouldStopLocalServer(needs, "gemma-4-e4b-it-q4_k_m"), false);
});

test("the server stops when no scope needs the model it has loaded", async () => {
  const { shouldStopLocalServer } = await load();

  // The next request for the remaining local model reloads the server anyway,
  // so holding the stale model only keeps its memory in use.
  assert.equal(
    shouldStopLocalServer({ models: ["qwen3-8b-q4_k_m"] }, "gemma-4-e4b-it-q4_k_m"),
    true
  );
});

test("with no model loaded, the server stops only when nothing is needed", async () => {
  const { shouldStopLocalServer } = await load();

  assert.equal(shouldStopLocalServer({ models: [] }, null), true);
  assert.equal(shouldStopLocalServer({ models: ["qwen3-8b-q4_k_m"] }, null), false);
});

// --- launch pre-warm -----------------------------------------------------
//
// The server holds one model at a time. Pre-warming two different models at
// launch would load one only to replace it with the other, leaving whichever
// start ran second resident.

test("launch pre-warms the cleanup model", async () => {
  const { resolvePrewarmModel } = await load();

  assert.equal(
    resolvePrewarmModel({
      cleanupProvider: "local",
      cleanupModel: "qwen3-8b-q4_k_m",
    }),
    "qwen3-8b-q4_k_m"
  );
});

test("launch pre-warms nothing when no scope has a local model", async () => {
  const { resolvePrewarmModel } = await load();

  // A local provider without a model name has nothing to load.
  assert.equal(
    resolvePrewarmModel({
      cleanupProvider: "local",
      cleanupModel: "",
    }),
    ""
  );
});
