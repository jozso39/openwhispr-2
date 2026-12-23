---
name: dev-app-test-instance
description: Run an OpenWhispr+ dev app instance for testing beside the owner's own instance on this shared Mac. Covers the isolated profile, keychain shim, own Vite port, CLI-bridge dictation toggle, sound tests through the real microphone, and the app and suite locks other sessions respect. Use before launching the dev app, playing test audio, toggling dictation, or running the full test suite.
---

# Running a test instance of the dev app

Several Claude sessions and testers share this Mac while the owner uses it. Follow every step.

## 1. Locks

- **App lock:** `/Users/jozin/Projects/openwhispr-2/.baseline/app-phase.lock`. Hold it while the app runs or sound plays.
- **Suite lock:** `.baseline/full-suite.lock`, beside it. Hold it during a full `npm test`.
- **Take** a lock with `mkdir <lock>`, then write `<lock>/owner` with who you are, the PR or branch, and the time. If `mkdir` fails, wait, because someone else holds it.
- **Release** a lock with `rm -f <literal lock path>/owner && rmdir <literal lock path>`. Never put a shell variable in an `rm` target.
- **Processes:** stop only the processes you started, and only by PID. Never use `pkill -f` or `killall`.

## 2. An isolated instance

- **Worktree:** use your own git worktree. Copy `resources/bin` from a worktree that has it, since it's gitignored. Keep `parakeet-coreml-darwin-arm64` out of it for full suite runs: it makes 4 `localModelPolicyDownload` tests fail.
- **Preload shim:** load it with Electron's `-r`, and pass the app path as an absolute path. The shim:
  - sets `app.setPath("appData", <folder inside your worktree>)` for a throwaway profile;
  - replaces `@napi-rs/keyring` with an in-memory stand-in. `secretCrypto.js` reads a keychain item synchronously, and from a new Electron binary macOS shows a password prompt that freezes the main process.
- **Flags:** also pass `--use-mock-keychain` and `--remote-debugging-port=<port>` for CDP.
- **Vite port:** set `OPENWHISPR_DEV_SERVER_PORT` and `VITE_DEV_SERVER_PORT` to a free port. Before starting Electron, confirm your own Vite PID listens on it: `lsof -a -p $VPID -iTCP:$PORT -sTCP:LISTEN`. Another worktree's Vite on the same port silently loads its renderer.
- **Settings:** renderer settings live in localStorage, keyed by origin, so a new port starts in onboarding.
- **Names since the rebrand:** read the current keychain item and data-folder names from the code before writing a shim. Dev data is in `OpenWhisprPlus-development`, the scheme is `openwhisprplus`, and the bundle id is `com.openwhisprplus.app`.
- **Never** click Allow on a macOS permission prompt, and never type into or dismiss a password or keychain prompt. If one appears, stop that step and report it.
- **Real pastes:** Electron started from a plain shell has no Accessibility. For real pastes, launch from a terminal that has it, such as the Claude Terminal panel through `run_in_terminal`.

## 3. Dictation without the hotkey

- **Toggle:** `POST /v1/dictation/toggle` on the port in `~/.openwhispr/cli-bridge.json`. It's one file per machine.
- **Check the port first:** before each call, confirm that the PID listening on that port has your worktree in its command line. Never print the bearer token.

## 4. Sound tests

- **Real microphone:** tests play through the speakers into the real microphone, so the owner's room is recorded too. Tell the owner before long runs.
- **Volume:** save the volume (`osascript -e 'output volume of (get volume settings)'`) and restore it at the end. Play through the MacBook speakers, not a Bluetooth speaker.
- **Synthetic voices only**, such as `say`, which has Czech and Slovak voices. The repo is public.
- **Real voices:** screen every capture for room speech. Delete captures, History rows, audio and logs that hold a real voice, and exclude them from results.

## 5. Full suite

- **Command:** `node --import tsx --test --test-timeout=900000 <files>`, run under the suite lock.
- **Exclude** `test/helpers/accountScopeIpc.test.js`, which hangs even on `main`.
- **Run `geminiLiveStreaming.test.js` alone**, since it hangs under load.
- **Compare with a `main` run:** about 70–75 failures already exist there, mostly `better-sqlite3` native build mismatches. Report only new failing test names.

## 6. Clean up

Stop your processes by PID. Close the windows you opened. Restore the clipboard if you saved it with `pbpaste > file` and the volume, and release the locks. Say what you left on disk.
