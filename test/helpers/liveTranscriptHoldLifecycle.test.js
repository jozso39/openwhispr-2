const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");
const {
  createRendererServer,
  installBrowserGlobals,
  installHookDom,
} = require("../lib/rendererTestHarness");

const FINAL_HIDE_MS = 4000;
const CLOSE_UNMOUNT_MS = 320;

function capturePanelTimers(t) {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const timers = [];
  globalThis.setTimeout = (callback, delay) => {
    const timer = { callback, delay, cancelled: false };
    timers.push(timer);
    return timer;
  };
  globalThis.clearTimeout = (timer) => {
    if (timer && typeof timer === "object" && "cancelled" in timer) {
      timer.cancelled = true;
      return;
    }
    originalClearTimeout(timer);
  };
  t.after(() => {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  });
  return (delay = FINAL_HIDE_MS) =>
    timers.findLast((timer) => timer.delay === delay && !timer.cancelled);
}

async function mountLiveTranscript(t, initialProps = {}) {
  let root = null;
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
  });
  installBrowserGlobals(t);
  const container = installHookDom(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-live-transcript-hold-test-",
  });
  const { useLiveTranscriptPanel } = await vite.ssrLoadModule("/hooks/useLiveTranscriptPanel.js");
  let props = {
    resizeToContent: async () => ({ success: true }),
    onWillOpen: () => {},
    isRecording: false,
    ...initialProps,
  };
  let panel;
  function Harness() {
    panel = useLiveTranscriptPanel(props);
    return null;
  }

  root = createRoot(container);
  await React.act(async () => {
    root.render(React.createElement(Harness));
  });
  return {
    getPanel: () => panel,
    rerender: async (nextProps) => {
      props = { ...props, ...nextProps };
      await React.act(async () => root.render(React.createElement(Harness)));
    },
  };
}

function capturePresentationClock(t) {
  const original = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  const timers = new Map();
  let time = 0;
  let nextId = 1;
  globalThis.setTimeout = (callback, delay = 0) => {
    const id = nextId++;
    timers.set(id, { at: time + delay, callback });
    return id;
  };
  globalThis.clearTimeout = (id) => timers.delete(id);
  globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(time), 16);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  t.after(() => Object.assign(globalThis, original));

  return async (duration) => {
    const end = time + duration;
    for (let steps = 0; steps < 1000; steps += 1) {
      const next = [...timers]
        .filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) {
        time = end;
        return;
      }
      const [id, timer] = next;
      time = timer.at;
      timers.delete(id);
      await React.act(async () => {
        // Async measurement callbacks can schedule another animation frame;
        // advance that frame below instead of waiting for it inside this step.
        timer.callback();
      });
    }
    assert.fail("Presentation clock did not settle");
  };
}

test("a transcript card still up when the next recording starts goes away", async (t) => {
  const { getPanel, rerender } = await mountLiveTranscript(t);
  const advance = capturePresentationClock(t);

  await React.act(async () => getPanel().showFinalText("first dictation", { hideAfterMs: 20000 }));
  await advance(2200);
  assert.equal(getPanel().text, "first dictation");
  assert.equal(getPanel().entrancePhase, "content");

  await rerender({ isRecording: true });
  assert.equal(getPanel().open, false, "the recording shows only its timer");
  await advance(400);
  assert.equal(getPanel().mounted, false);
  assert.equal(getPanel().text, "");

  await rerender({ isRecording: false });
  await React.act(async () => getPanel().showFinalText("second dictation"));
  await advance(2200);
  assert.equal(getPanel().open, true);
  assert.equal(getPanel().text, "second dictation");
});

test("a recording that starts during the card's entrance stops it, and the next card still opens", async (t) => {
  let entrances = 0;
  const { getPanel, rerender } = await mountLiveTranscript(t, { onWillOpen: () => entrances++ });
  const advance = capturePresentationClock(t);

  await React.act(async () => getPanel().showFinalText("first dictation"));
  await advance(100);
  await rerender({ isRecording: true });
  await advance(2200);
  assert.equal(getPanel().mounted, false);

  await rerender({ isRecording: false });
  await React.act(async () => getPanel().showFinalText("second dictation"));
  await advance(2200);
  assert.equal(getPanel().text, "second dictation");
  assert.equal(entrances, 2);
});

async function showNextFinalAndRunHide(panel, getFinalHideTimer) {
  await React.act(async () => {
    panel.showFinalText("next result");
  });
  const finalHideTimer = getFinalHideTimer();
  assert.ok(finalHideTimer, "fixture setup: the next final result must schedule its hide");
  await React.act(async () => finalHideTimer.callback());
}

test("closing a held final releases the hold before the next final result", async (t) => {
  const { getPanel } = await mountLiveTranscript(t);
  const getFinalHideTimer = capturePanelTimers(t);

  getPanel().holdFinal(true);
  await React.act(async () => getPanel().close());
  await showNextFinalAndRunHide(getPanel(), getFinalHideTimer);

  assert.equal(getPanel().openRef.current, false);
});

test("replacing a held final with an error releases the hold before the next result", async (t) => {
  const { getPanel } = await mountLiveTranscript(t);
  const getFinalHideTimer = capturePanelTimers(t);

  getPanel().holdFinal(true);
  await React.act(async () => getPanel().dismissForError());
  await showNextFinalAndRunHide(getPanel(), getFinalHideTimer);

  assert.equal(getPanel().openRef.current, false);
});

test("a new recording releases a hold inherited from the prior session", async (t) => {
  const { getPanel, rerender } = await mountLiveTranscript(t);
  const getFinalHideTimer = capturePanelTimers(t);

  getPanel().holdFinal(true);
  await rerender({ isRecording: true });
  await rerender({ isRecording: false });
  await showNextFinalAndRunHide(getPanel(), getFinalHideTimer);

  assert.equal(getPanel().openRef.current, false);
});

test("hovering a final transcript pauses its active hide countdown and leaving restarts it", async (t) => {
  const { getPanel } = await mountLiveTranscript(t);
  const getFinalHideTimer = capturePanelTimers(t);

  await React.act(async () => getPanel().showFinalText("finished transcript"));
  const activeHideTimer = getFinalHideTimer();
  assert.ok(activeHideTimer, "fixture setup: a final result must schedule its hide");

  getPanel().holdFinal(true);

  assert.equal(activeHideTimer.cancelled, true);
  await React.act(async () => activeHideTimer.callback());
  assert.equal(getPanel().openRef.current, true);

  getPanel().holdFinal(false);
  const resumedHideTimer = getFinalHideTimer();
  assert.ok(resumedHideTimer, "leaving the hovered final must schedule a fresh hide");
  assert.notEqual(resumedHideTimer, activeHideTimer);
  assert.equal(resumedHideTimer.delay, FINAL_HIDE_MS);

  await React.act(async () => resumedHideTimer.callback());
  assert.equal(getPanel().openRef.current, false);
});

const UNPASTED_CARD_MS = 20000;
const showUnpasted = (panel) =>
  React.act(async () =>
    panel.showFinalText("dictated with nothing focused", {
      notice: "Not pasted",
      hideAfterMs: UNPASTED_CARD_MS,
    })
  );

test("a transcript that was not pasted opens the panel with its notice and a longer countdown", async (t) => {
  const { getPanel } = await mountLiveTranscript(t);
  const getHideTimer = capturePanelTimers(t);

  await showUnpasted(getPanel());

  assert.equal(getPanel().openRef.current, true);
  assert.equal(getPanel().notice, "Not pasted");
  assert.equal(getHideTimer(), undefined, "the short final flash must not close the card");
  const hideTimer = getHideTimer(UNPASTED_CARD_MS);
  assert.ok(hideTimer);

  await React.act(async () => hideTimer.callback());
  assert.equal(getPanel().openRef.current, false);
});

test("the pointer over an unpasted transcript pauses its countdown, and leaving restarts it in full", async (t) => {
  const { getPanel } = await mountLiveTranscript(t);
  const getHideTimer = capturePanelTimers(t);

  await showUnpasted(getPanel());
  const firstTimer = getHideTimer(UNPASTED_CARD_MS);
  getPanel().holdFinal(true);
  assert.equal(firstTimer.cancelled, true);
  assert.equal(getHideTimer(UNPASTED_CARD_MS), undefined);

  getPanel().holdFinal(false);
  const resumedTimer = getHideTimer(UNPASTED_CARD_MS);
  assert.ok(resumedTimer);
  assert.equal(getPanel().openRef.current, true);
});

test("closing an unpasted transcript dismisses it and cancels its countdown", async (t) => {
  const { getPanel } = await mountLiveTranscript(t);
  const getHideTimer = capturePanelTimers(t);

  await showUnpasted(getPanel());
  await React.act(async () => getPanel().close());

  assert.equal(getPanel().openRef.current, false);
  assert.equal(getHideTimer(UNPASTED_CARD_MS), undefined);
});

test("the next dictation drops the notice and the longer countdown", async (t) => {
  const { getPanel, rerender } = await mountLiveTranscript(t);
  const getHideTimer = capturePanelTimers(t);

  await showUnpasted(getPanel());
  await rerender({ isRecording: true });
  assert.equal(getPanel().openRef.current, false);
  assert.equal(getHideTimer(UNPASTED_CARD_MS), undefined);
  await React.act(async () => getHideTimer(CLOSE_UNMOUNT_MS).callback());
  assert.equal(getPanel().notice, "");

  await rerender({ isRecording: false });
  await React.act(async () => getPanel().showFinalText("a pasted dictation's transcript"));
  assert.equal(getPanel().notice, "");
  assert.ok(getHideTimer(), "an ordinary final keeps the short flash");
  assert.equal(getHideTimer(UNPASTED_CARD_MS), undefined);
});
