const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");
const { createRendererServer, installHappyDom } = require("../lib/rendererTestHarness");

async function mountTimer(t) {
  let root;
  t.after(() => root && React.act(() => root.unmount()));
  const dom = await installHappyDom(t);
  const vite = await createRendererServer(t, { cachePrefix: "openwhispr-recording-timer-" });
  const { RecordingTimer } = await vite.ssrLoadModule("/components/dictation/RecordingTimer.tsx");
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  root = createRoot(host);

  let now = 5000;
  let pending = null;
  t.mock.method(performance, "now", () => now);
  t.mock.method(globalThis, "setTimeout", (callback, delay) => (pending = { callback, delay }));
  t.mock.method(globalThis, "clearTimeout", (timer) => {
    if (timer === pending) pending = null;
  });
  const render = (running) =>
    React.act(() => root.render(React.createElement(RecordingTimer, { running })));
  return {
    render,
    text: () => host.textContent,
    ticking: () => pending !== null,
    // Runs the scheduled tick, `lateMs` after it was due.
    tick(lateMs = 0) {
      const { callback, delay } = pending;
      now += delay + lateMs;
      React.act(() => callback());
      return delay;
    },
  };
}

test("the timer starts at 0:00, freezes on stop and restarts at 0:00", async (t) => {
  const timer = await mountTimer(t);

  timer.render(false);
  assert.equal(timer.text(), "0:00");
  assert.equal(timer.ticking(), false);

  timer.render(true);
  assert.equal(timer.text(), "0:00");
  for (let second = 1; second <= 61; second += 1) timer.tick();
  assert.equal(timer.text(), "1:01");

  timer.render(false);
  assert.equal(timer.ticking(), false);
  assert.equal(timer.text(), "1:01", "the time fades out as it was, not as 0:00");

  timer.render(true);
  assert.equal(timer.text(), "0:00");
});

test("a late tick shows the real time and catches up with the next second", async (t) => {
  const timer = await mountTimer(t);

  timer.render(true);
  timer.tick(300);
  assert.equal(timer.text(), "0:01");
  assert.equal(timer.tick(), 700);
  assert.equal(timer.text(), "0:02");
});
