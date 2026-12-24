const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const v8 = require("node:v8");
const vm = require("node:vm");

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");

// Like Electron's: the page dies with its view, and doesn't keep the view alive itself.
const views = [];
let failLoad = false;
class WebContentsView {
  constructor() {
    const view = new WeakRef(this);
    const page = { closed: false };
    const alive = () => {
      if (!view.deref()) throw new Error("Object has been destroyed");
    };
    this.webContents = {
      loadFile: async () => {
        await collectGarbage();
        alive();
        if (failLoad) throw new Error("ERR_FAILED");
      },
      executeJavaScript: async () => {
        alive();
        return { theme: "dark" };
      },
      close: () => {
        alive();
        page.closed = true;
      },
      session: { flushStorageData() {} },
    };
    views.push({ view, page });
  }
}

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "electron") return { WebContentsView };
  return originalLoad.call(this, request, parent, isMain);
};
process.env.NODE_ENV = "test";
const { openRendererStorage } = require("../../src/helpers/rendererStorage.js");

// A WeakRef holds its target until the current task ends, so each round starts a new one.
async function collectGarbage() {
  for (let round = 0; round < 3; round += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    gc();
  }
}

// In its own function, so that nothing here still holds the storage afterwards.
async function useStorageAcrossCollections() {
  const storage = await openRendererStorage();
  await collectGarbage();
  assert.deepEqual(await storage.read(["theme"]), { theme: "dark" });
  await collectGarbage();
  await storage.write({ theme: "light" });
  await collectGarbage();
  storage.close();
}

test("the storage page survives garbage collection until it is closed", async () => {
  await useStorageAcrossCollections();

  const { view, page } = views.at(-1);
  assert.equal(page.closed, true);
  await collectGarbage();
  assert.equal(view.deref(), undefined, "a closed view is let go");
});

test("a storage page that fails to load is closed and let go", async (t) => {
  failLoad = true;
  t.after(() => (failLoad = false));
  await assert.rejects(openRendererStorage(), /ERR_FAILED/);

  const { view, page } = views.at(-1);
  assert.equal(page.closed, true);
  await collectGarbage();
  assert.equal(view.deref(), undefined);
});
