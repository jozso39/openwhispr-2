const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");
const { installInteractiveDom, findElement } = require("../lib/interactiveDom");

const TRANSLATION_SOURCE = `
export const useTranslation = () => ({ t: (key) => key });
`;
const click = (button) => button.dispatchEvent({ type: "click", bubbles: true, button: 0 });
const hover = (element, type) => element.dispatchEvent({ type, bubbles: true });
const TRANSCRIPT = "The dictated sentence that had nowhere to go.";
const NOTICE = "Not pasted: no text field in focus";

async function renderCard(t, props = {}) {
  let root;
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
  });
  const writes = [];
  installBrowserGlobals(t, {
    window: {
      location: { search: "", pathname: "/" },
      electronAPI: {
        writeClipboard: async (text) => {
          writes.push(text);
          return { success: true };
        },
      },
    },
  });
  const container = installInteractiveDom(t);
  // The scroll region watches its own size to stay pinned to the newest line.
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  t.after(() => delete globalThis.ResizeObserver);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-unpasted-transcript-card-",
    noExternal: ["react-i18next"],
    mockModules: { "react-i18next": TRANSLATION_SOURCE },
  });
  const { LiveTranscriptPanel } = await vite.ssrLoadModule(
    "/components/dictation/LiveTranscriptPanel.tsx"
  );
  const events = [];
  root = createRoot(container);
  await React.act(async () =>
    root.render(
      React.createElement(LiveTranscriptPanel, {
        text: TRANSCRIPT,
        measurementText: TRANSCRIPT,
        notice: NOTICE,
        phase: "final",
        processing: false,
        controlsVisible: true,
        contentVisible: true,
        onCollapse: () => events.push("closed"),
        onHoldChange: (held) => events.push(held ? "held" : "released"),
        ...props,
      })
    )
  );
  const button = (label) =>
    findElement(
      container,
      (element) => element.tagName === "BUTTON" && element.getAttribute("aria-label") === label
    );
  return { container, events, writes, button };
}

test("the card shows the transcript in a scrolling region with the reason it was not pasted", async (t) => {
  const { container } = await renderCard(t);

  const region = findElement(container, (element) => element.tagName === "MAIN");
  assert.match(region.getAttribute("class"), /overflow-y-auto/);
  assert.ok(findElement(region, (element) => element.textContent === TRANSCRIPT));

  const notice = findElement(container, (element) => element.getAttribute("role") === "status");
  assert.equal(notice.textContent, NOTICE);
});

test("an ordinary final transcript has no notice", async (t) => {
  const { container } = await renderCard(t, { notice: "" });

  assert.equal(
    findElement(container, (element) => element.getAttribute("role") === "status"),
    null
  );
});

test("Copy writes the transcript to the clipboard and confirms it", async (t) => {
  const { writes, button } = await renderCard(t);
  assert.deepEqual(writes, [], "nothing is copied until Copy is pressed");

  await React.act(async () => click(button("transcriptionPreview.copy")));

  assert.deepEqual(writes, [TRANSCRIPT]);
  assert.ok(button("transcriptionPreview.copied"));
});

test("the close button dismisses the card", async (t) => {
  const { events, button } = await renderCard(t);

  await React.act(async () => click(button("transcriptionPreview.collapse")));

  assert.deepEqual(events, ["closed"]);
});

test("the pointer over the text or the buttons holds the card open", async (t) => {
  const { container, events } = await renderCard(t);
  const region = findElement(container, (element) => element.tagName === "MAIN");
  const footer = findElement(container, (element) => element.tagName === "FOOTER");

  for (const element of [region, footer]) {
    await React.act(async () => hover(element, "mouseover"));
    await React.act(async () => hover(element, "mouseout"));
  }

  assert.deepEqual(events, ["held", "released", "held", "released"]);
});
