const test = require("node:test");
const assert = require("node:assert/strict");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

test("analytics refreshes on mount and after every local change, until disposed", async (t) => {
  let localChangeListener;
  let localListenerDisposed = false;
  installBrowserGlobals(t, {
    window: {
      electronAPI: {
        onAnalyticsChanged: (listener) => {
          localChangeListener = listener;
          return () => {
            localListenerDisposed = true;
          };
        },
      },
    },
  });
  const vite = await createRendererServer(t);
  const { subscribeToAnalyticsRefresh } = await vite.ssrLoadModule("/services/AnalyticsService.ts");
  let refreshes = 0;
  const dispose = subscribeToAnalyticsRefresh(() => {
    refreshes += 1;
  });

  assert.equal(refreshes, 1, "the mounted view loads immediately");
  await Promise.resolve();
  localChangeListener();
  assert.equal(refreshes, 2);
  await Promise.resolve();

  dispose();
  assert.equal(localListenerDisposed, true);
  localChangeListener();
  assert.equal(refreshes, 2, "a disposed view stops refreshing");
});

test("analytics refresh serializes triggers and runs one trailing refresh", async (t) => {
  let localChangeListener;
  let releaseFirstRefresh;
  installBrowserGlobals(t, {
    window: {
      electronAPI: {
        onAnalyticsChanged: (listener) => {
          localChangeListener = listener;
          return () => {};
        },
      },
    },
  });
  const vite = await createRendererServer(t);
  const { subscribeToAnalyticsRefresh } = await vite.ssrLoadModule("/services/AnalyticsService.ts");
  let activeRefreshes = 0;
  let refreshes = 0;
  let maximumConcurrentRefreshes = 0;
  const dispose = subscribeToAnalyticsRefresh(async () => {
    refreshes += 1;
    activeRefreshes += 1;
    maximumConcurrentRefreshes = Math.max(maximumConcurrentRefreshes, activeRefreshes);
    if (refreshes === 1) {
      await new Promise((resolve) => {
        releaseFirstRefresh = resolve;
      });
    }
    activeRefreshes -= 1;
  });

  assert.equal(refreshes, 1);
  localChangeListener();
  localChangeListener();
  assert.equal(refreshes, 1, "new triggers wait for the active refresh");

  releaseFirstRefresh();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(refreshes, 2, "multiple waiting triggers collapse into one trailing refresh");
  assert.equal(maximumConcurrentRefreshes, 1);
  dispose();
});
