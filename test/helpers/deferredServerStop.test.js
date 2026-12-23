const test = require("node:test");
const assert = require("node:assert/strict");
const { createDeferredServerStop } = require("../../src/helpers/deferredServerStop");

function setup(busy) {
  const state = { busy, stops: 0 };
  const serverStop = createDeferredServerStop({
    isBusy: () => state.busy,
    stop: () => state.stops++,
    pollIntervalMs: 100,
  });
  return { state, serverStop };
}

test("an idle speech server stops at once", () => {
  const { state, serverStop } = setup(false);
  serverStop.request();
  assert.equal(state.stops, 1);
});

test("a server a meeting is decoding on stops only once it is done", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { state, serverStop } = setup(true);
  serverStop.request();
  t.mock.timers.tick(300);
  assert.equal(state.stops, 0);
  state.busy = false;
  t.mock.timers.tick(100);
  assert.equal(state.stops, 1);
  t.mock.timers.tick(1000);
  assert.equal(state.stops, 1);
});

test("switching back to a mode on that engine keeps its server", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { state, serverStop } = setup(true);
  serverStop.request();
  serverStop.cancel();
  state.busy = false;
  t.mock.timers.tick(1000);
  assert.equal(state.stops, 0);
});
