---
paths:
  - "src/helpers/clipboard*"
  - "src/helpers/pasteTargetDecision.js"
  - "src/helpers/selection*"
  - "src/helpers/linuxSession.js"
  - "resources/*paste*"
  - "resources/*text-monitor*"
  - "test/helpers/clipboard*"
---

# Paste and clipboard

Per-platform details are in [docs/architecture-reference.md](../../docs/architecture-reference.md), under `clipboard.js`.

- **Pasting must never break where it worked before.** A change that shows the side card, or drops text, where a real text field used to receive a paste is a blocking defect. A card that fails to appear, so the text pastes instead, is only a coverage gap.
- **`pasteTargetDecision.js`** is pure and fails toward pasting:
  - a "skip" is read twice;
  - a read slower than 400 ms pastes;
  - browsers and Electron apps always paste;
  - the side card is macOS only.
    Focus facts come from `macos-text-monitor --focus-facts <pid>`.
- **macOS:**
  - `macos-fast-paste --await-read` puts the transcript on the pasteboard as a promise, so the restore waits until the target has read it.
  - Once `PASTE_POSTED` is printed, never retry or fall back, or the text pastes twice.
  - Chromium browsers get typed unicode events instead of ⌘V.
- **Linux:** Wayland compositors differ. Text goes to `wl-copy` on stdin, never as an argument. Held modifiers are waited out before any chord.
- **Restoring the clipboard:** restore the user's clipboard unless they copied something in between.
