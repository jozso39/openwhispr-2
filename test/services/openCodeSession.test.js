const test = require("node:test");
const assert = require("node:assert/strict");

const loadSession = () => import("../../src/services/ai/openCodeSession.ts");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

test("isOpenCodeBase recognises OpenCode hosts and nothing else", async () => {
  const { isOpenCodeBase } = await loadSession();

  assert.equal(isOpenCodeBase("https://opencode.ai/zen/go/v1"), true);
  assert.equal(isOpenCodeBase("https://api.opencode.ai/zen/go/v1"), true);
  assert.equal(isOpenCodeBase("HTTPS://OpenCode.AI/zen/go/v1"), true);
  assert.equal(isOpenCodeBase("opencode.ai/zen/go/v1"), true);

  // A lookalike host must not borrow the header (and the session id with it).
  assert.equal(isOpenCodeBase("https://opencode.ai.evil.com/v1"), false);
  assert.equal(isOpenCodeBase("https://notopencode.ai/v1"), false);
  assert.equal(isOpenCodeBase("https://api.openai.com/v1"), false);
  assert.equal(isOpenCodeBase("not a url"), false);
  assert.equal(isOpenCodeBase(""), false);
  assert.equal(isOpenCodeBase(null), false);
  assert.equal(isOpenCodeBase(undefined), false);
});

test("openCodeSessionHeaders mints one id per call and stays empty elsewhere", async () => {
  const { openCodeSessionHeaders } = await loadSession();

  assert.deepEqual(openCodeSessionHeaders("https://api.openai.com/v1"), {});
  assert.deepEqual(openCodeSessionHeaders(undefined), {});

  const first = openCodeSessionHeaders("https://opencode.ai/zen/go/v1");
  const second = openCodeSessionHeaders("https://opencode.ai/zen/go/v1");
  assert.match(first["x-opencode-session"], UUID_RE);
  // Separate units of work are separate conversations.
  assert.notEqual(first["x-opencode-session"], second["x-opencode-session"]);
});

/** Drains an AI SDK stream and returns the headers the transport actually sent. */
