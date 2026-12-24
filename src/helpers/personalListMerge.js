// How an imported dictionary, snippets and note actions join the ones on this computer.
// Nothing here is ever removed or overwritten: new entries are added, and where both sides
// hold a different version of the same entry, the one on this computer stays. ESM so the
// import confirmation (renderer) and the import itself (main, via require(esm)) agree.
import { BUILTIN_ACTIONS, LEGACY_DETAILED_NOTES } from "./builtinActions.js";
import { normalizeSections } from "./templatePrompts.js";

const keyOf = (value) => value.trim().toLowerCase();

/** @param {Record<string, any>} action */
const contentOf = ({ name, description, prompt, sections }) =>
  JSON.stringify([name, description, prompt, normalizeSections(sections)]);

/** @param {Record<string, any>} a @param {Record<string, any>} b */
const sameAction = (a, b) => contentOf(a) === contentOf(b);

/**
 * Whether a built-in template or action still reads as it was shipped.
 * @param {Record<string, any>} action
 */
export function isStockAction(action) {
  const shipped = BUILTIN_ACTIONS.find((builtin) => builtin.translationKey === action.client_id);
  return !!shipped && sameAction(action, shipped);
}

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
const SHIPPED_IDS = [...BUILTIN_ACTIONS, LEGACY_DETAILED_NOTES].map((it) => it.translationKey);

/**
 * Whether an action with this id can live here: one the user made, or one the app shipped.
 * The id of a built-in this version doesn't know has to stay free for the version that does.
 * @param {unknown} id
 */
export const isKnownActionId = (id) =>
  typeof id === "string" && (UUID.test(id) || SHIPPED_IDS.includes(id));

/**
 * @template T
 * @param {readonly T[]} incoming
 * @param {readonly any[]} current
 * @param {(entry: any) => string} idOf
 * @param {(a: any, b: any) => boolean} same
 */
function split(incoming, current, idOf, same) {
  const held = new Map(current.map((entry) => [idOf(entry), entry]));
  /** @type {{ add: T[], same: T[], kept: T[] }} */
  const result = { add: [], same: [], kept: [] };
  for (const entry of incoming) {
    const existing = held.get(idOf(entry));
    if (!existing) {
      held.set(idOf(entry), entry);
      result.add.push(entry);
    } else (same(existing, entry) ? result.same : result.kept).push(entry);
  }
  return result;
}

/**
 * @template {{ client_id: string, kind: string, name: string }} Action
 * @typedef {{ dictionary: string[], snippets: { trigger: string, replacement: string }[], actions: Action[] }} Lists
 */

/**
 * @template {{ client_id: string, kind: string, name: string }} Action
 * @param {Lists<Action>} incoming
 * @param {Lists<any>} current
 */
export function mergePersonalLists(incoming, current) {
  const actions = split(
    incoming.actions,
    current.actions,
    (action) => action.client_id,
    sameAction
  );
  const onThisComputer = new Map(current.actions.map((action) => [action.client_id, action]));
  // A built-in nobody edited here holds nothing to lose, so an edited one replaces it.
  const isUntouched = (action) => {
    const existing = onThisComputer.get(action.client_id);
    return !!existing && existing.kind === action.kind && isStockAction(existing);
  };
  return {
    dictionary: split(incoming.dictionary, current.dictionary, keyOf, () => true),
    snippets: split(
      incoming.snippets,
      current.snippets,
      ({ trigger }) => keyOf(trigger),
      (a, b) => a.replacement === b.replacement
    ),
    actions: {
      add: actions.add,
      same: actions.same,
      update: actions.kept.filter(isUntouched),
      kept: actions.kept.filter((action) => !isUntouched(action)),
    },
  };
}
