const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");

const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");
const { findElement, installInteractiveDom } = require("../lib/interactiveDom");

function click(element) {
  element.dispatchEvent({
    type: "click",
    bubbles: true,
    button: 0,
    defaultPrevented: false,
    cancelBubble: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.cancelBubble = true;
    },
  });
}

let loaded = null;
async function renderBanner(t, props) {
  let root = null;
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
  });
  installBrowserGlobals(t);
  const container = installInteractiveDom(t);
  if (!loaded) {
    const vite = await createRendererServer(t, {
      cachePrefix: "openwhispr-retranscribe-banner-test-",
      noExternal: ["react-i18next"],
      mockModules: {
        "react-i18next": `
          import en from "/locales/en/translation.json";
          const lookup = (key, params = {}) => {
            const text = key.split(".").reduce((node, part) => node?.[part], en) ?? key;
            return String(text).replace(/{{(\\w+)}}/g, (_, name) => String(params[name]));
          };
          export const useTranslation = () => ({ t: lookup, i18n: { language: "en" } });
        `,
      },
    });
    loaded = (await vite.ssrLoadModule("/components/notes/MeetingRetranscribeBanner.tsx")).default;
  }
  root = createRoot(container);
  const calls = { cancel: 0, restore: 0, dismiss: 0 };
  await React.act(async () =>
    root.render(
      React.createElement(loaded, {
        onCancel: () => calls.cancel++,
        onRestore: () => calls.restore++,
        onDismiss: () => calls.dismiss++,
        ...props,
      })
    )
  );
  return { container, calls };
}

const status = (patch) => ({
  noteId: 1,
  state: "idle",
  progress: 0,
  error: null,
  canRestore: false,
  hasAudio: true,
  ...patch,
});
const textOf = (container) =>
  findElement(container, (node) => node.getAttribute?.("role") === "status")?.textContent ?? null;
const button = (container, label) =>
  findElement(container, (node) => node.tagName === "BUTTON" && node.textContent === label);

test("shows nothing while idle with no notice", async (t) => {
  const { container } = await renderBanner(t, { status: status(), notice: null });
  assert.equal(textOf(container), null);
});

test("a running re-run shows its progress and can be cancelled", async (t) => {
  const { container, calls } = await renderBanner(t, {
    status: status({ state: "running", progress: 0.42 }),
    notice: null,
  });
  assert.equal(textOf(container), "Re-transcribing from the recording… 42%");
  await React.act(async () => click(button(container, "Cancel")));
  assert.equal(calls.cancel, 1);
});

test("a finished re-run offers the live transcript back", async (t) => {
  const { container, calls } = await renderBanner(t, {
    status: status({ canRestore: true }),
    notice: { kind: "done" },
  });
  assert.equal(textOf(container), "Transcript re-transcribed from the recording.");
  await React.act(async () => click(button(container, "Restore live transcript")));
  assert.equal(calls.restore, 1);
});

test("an error says what happened and that the live transcript stayed", async (t) => {
  const kept = await renderBanner(t, {
    status: status(),
    notice: { kind: "error", code: "TOO_LITTLE_SPEECH" },
  });
  assert.match(textOf(kept.container), /live transcript was kept/);
  assert.equal(button(kept.container, "Restore live transcript"), null);
});

test("an error code this build doesn't know reads as a plain failure", async (t) => {
  const unknown = await renderBanner(t, {
    status: status(),
    notice: { kind: "error", code: "SOMETHING_NEW" },
  });
  assert.equal(textOf(unknown.container), "Couldn't re-transcribe the recording.");
});
