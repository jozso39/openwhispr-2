const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/utils/taskLines.ts");

// The shapes a local model wrote for Czech and Slovak action items, and the
// form the editor and the owner tagging read.
for (const [label, line, expected] of [
  ["a second bullet", "*   - [ ] Napojit sklad — Petr", "- [ ] Napojit sklad — Petr"],
  [
    "the dash inside the box",
    "*   [- ] Opravit chybu v platbách – Jana – do pátku",
    "- [ ] Opravit chybu v platbách – Jana – do pátku",
  ],
  [
    "backticks",
    "*   `- [ ] Pripraviť návrh kampane — Tomáš`",
    "- [ ] Pripraviť návrh kampane — Tomáš",
  ],
  [
    "backticks with no bullet",
    "`- [ ] Send the proposal — Alice`",
    "- [ ] Send the proposal — Alice",
  ],
  [
    "backticks followed by more text",
    "*   `- [ ] Doplniť napojenie na sklad — Peter` (do budúcej stredy)",
    "- [ ] Doplniť napojenie na sklad — Peter (do budúcej stredy)",
  ],
  [
    "the item wrapped in square brackets",
    "*   [- [ ] Poslat podklady pro loga do pondělí — Pavel]",
    "- [ ] Poslat podklady pro loga do pondělí — Pavel",
  ],
  [
    "the item wrapped as a link",
    "*   [- [ ] Potvrdit řečníky — Lucie](https://example.com)",
    "- [ ] Potvrdit řečníky — Lucie",
  ],
  ["a done item under a second bullet", "- * [x] Hotovo — Petr", "- [x] Hotovo — Petr"],
  ["an indented item", "  *   - [ ] Sub-task", "  - [ ] Sub-task"],
]) {
  test(`puts a task line with ${label} back into "- [ ]" form`, async () => {
    const { normalizeTaskLines } = await load();
    assert.equal(normalizeTaskLines(line), expected);
  });
}

test("leaves plain task lines, other bullets and code fences alone", async () => {
  const { normalizeTaskLines } = await load();
  const markdown = [
    "## Akční body",
    "- [ ] Napojit sklad — Petr",
    "* [ ] Opravit chybu — Jana",
    "*   **Cíl:** porada k e-shopu",
    "- plain bullet with `code`",
    "```",
    "*   - [ ] stays inside a fence",
    "```",
  ].join("\n");
  assert.equal(normalizeTaskLines(markdown), markdown);
});

test("the normalised lines are tasks the owner tagging recognises", async () => {
  const { normalizeTaskLines } = await load();
  const { tagActionItemOwners } = await import("../../src/utils/mentionMarkdown.ts");
  const people = [{ name: "Jana", email: "jana@example.com" }];
  const tagged = tagActionItemOwners(
    normalizeTaskLines("*   `- [ ] Opravit chybu — Jana`"),
    people
  );
  assert.match(tagged, /^- \[ \] Opravit chybu — \[@Jana\]\(/);
});
