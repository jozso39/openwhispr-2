const test = require("node:test");
const assert = require("node:assert/strict");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

test("Tinfoil image input remains unwired in the shared dictation/chat capability gate", async (t) => {
  installBrowserGlobals(t);
  const vite = await createRendererServer(t);
  const { providerSupportsImages } = await vite.ssrLoadModule(
    "/services/ai/inferenceProviders/index.ts"
  );
  assert.equal(providerSupportsImages("tinfoil"), false);
  assert.equal(providerSupportsImages("openai"), true);
});
