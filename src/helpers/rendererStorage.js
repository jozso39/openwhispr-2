const path = require("path");
const DevServerManager = require("./devServerManager");

const OPEN_TIMEOUT_MS = 20_000;

// Electron destroys a view's page as soon as the view is garbage-collected, and holding the
// page alone doesn't stop that. So each view stays here until it is closed.
const openViews = new Set();

// Runs in the page. Takes the values to store by key (null removes one).
/* global localStorage */
function writeEntries(entries) {
  // Everything goes before anything comes, so the two sets never have to fit together.
  for (const key of Object.keys(entries)) localStorage.removeItem(key);
  for (const [key, value] of Object.entries(entries))
    if (value !== null) localStorage.setItem(key, value);
}

function readEntries(keys) {
  return Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)]));
}

/**
 * The windows' localStorage, for main to use before the first of them opens. It belongs to
 * the page's origin, so an empty page is loaded from where the app's own pages are.
 */
async function openRendererStorage() {
  const { WebContentsView } = require("electron");
  // A view with no window: nothing can flash up, and closing it closes no window.
  const view = new WebContentsView({ webPreferences: { sandbox: true } });
  openViews.add(view);
  const { webContents } = view;
  const close = () => {
    openViews.delete(view);
    webContents.close();
  };
  const run = (fn, argument) =>
    webContents.executeJavaScript(`(${fn})(${JSON.stringify(argument)})`);

  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Storage page did not load")), OPEN_TIMEOUT_MS);
  });
  try {
    await Promise.race([
      timeout,
      process.env.NODE_ENV === "development"
        ? DevServerManager.waitForDevServer().then(() =>
            webContents.loadURL(`${DevServerManager.DEV_SERVER_URL}helpers/rendererStorage.html`)
          )
        : webContents.loadFile(path.join(__dirname, "rendererStorage.html")),
    ]);
  } catch (error) {
    close();
    throw error;
  } finally {
    clearTimeout(timer);
  }

  return {
    read: (keys) => run(readEntries, keys),
    async write(entries) {
      await run(writeEntries, entries);
      webContents.session.flushStorageData();
    },
    close,
  };
}

module.exports = { openRendererStorage };
