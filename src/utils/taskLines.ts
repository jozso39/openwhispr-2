// Models writing a summary in a language other than the template's (Czech,
// Slovak) often bend the template's `- [ ] Action — Owner` line: a bullet
// before the checkbox (`*   - [ ] …`), the dash moved inside it (`* [- ] …`),
// the whole line in backticks as the template shows it, or in square brackets
// as if it were a link (`*   [- [ ] Action — Owner]`). None of those is a
// task the editor or tagActionItemOwners recognises, so they are put back into
// the plain form before the summary is saved. Lines inside code fences stay.

const FENCE = /^\s*(```|~~~)/;
// `*   \`- [ ] Action — Owner\` (by Friday)`: the item quoted as code, with or
// without a bullet, and sometimes with more text after the closing backtick.
const QUOTED_TASK = /^(\s*)(?:[-*+]\s+)?`\s*[-*+]\s*\[([ xX])\]\s+([^`]*?)\s*`(.*)$/;
// `*   [- [ ] Action — Owner]`, sometimes followed by `(https://…)`: the item
// wrapped as a link's text.
const BRACKETED_TASK =
  /^(\s*)(?:[-*+]\s+)?\[\s*[-*+]\s*\[([ xX])\]\s+([^\]\n]*?)\s*\](?:\([^)\n]*\))?\s*$/;
// `*   - [ ] Action`: a second bullet in front of the checkbox.
const DOUBLE_BULLET_TASK = /^(\s*)[-*+]\s+[-*+]\s+\[([ xX])\]\s+/;
// `*   [- ] Action` or `* [-] Action`: the dash inside the brackets.
const DASH_IN_BOX_TASK = /^(\s*)[-*+]\s+\[\s*-\s*\]\s+/;

function normalizeLine(line: string): string {
  const quoted = line.match(QUOTED_TASK);
  if (quoted) return `${quoted[1]}- [${quoted[2]}] ${quoted[3]}${quoted[4].trimEnd()}`;
  const bracketed = line.match(BRACKETED_TASK);
  if (bracketed) return `${bracketed[1]}- [${bracketed[2]}] ${bracketed[3]}`;
  return line
    .replace(DOUBLE_BULLET_TASK, (_, indent: string, mark: string) => `${indent}- [${mark}] `)
    .replace(DASH_IN_BOX_TASK, (_, indent: string) => `${indent}- [ ] `);
}

/** The summary with every bent checkbox line put back into `- [ ] …` form. */
export function normalizeTaskLines(markdown: string): string {
  let inFence = false;
  return markdown
    .split("\n")
    .map((line) => {
      if (FENCE.test(line)) {
        inFence = !inFence;
        return line;
      }
      return inFence ? line : normalizeLine(line);
    })
    .join("\n");
}
