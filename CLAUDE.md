# OpenWhispr+

<!-- Only facts needed in every session belong here. Keep it under ~120 lines.
     Area-specific rules: .claude/rules/*.md (they load when matching files are touched).
     Procedures: .claude/skills/*/SKILL.md (they load on demand).
     Full reference, formerly this file: docs/architecture-reference.md (never loaded automatically; grep it). -->

Keep responses focused and brief.

## What this is

- **The project.** A personal, PUBLIC hard fork of OpenWhispr: an Electron app for dictation and meeting notes. The repo is `jozso39/openwhispr-2`.
  - Never pull from upstream, and never open PRs there. The one thing the app reads from it is the published model list (`registryLoader.js`), since the fork publishes none.
  - Unwanted upstream features are deleted outright.
- **The goal.** Wispr Flow's behaviour, entirely local:
  - quick dictation that pastes at the cursor, with a side card when no text field is focused;
  - meeting recording, with notes and AI summaries.
- **No sign-in and no OpenWhispr Cloud.** Local models are the default; add nothing that calls openwhispr.com.
  - Gone: sign-in screens, plans, Insights sync, Leaderboard, and Cloud in every model picker.
  - Still in the code, unreachable while signed out: the account core (`useAuth`, `SyncService`, workspaces and sharing in Notes) and the Cloud branches of dictation. They, the chat and the voice assistant are being removed next.
- **Hotkeys.** Dictation (Globe/Fn by default on macOS) and meeting recording, plus the modes' own: one shared key that switches the active mode, and an optional key per mode that records in it. Add no others.
- **Modes** (`languageProfile` in code). A mode lays its language, cleanup prompt and models over the settings of one dictation.
  - It is captured when the recording starts and never written into the global settings.
  - Dictation only: meetings, notes and uploads read the plain settings.
- **Languages.** Czech, Slovak and English matter most. Output stays in the spoken language. When the language is unknown, summaries fall back to English.
- **Names.**
  - Display name: `OpenWhispr+`.
  - ASCII ids: bundle `com.openwhisprplus.app`, scheme `openwhisprplus`, dev data folder `OpenWhisprPlus-development`.
  - The CLI bridge file stays `~/.openwhispr/cli-bridge.json`.
- **The repo is public.** Never commit recordings of real people, personal data or secrets. Test audio uses synthetic voices (`say`).

## Stack and layout

- **Electron 41** with context isolation:
  - main process: `main.js`, `src/helpers/`;
  - IPC: `src/helpers/ipcHandlers.js` plus `preload.js`. A new channel goes into both.
- **Renderer:** React 19, TypeScript, Tailwind v4, Vite and shadcn/ui in `src/`. The dictation pill and the control panel share one codebase, routed by URL.
- **Data:** better-sqlite3 in `src/helpers/database.js`. Settings live in `src/stores/settingsStore.ts` (localStorage). Secrets live in `userData/secure-keys/` via `safeStorage`.
- **Settings export and import:** a setting is only in the file if it's listed in `src/config/exportableSettings.ts`, so add a new setting there when it should move to another computer. Never list a key, sign-in state, a device id or a path.
- **Speech:** whisper.cpp (`whisper.js`) and sherpa-onnx (`parakeet.js`). Local cleanup and summaries use one shared llama-server (`llamaServer.js`). ONNX inference runs in a utility process (`src/workers/onnxWorker.js`).
- **Native helpers:** sources in `resources/*.swift|*.c`, built with `npm run compile:native` into `resources/bin/` (gitignored).
- **Node 24** is pinned in `.nvmrc`. Run `npm install` only under Node 24 (`nvm exec 24 npm install`), or `package-lock.json` breaks CI.

## Commands

- `npm run dev`: run the app in development. To test beside the owner's instance, follow the `dev-app-test-instance` skill.
- `npm run typecheck`, `npm run lint` (0 errors expected; about 10 warnings exist on `main`), `npm run format`.
- `npm run i18n:check`: it already fails on `main` (13 lines), so compare against `main`.
- `npm test`: on this machine:
  - exclude `test/helpers/accountScopeIpc.test.js`, which hangs;
  - run `test/helpers/geminiLiveStreaming.test.js` alone;
  - about 70–75 tests already fail on `main` (native `better-sqlite3` mismatch), so report only new failures.
- `npm run model-registry:sync`: regenerates `src/models/modelRegistryData.json` from `model-registry/`. Never edit generated model files by hand.
- `npm run pack`: local build in `dist/`, signed with this Mac's own certificate if `npm run setup:mac-signing` was run once, otherwise ad hoc. An ad-hoc build loses its Accessibility permission on every rebuild.

## Always

- **UI text.** Every user-facing string uses `useTranslation()`, with a key in all 11 `src/locales/*/translation.json` files (see `.claude/rules/i18n.md`).
- **Reuse.** Reuse an existing helper before writing one, and follow the patterns of the file you're in.
- **Decision logic.** Keep it in small, pure, unit-tested modules; `ipcHandlers.js` and stores only apply verdicts.
- **Test for real.** "Test it" means run the real thing: drive the dev app for behaviour, not only unit tests.
- **Independent tester.** Every finished part gets one before it counts as done (the `independent-tester` skill). Testers and reviewers never use Fable: Sonnet where it can, Opus at most.
- **Merging.** Only the owner says when a PR merges.
- **Shared machine.** Several sessions run on this Mac at once.
  - Use one git worktree per task, cut from `origin/<base>` after `git fetch`.
  - Kill processes only by PID, never with `pkill -f` or `killall`.
  - Take `.baseline/app-phase.lock` or `.baseline/full-suite.lock` before running the app or the full suite.
- **Prompts.** Never click Allow on a macOS permission prompt, and never type into or dismiss a password or keychain prompt.
- **Attribution.** Commits and PR bodies carry no attribution lines.
