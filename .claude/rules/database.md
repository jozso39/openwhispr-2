---
paths:
  - "src/helpers/database.js"
  - "src/helpers/*Schema.js"
  - "src/helpers/noteUndo.js"
  - "test/helpers/*Database*.test.js"
---

# SQLite database

See [docs/architecture-reference.md](../../docs/architecture-reference.md), under `database.js` and §22 (Private Notes).

- **Never delete the owner's data in a migration.** A removed feature leaves its rows unused.
- **Idempotent `user_version` steps.** A later step must also check `>= 6`, or on a device where the v6 split failed it would set its version and the split would never run again.
- **Account columns.** Rows carry `account_id` and `legacy_unattributed`. With no account signed in, which is the app's normal state now, the visible-account scope must show every row on the device. The app is being made sign-in free, so don't add new account scoping.
- **Case folding:** `fold_key` (registered on the connection) folds like JS `toLowerCase`. Indexes keep `lower()`, so an older build can still open the database.
- **Note unlinks:** store `calendar_event_id = ""`, never NULL, when unlinking.
