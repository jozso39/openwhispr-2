---
name: openwhispr-cli
description: Use this skill whenever the user wants to operate on OpenWhispr notes, folders, transcriptions, or audio from a terminal or shell. The OpenWhispr CLI (`openwhispr` binary, npm package `@openwhispr/cli`) talks to the OpenWhispr+ desktop app on this computer and exposes every operation needed for managing notes, folders, transcriptions and audio. Trigger this skill when the user mentions "openwhispr cli", running shell commands against OpenWhispr, automating note workflows, cleaning up a transcription, building agent integrations against OpenWhispr, or scripting any OpenWhispr operation — even if they don't say "CLI" explicitly.
---

# OpenWhispr CLI

Use this reference when running the `openwhispr` command-line tool. It works against the OpenWhispr+ desktop app through a loopback HTTP bridge, so the app has to be running.

The CLI comes from OpenWhispr and can also talk to OpenWhispr's cloud. OpenWhispr+ has no cloud and no account: always use the local backend, and never run `auth login` or pass `--remote`.

## Install

```bash
npm install -g @openwhispr/cli
```

Requires Node.js 20 or later. Verify with `openwhispr --version`. If the user reports `command not found`, ensure their npm global bin is on `$PATH`.

## Backend

Pin the CLI to the desktop app once, so it never falls back to the cloud:

```bash
openwhispr config set backend local
```

Or pass `--local` on each command. When the app starts, it writes `{version, port, token}` to `~/.openwhispr/cli-bridge.json` with mode `0600`, and the CLI reads it automatically. If the file is missing or stale, start the app.

## Output

The CLI auto-detects whether stdout is a TTY:

- TTY → human-readable (table for lists, markdown or text for single resources)
- Pipe/redirect → JSON

Override with `--format <fmt>`. Supported values vary by command:

- Lists (`notes list`, `notes search`, `folders list`, `transcriptions list`): `json|table`
- `notes get`: `json|markdown`
- `transcriptions get`: `json|text`
- `notes create`, `notes update`, `folders create`: no `--format` flag — always emit the full JSON of the created/updated resource on stdout
- Delete-style mutations (`notes delete`, `transcriptions delete`, `audio delete`) and status commands (`config get`, `doctor`, `version`): `--format json` for machine output; otherwise human-readable text

Always pass `--format json` when parsing CLI output programmatically.

## Exit codes

Honor these exit codes when scripting or recovering from errors:

| Code | Meaning                                       | Recovery                                                      |
| ---- | --------------------------------------------- | ------------------------------------------------------------- |
| 0    | Success                                       | Continue                                                      |
| 1    | User error (bad args, missing required flag)  | Fix the command and rerun                                     |
| 2    | Backend unreachable                           | Start the desktop app                                         |
| 3    | Auth failure                                  | Restart the desktop app, so it writes a new `cli-bridge.json` |
| 4    | Not found (no such note/transcription/folder) | Check the ID and rerun                                        |

## Commands

Noun-verb syntax: `openwhispr <noun> <verb>`. Same convention as `gh`, `kubectl`, `aws`, `stripe`.

### Notes

```bash
openwhispr notes list [--folder <id>] [--limit N] [--format json|table]
openwhispr notes get <id> [--format json|markdown]
openwhispr notes create --content <text> | --content-file <path>
                        [--title <t>] [--folder <id>]
openwhispr notes update <id> [--content <t>] [--folder <id>] [--title <t>]
openwhispr notes delete <id> [--dry-run] [--format json]
openwhispr notes search <query> [--limit N] [--format json|table]
```

### Folders

```bash
openwhispr folders list [--format json|table]
openwhispr folders create --name <name> [--sort-order <n>]
```

Folder names must be unique per user. Create returns 409-equivalent on duplicates (exit code 1 with a clear message).

### Transcriptions

```bash
openwhispr transcriptions list [--limit N] [--format json|table]
openwhispr transcriptions get <id> [--format json|text]
openwhispr transcriptions delete <id> [--dry-run] [--format json]
```

`--format text` returns the plain transcript text body. SRT/VTT export is not currently exposed by the CLI; use `--format json` and post-process if you need timestamped subtitle formats.

### Audio

```bash
openwhispr audio delete <transcription-id> [--format json]
```

### Config

```bash
openwhispr config get [--format json]
openwhispr config set backend local
```

### Doctor

```bash
openwhispr doctor [--format json]
```

Reports whether the desktop app is reachable. Run this first when the user reports "the CLI isn't working". It also reports the cloud backend; ignore that half.

### Version

```bash
openwhispr --version    # or: openwhispr version
```

## Workflows

### Bulk note operations

Pipe `notes list --format json` through `jq` for filtering, then iterate:

```bash
openwhispr notes list --limit 100 --format json | \
  jq -r '.[] | select(.title | contains("draft")) | .id' | \
  while read id; do
    openwhispr notes delete "$id"
  done
```

### Searching for context before writing a note

```bash
openwhispr notes search "quarterly budget" --format json | jq '.[].id'
```

Use the IDs returned to read related notes with `notes get` before composing the new note's content.

## Configuration files

The CLI reads/writes these files. Both should always be `0600`.

| File                            | Written by                 | Contains                                         |
| ------------------------------- | -------------------------- | ------------------------------------------------ |
| `~/.openwhispr/cli-bridge.json` | The desktop app at startup | `{version, port, token}` for the loopback bridge |
| `~/.openwhispr/cli-config.json` | The CLI's `config set`     | `{backend}`                                      |

The CLI writes both files with `0600`. If you see them with looser permissions (e.g., after manual editing), tighten with `chmod 0600 <file>`.

## Troubleshooting

| Symptom                                         | Likely cause                                        | Fix                                        |
| ----------------------------------------------- | --------------------------------------------------- | ------------------------------------------ |
| `Backend unreachable` (exit 2) on every command | The desktop app is closed                           | Start the desktop app                      |
| `Auth failed` (exit 3)                          | Stale `cli-bridge.json`, or the CLI tried the cloud | Restart the app and pass `--local`         |
| `Not found` (exit 4) on a known-existing note   | The CLI is not on the local backend                 | Pass `--local`                             |
| Config file readable by other users             | File created or edited outside the CLI              | `chmod 0600 ~/.openwhispr/cli-config.json` |

## Programmatic invocation

When invoking from another program, always pass `--format json` and parse stdout. Inspect the exit code first — non-zero codes (1–4) follow the table above. On error, the CLI writes a plain-text message to **stderr** (not JSON) and exits with the relevant code; capture stderr separately to surface it to users.

Successful list/search responses print a bare JSON array (the CLI strips the API's `{data: [...]}` envelope before printing), so `jq '.[]'` is correct, not `jq '.data[]'`. Single-resource gets print the bare object.
