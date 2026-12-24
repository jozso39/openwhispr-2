const test = require("node:test");
const assert = require("node:assert/strict");
const { createDb } = require("./harness/db.js");
const DatabaseManager = require("../../src/helpers/database.js");
const { BUILTIN_ACTIONS, LEGACY_DETAILED_NOTES } = require("../../src/helpers/builtinActions");

const ACTION_ID = "5d3f7c1a-2b64-4c1e-8f0a-6a1c9b7e2d10";
const [SUMMARY, EMAIL] = BUILTIN_ACTIONS.map((action) => action.translationKey);
const action = (fields) => ({
  client_id: ACTION_ID,
  kind: "template",
  name: "Stand-up",
  description: "",
  prompt: "",
  sections: [{ heading: "Today", instruction: "One line per person" }],
  icon: "users",
  ...fields,
});

const listsOf = (db) => ({
  dictionary: db.getDictionary(),
  snippets: db.getSnippets(),
  actions: db.getActions().map(({ updated_at: _changed, ...row }) => row),
});

test("imported lists join the ones here, and importing twice changes nothing", (t) => {
  const db = createDb(t);
  if (!db) return;
  db.setDictionary(["Žilina", "Praha"]);
  db.setSnippets([{ trigger: "Sig", replacement: "here" }]);
  const byId = (id) => db.getActions().find((row) => row.client_id === id);
  db.updateAction(byId(EMAIL).id, { prompt: "Edited here" });

  const incoming = {
    dictionary: ["žilina", "Brno"],
    snippets: [
      { trigger: "sig", replacement: "from the file" },
      { trigger: "addr", replacement: "Main Street 1" },
    ],
    actions: [
      action(),
      action({ client_id: LEGACY_DETAILED_NOTES.translationKey, name: "My detailed notes" }),
      action({ client_id: SUMMARY, name: "My summary" }),
      action({ client_id: EMAIL, kind: "action", prompt: "From the file", sections: null }),
    ],
  };
  db.addImportedLists(incoming);

  assert.deepEqual(db.getDictionary(), ["Žilina", "Praha", "Brno"]);
  assert.deepEqual(db.getSnippets(), [
    { trigger: "Sig", replacement: "here" },
    { trigger: "addr", replacement: "Main Street 1" },
  ]);
  assert.deepEqual(byId(ACTION_ID).sections, action().sections);
  assert.equal(byId(ACTION_ID).is_builtin, 0);
  assert.equal(byId(LEGACY_DETAILED_NOTES.translationKey).name, "My detailed notes");
  assert.equal(byId(SUMMARY).name, "My summary");
  assert.equal(byId(SUMMARY).is_builtin, 1);
  assert.equal(byId(EMAIL).prompt, "Edited here");

  const once = listsOf(db);
  db.addImportedLists(incoming);
  assert.deepEqual(listsOf(db), once);

  // The next launch settles the built-ins again and leaves the imported ones alone.
  db.db.close();
  const relaunched = new DatabaseManager();
  t.after(() => relaunched.db.close());
  assert.deepEqual(listsOf(relaunched), once);
});

test("one refused entry leaves every list as it was", (t) => {
  const db = createDb(t);
  if (!db) return;
  db.setDictionary(["Praha"]);
  const before = listsOf(db);
  assert.throws(() =>
    db.addImportedLists({
      dictionary: ["Brno"],
      snippets: [{ trigger: "addr", replacement: "Main Street 1" }],
      actions: [action({ name: "" })],
    })
  );
  assert.deepEqual(listsOf(db), before);
});
