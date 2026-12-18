const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const Module = require("node:module");

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "electron") return { app: {} };
  return originalLoad.call(this, request, parent, isMain);
};
const DatabaseManager = require("../../src/helpers/database.js");
Module._load = originalLoad;

// The journal and triggers an older build (with semantic search) created.
const OLDER_BUILD_JOURNAL = `
  CREATE TABLE notes (
    id INTEGER PRIMARY KEY, title TEXT, content TEXT, enhanced_content TEXT,
    space_id INTEGER, folder_id INTEGER, deleted_at TEXT
  );
  CREATE TABLE pending_vector_changes (
    revision INTEGER PRIMARY KEY AUTOINCREMENT,
    note_id INTEGER NOT NULL UNIQUE
  );
  CREATE TRIGGER notes_vector_insert AFTER INSERT ON notes BEGIN
    INSERT INTO pending_vector_changes (note_id) VALUES (NEW.id)
    ON CONFLICT(note_id) DO UPDATE SET revision = excluded.revision;
  END;
  CREATE TRIGGER notes_vector_update AFTER UPDATE OF title, content ON notes BEGIN
    INSERT INTO pending_vector_changes (note_id) VALUES (NEW.id)
    ON CONFLICT(note_id) DO UPDATE SET revision = excluded.revision;
  END;
  CREATE TRIGGER notes_vector_delete AFTER DELETE ON notes BEGIN
    INSERT INTO pending_vector_changes (note_id) VALUES (OLD.id)
    ON CONFLICT(note_id) DO UPDATE SET revision = excluded.revision;
  END;
`;

test("an older build's vector journal keeps its rows and stops growing", (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(OLDER_BUILD_JOURNAL);
  sqlite.exec("INSERT INTO notes (id, title) VALUES (1, 'Before'), (2, 'Also before')");
  const journal = () =>
    sqlite.prepare("SELECT note_id FROM pending_vector_changes ORDER BY note_id").all();
  assert.deepEqual(
    journal().map((row) => row.note_id),
    [1, 2]
  );

  const manager = Object.create(DatabaseManager.prototype);
  manager.db = sqlite;
  manager._dropVectorChangeTriggers();

  const triggers = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'notes_vector_%'")
    .all();
  assert.deepEqual(triggers, []);
  sqlite.exec("INSERT INTO notes (id, title) VALUES (3, 'After')");
  sqlite.exec("UPDATE notes SET title = 'Edited' WHERE id = 1");
  sqlite.exec("DELETE FROM notes WHERE id = 2");
  assert.deepEqual(
    journal().map((row) => row.note_id),
    [1, 2],
    "the journal rows stay, and new note changes add none"
  );

  // A second launch runs the same step again.
  manager._dropVectorChangeTriggers();
});
