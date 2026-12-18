# OpenWhispr Technical Reference for AI Assistants

This document provides comprehensive technical details about the OpenWhispr project architecture for AI assistants working on the codebase.

## Response Style

Keep responses focused, brief, and concise. Keep disclaimers and caveats short, and spend most of the response on the main answer. When asked to explain something, give a high-level summary unless an in-depth explanation is specifically requested.

## Project Overview

OpenWhispr is an Electron-based desktop dictation application that uses whisper.cpp for speech-to-text transcription. It supports both local (privacy-focused) and cloud (OpenAI API) processing modes.

## Architecture Overview

### Core Technologies

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite
- **Desktop Framework**: Electron 41 with context isolation
- **Database**: better-sqlite3 for local transcription history
- **UI Components**: shadcn/ui with Radix primitives
- **Speech Processing**: whisper.cpp + NVIDIA Parakeet (via sherpa-onnx) + OpenAI API
- **Audio Processing**: FFmpeg (bundled via ffmpeg-static)
- **Node.js**: 24 (pinned in `.nvmrc` — CI uses Node 24, do NOT regenerate `package-lock.json` with a different major version)

### Key Architectural Decisions

1. **Dual Window Architecture**:
   - Main Window: Minimal overlay for dictation (draggable, always on top)
   - Control Panel: Full settings interface (normal window)
   - Both use same React codebase with URL-based routing

2. **Process Separation**:
   - Main Process: Electron main, IPC handlers, database operations
   - Renderer Process: React app with context isolation
   - Preload Script: Secure bridge between processes
   - ONNX Utility Process: hosts all `onnxruntime-node` inference (text embeddings, speaker embeddings, fbank). Lazy-spawned on first use via `src/helpers/onnxWorkerClient.js` → `src/workers/onnxWorker.js`. Native crashes (e.g., ORT `bad_alloc`) confine to the worker; main process rejects in-flight requests, waits out a backoff, and respawns the worker on the next request (never eagerly, so a crash can't leave an empty worker running). A request that times out kills the worker so it respawns the same way; the embedding clients reload their sessions on the new worker. Exits once idle with no session loaded (`releaseIfIdle`, called after semantic search releases its model and after `speakerEmbeddings.js` unloads the speaker model 5 minutes after its last extract). Each session's calls are serialized in the worker, so an unload never releases a session mid-inference. Stopped in `will-quit`.

3. **Audio Pipeline**:
   - MediaRecorder API → Blob → ArrayBuffer → IPC → File → whisper.cpp
   - Automatic cleanup of temporary files after processing

## File Structure and Responsibilities

### Main Process Files

- **main.js**: Application entry point, initializes all managers
- **preload.js**: Exposes safe IPC methods to renderer via window.api

### Native Resources (resources/)

- **windows-key-listener.c**: C source for Windows low-level keyboard hook (Push-to-Talk)
- **linux-key-listener.c**: C source for the Linux evdev key listener (`linuxKeyManager.js`): it drives Hold, modifier-only and right-side-modifier hotkeys where no desktop shortcut backend does, and is the spare release source in GNOME, KDE and Hyprland Hold. It reads keyboards plus any node that sends a key or modifier of the watched chord (media keys come from a separate Consumer Control node; `"Enter"` matches both `KEY_ENTER` and `KEY_KPENTER`), and uses the same `hotkey_satisfied()` capability check in both `--check` and live `NO_PERMISSION` reporting. A hotkey with an unknown/empty part or more than one non-modifier key exits with code 2 rather than being watched as its modifiers or last key alone; `LinuxKeyManager.checkAvailability(hotkey)` also checks the same key table synchronously so Hold refuses unsupported hotkeys on the first attempt, and `dropUnsupportedStartupHold()` reconciles listeners when dropping from Hold to Tap
- **windows-mic-listener.c**: C source for WASAPI mic session monitor (event-driven mic detection)
- **windows-system-audio-helper.c**: Captures the shared mix of each active Windows render endpoint using WASAPI loopback, including communications audio and OpenWhispr's own playback (Read aloud lands in the meeting's system track). Downmixes surround by channel mask (LFE dropped, so call audio on a 5.1/7.1 device keeps its level), resamples with drift steering, and mixes those streams to 24 kHz mono s16le PCM on stdout, 120 ms behind real time (`MIX_DELAY_MS`, matched by `MEETING_MIC_REFERENCE_ALIGNMENT_MS["wasapi-loopback"]`), with JSON events on stderr. Tracks output devices as they connect or disconnect, retrying a device that refuses to reopen every 100 ms for 3 s. When devices exist but none can be captured for 3 s mid-session it emits `capture_silent`: main starts renderer loopback beside it, and `meetingSystemAudioHandover.js` gives loopback the system channel only after it hears audio the helper misses. Meeting capture falls back to Chromium display-media loopback when the helper is unavailable. `HELPER_VERSION` in the source tags the prebuilt release, and `download-windows-system-audio-helper.js` replaces any binary whose `version` output differs; release CI compiles it from source.
- **macos-mic-listener.swift**: Swift source for the CoreAudio process-object microphone listener (event-driven mic detection); falls back to aggregate device activity and retries PID monitoring from its heartbeat
- **globe-listener.swift**: Swift source for macOS Globe/Fn key detection
- **macos-window-bounds.swift**: Swift source for the System Settings window reporter used by the onboarding permission guide. Prints the dialog's bounds, whether a sheet or authorization prompt is in front, which app owns the front window (`settings` / `self` / `other`, attributed by process because window owner names are localized) and whether System Settings is running. CoreGraphics window list only, so it needs neither Accessibility nor Screen Recording
- **bin/**: Directory for compiled native binaries (whisper-cpp, key/mic listeners)

### Helper Modules (src/helpers/)

- **audioManager.js**: Handles audio device management
- **clipboard.js**: Cross-platform clipboard operations
  - macOS: AppleScript-based paste with accessibility permission check
  - macOS: when the clipboard is restored afterwards, `macos-fast-paste --await-read <ms> --session <id>` takes the transcript on stdin and puts it on the pasteboard as a promise (`NSPasteboardItemDataProvider`), marked `org.nspasteboard.TransientType` so clipboard managers skip it and kept off Universal Clipboard, then posts ⌘V. The restore waits for the target to actually read it (`PASTE_READ <ms>` → 50 ms later, never sooner than 450 ms after ⌘V), so a target that dequeues ⌘V late (a busy renderer, a stalled app) no longer pastes the user's old clipboard (#1740). Nothing read in 3 s (`PASTE_NOT_READ`) leaves the transcript itself and restores; `PASTE_REPLACED` (a copy in between) keeps the new copy. The item carries a `com.openwhispr.paste-session` tag, which the restore checks before the text, since reading the text would itself count as the read (the text check still covers an app that rewrote the transcript). `pasteText` settles at `PASTE_POSTED`; from then on the paste is never retried or handed to osascript, which would paste twice. Electron never writes the transcript itself on that path (only a failure before ⌘V puts it back for the fallback or the user), and the osascript fallback keeps the fixed 450 ms restore
  - macOS: when the frontmost app is a Chromium browser (Chrome, Brave, Edge, Arc, Dia, Vivaldi, Opera, Comet, Chromium; their channels and installed web apps match by bundle-id prefix, e.g. `com.google.Chrome.app.<id>`), `macos-fast-paste` types the transcript as keyboard unicode events posted to that browser's process instead of posting ⌘V. Chrome drops a synthetic ⌘V's insert at random, in waves: the page gets `paste` and `beforeinput` with the right text and nothing is inserted, with this helper and the osascript fallback alike. It types only what lands exactly as a paste would (`typingChunks`): one line of 2–2000 UTF-16 units with no control characters, since a typed line break is Return (submits forms, runs notebook cells and terminal commands) and a lone character reaches the page as a keypress (single-key site shortcuts); chunks are whole characters of at most 20 units, a lone last character joining the chunk before it, so the page gets text input rather than key presses. It also needs a plain keyboard layout, since an input method (Pinyin, Kotoeri) composes typed keys. Anything else keeps ⌘V. Posting to the process keeps a mid-typing app switch from redirecting the rest and keeps keyboard monitors (text expanders) from seeing the transcript. The transcript typed is the one given on stdin with `--await-read` (which never touches the pasteboard and reports `PASTE_TYPED`: nothing to restore), otherwise the clipboard text. The helper prints `PASTE_POSTED` (`PASTE_POSTED typed`) in every paste run, so `pasteMacOS` never retries or falls back once the transcript is going out. `--copy` keeps ⌘C
  - macOS: with `allowClipboardFallback` (Accessibility skipped in onboarding) and no permission, `_pasteText` leaves the transcript on the clipboard and returns `{ pasted: false, reason: "accessibility-missing" }`. `useAudioRecording` shows a "Copied, not pasted" card for it once per launch, until Don't show again sets `pastePermissionNoticeDismissed` in localStorage (#2606)
  - macOS: a dictation with no text field in focus isn't pasted (setting `showCardWithoutTextField`, default on; Settings → General → Clipboard). `useAudioRecording` sends `skipWithoutTextTarget` with its paste, and the `paste-text` handler starts `ClipboardManager.startTextTargetCheck` before it activates the target, so the check overlaps the activation. `macos-text-monitor --focus-facts <pid>` prints raw facts (trust, secure input, bundle, whether the app embeds Chromium, on-screen windows, the focused element's role, settable attributes and ancestry) and reads no tree once secure input or Chromium already decides for paste; `pasteTargetDecision.js` (pure, `test/helpers/pasteTargetDecision.test.js`) turns them into a verdict that pastes unless every fact a skip needs was read. It skips only for a Finder focus that isn't text, a plain control (button, checkbox, slider, …) outside any text element, or no focused element in an app with no window on screen; terminals, browsers, Chromium and Electron apps, secure input, an unreadable tree, tables, outlines and unknown roles paste as before. A skip is read twice and both reads must agree; a read over 400 ms pastes. `_pasteText` then returns `{ pasted: false, reason: "no-text-target" }` before touching the clipboard, and the renderer keeps the transcript on the dictation panel for 20 s with a "Not pasted" notice (`showFinalText(text, { notice, hideAfterMs })`), Copy and close; the clipboard is written only by Copy or when `keepTranscriptionInClipboard` is on
  - Windows: native fast-paste helper with a PowerShell SendKeys fallback
  - Linux: compositor-aware Wayland paste (Hyprland sendshortcut, wlroots wtype, GNOME/KDE portal keysyms) with native uinput/XTest and system-tool fallbacks. KDE's portal paste sends Shift+Insert to every window but Warp, which binds paste to Ctrl+Shift+V only: KWin resolves keysyms in the active layout only, so a Ctrl+V on a non-Latin layout arrives as Ctrl alone (#2055). The app runs on XWayland, which the compositor won't let read a native Wayland app's clipboard while a Wayland window is focused, so `_saveClipboard` falls back to `wl-paste --type text` when Electron reads nothing; otherwise the restore would wipe the user's clipboard. On KDE it also takes wl-paste's UTF-8 plain text whenever it differs from Electron's, since KWin can leave a stale X11 owner in place after a Wayland app copies, so a rich or image restore first writes the original's text (empty for an image) to Wayland, or the app's own transcript or selection sentinel left there would read as newer. A Wayland-only copy with no plain text (a screenshot copied in Spectacle) isn't saved, so a dictation replaces it with X11's older text
  - Linux: wlroots, Hyprland and niri (xwayland-satellite) hand XWayland's clipboard to a native Wayland app only while an X11 window has focus; Mutter, COSMIC and KWin 6.0.3+ do it themselves (KDE also writes the transcript and primary selection with `wl-copy`, and Settings asks for wl-clipboard there too, since `_saveClipboard` reads the Wayland clipboard there with `wl-paste`). There (`requiresWlCopy` in `linuxSession.js`; a leftover `SWAYSOCK` or Hyprland signature under another desktop doesn't count) the transcript reaches Wayland apps only through `wl-copy`, so `_pasteText` pastes only when wl-copy wrote both the Wayland clipboard (`_writeClipboardWayland`) and the primary selection that terminals paste on Shift+Insert (`_writePrimarySelection`). `wl-copy --primary` goes through data-control, which still takes a primary selection under niri `disable-primary` (checked on niri 26.04) and Hyprland `middle_click_paste = false` (its data-control code never reads that option). Otherwise it injects nothing and returns `reason: "wl-copy-missing"` (not installed) or `"wl-copy-failed"` (e.g. killed by its 200 ms timeout): the renderer shows the dictation-error pill (Retry writes and pastes the kept text again, never records), a selection edit reports `code: "wl_copy_missing"`/`"wl_copy_failed"`, and the paste-tools card and Settings → Wayland Paste Setup ask for wl-clipboard (#2621). There, a missing `wl-copy` is probed again rather than read from the 30 s command cache, so one installed after a held-back paste counts at once. Every `wl-copy` write (`spawnWlCopy`) and the X11 `xdotool type` terminal fallback take the text on stdin, never as an argument, since other accounts can read a process's arguments
  - Linux COSMIC: paste reads the focused app from cosmic-comp's `zcosmic_toplevel_info_v1` (`cosmicToplevel.js`, a minimal Wayland wire client, bound at version 1, which still sends app_id and state), never from xdotool, whose XWayland answer goes stale while a native Wayland window has focus. COSMIC uses `uinput` (`Shift+Insert`, or `Ctrl+Shift+V` via `--terminal` in Warp) and `ydotool` rather than `wtype`, since `cosmic-comp` drops virtual-keyboard modifiers (`pop-os/cosmic-comp#2945`). Short terminal names (`st`) match whole words only, or every `com.system76.*` app id would read as a terminal
  - Linux: before any paste or selection-copy chord, `linux-fast-paste --capabilities --await-modifier-release <ms>` waits for physically held modifiers to be released (XKB state on X11, `EVIOCGKEY` on Wayland; `unknown` without `/dev/input` access pastes as before). A chord injected into held keys arrives as a different shortcut, and a virtual device cannot release another device's key (#2113). Still held after 1.5 s → not pasted, `reason: "modifiers-held"`, and the renderer shows the dictation-error pill with the transcript on the clipboard; a selection edit blocked the same way reports `code: "modifiers_held"` and gets the same pill. `ydotoold`'s virtual keyboard is ignored, since an interrupted chord can leave its modifier down, and an unreadable key state is logged once per session. The wait runs before `pasteLinux` detects the target window, and a selection copy that had to wait looks the target up again, since focus can move while a key is held: a fresh capture then runs the command on its own (`focus_moved`), and a revalidated session declines as `target_changed`. Retry on a modifiers-held pill pastes the kept transcript again rather than recording again (the macOS/Windows push force-stop pill keeps its record-again Retry, since neither platform waits for held keys), ignores clicks while its paste is pending, and never dismisses a newer pill. `useAudioRecording` keeps the pill in processing until the paste attempt settles (the audio manager settles before the paste starts), but never reports that to main, which drops dictation hotkeys while processing; a paste held back after the next dictation started leaves the transcript on the clipboard without a pill. The helper measures its wait on `CLOCK_MONOTONIC`, since the JS watchdog kills it at timeout + 1 s
- **database.js**: SQLite operations for transcription history
  - Notes and folders sit in spaces: teamspaces, and one Private section per account and workspace (see §22, Private Notes and Default Workspaces). `getPrivateSpaceId()` files every note that names no space. A later `user_version` step must check `>= 6` as well, or on a device whose v6 split failed it would set its version and the split would never run again. `account_workspace_scopes` keeps each account's last accepted workspace scope, restored only at launch (D43)
  - Subfolders, one level deep: `folders.parent_folder_id` (`ON DELETE SET NULL`). A subfolder can't hold folders, a folder with subfolders can't be nested, and default folders can hold subfolders but can't be nested. Names stay unique per space across both levels (a clash returns `takenName`, `takenInFolderId`). Deleting a folder deletes its subfolders first, each with its own journal and `folder-deleted`; moving one carries its subfolders, with every move refusal checked across the whole subtree. A folder deleted on another device unfiles its notes in place and leaves its subfolders top-level; only a note's own tombstone removes it. Notes can't be saved or moved into a folder whose delete is pending, and a write to a deleted note is refused (`note_deleted`). Sync pushes parents before children and leaves `private_workspace_id` out for a Private subfolder so the server inherits its parent's; pulls link parents after each page (`applyCloudFolderParents`)
  - Transcriptions, chats, dictionary words and snippets are personal in every space: `account_id` is stamped on write and on pull, and every read, delete by id, pending queue and pull merge is scoped. `activeAccountId` is the signed-in account and stamps every new row, tombstone, claim and counter; `_visibleAccountId()` is whose rows are in view: the signed-in account, or signed out the device's only recorded account (`device_accounts`, written when an account is set active, seeded at launch from the account ids already in the owned tables, cleared by account deletion; `hasOtherAccountRows` counts it, so an account that signed in and wrote nothing still makes the device shared). Reads, by-id edits and deletes, duplicate hiding and the recordings scope use `_ownedRowScope` (visible account); pending queues, client-id lookups and pull merges use `_syncRowScope` (signed-in account), so signed out on a sole device the account's rows stay visible and editable, and its edits wait for its next sign-in. A NULL row (signed out, or from before attribution) is visible to everyone; for words and snippets the account's own row hides a NULL twin with the same key (keys compare case-insensitively through `fold_key`, a function registered on the connection that folds as JS `toLowerCase` does, since SQLite's `lower()` folds only ASCII; the indexes keep `lower()` so an older build can still open the database). `legacy_unattributed` marks rows from before attribution: 1 until a cloud match claims it for an account, 2 once this device uploaded it for whichever account synced first, which proves nothing, so it stays NULL. At sign-in, the only account on a device (`hasOtherAccountRows` false) takes every legacy row no cloud holds (`claimLegacyRowsOfOnlyAccount`); one with a cloud id waits for its own cloud to prove it, and so does a word or trigger whose other casing has one. With another account on the device, a 404 parks a legacy row rather than re-creating it, and account deletion leaves it. Clear history, retention and single deletes (dictation, word, snippet, chat) stamp an unattributed row's tombstone with the signed-in account, so only its token pushes the delete and another account's cloud copy stays; signed out they stamp nobody. Push acks (`markTranscriptionSynced`, `markDictionaryEntrySynced`, `markSnippetSynced`, `markConversationSynced`) only reach an unattributed row or the account's own. A signed-out chat fork keeps its source chat's account. A dictation is stamped with whoever was active when it was spoken, not when it finished (`_accountSpokenUnder`), and a voice command from an account that has since left is dropped (`accountChangedSince`, true only when that account was a real one other than the active one, so a guest signing in mid-command keeps it). Signed-out rows that never sync (failed dictations, container chats) join the account at sign-in (`claimSignedOutLocalRows`). Hard-deleting the account's word or snippet beside a legacy copy with a cloud id leaves a synced tombstone that keeps hiding the copy, since it may be another account's
  - `set-active-account-scope` scopes the account the renderer names only once the auth server's `get-session`, asked by main with the stored bearer, names that account; otherwise it refuses with `ACCOUNT_MISMATCH`, or `ACCOUNT_UNVERIFIED` when there was no answer (the renderer retries a refused scope). A binding (`account-scope-binding.json`) that already pairs the bearer with the account skips the lookup, so it runs once per sign-in or token rotation, and windows asking at once share it. `delete-account-data` erases only the account bound to the current bearer
  - IPC writes from a sync pass are fenced to the sign-in that read the data (`isStaleSyncAck`, which refuses a missing generation, and one whose scoped account (`scopedAccountByGeneration`) is no longer the database's active account, so a session revoked under the same token can't store pulled rows with no owner; `db-clear-dictionary-cloud-id` and `db-clear-snippet-cloud-id` take the generation too); whole-list dictionary and snippet saves name the account the window's list belongs to, and a save main refuses as another account's makes the window take what SQLite holds. Renderers that follow the rows take their baseline from `get-database-account-scope` and `database-account-scope-changed` (`{ accountId, visibleAccountId }`, from `getAccountScope()`), not `get-active-account-scope`, which answers from the credential binding and reads signed out between a token rotation and the re-scope: the lists' account (`settingsStore`) follows `accountId`, and history (`transcriptionStore`) reloads only when `visibleAccountId` changes. In-flight recording updates (`updateTranscriptionStatus`, `updateTranscriptionAudio`) stay unscoped on purpose, and the IPCs a user reaches (`update-transcription-text`, `retry-transcription`, audio reads) check the row first; `retry-transcription` gives up when the account changes mid-retry, not when the token rotates. Recordings are per account too: Clear All Audio and the storage count skip another account's. Audio retention is device-wide like its setting, so a recording expires whoever owns it. The Insights summary follows the active account and shows only unattributed counters signed out. The Insights claim skips a counter whose dictation is another account's or, on a shared device, an unproven legacy row (`_claimableAnalyticsSql`)
  - `SyncService` keeps its pull cursors per account (`claimSyncCursors`, saved under `lastSyncedAt.byAccount.<id>`), so an account's first pass reads its whole history and a returning one still gets deletes. Cursors from before owners were recorded stay with the first account to sync, which runs one snapshot pull (`backfillUnownedCursors`) that also claims its legacy rows. The snapshot records each table as it finishes (`syncCursors.unownedClaimProgress`), so a retry repeats only the tables still outstanding, and one that keeps failing waits 5 minutes, doubling up to an hour. The note-feed replay counters are saved and restored with the cursors. `forgetAccount` drops every cursor, counter, claim marker and parked record that names a deleted account
  - A pulled dictation the cloud holds without a client id (uploads, older clients) is found by `cloud_id` (`getTranscriptionByCloudId`) and stored with the cloud id as its client id, so a full pull never stores it twice. Launch merges copies older builds stored that way (`_mergePulledTranscriptionCopies`): identical, synced, audio-free copies of one cloud row are hard-deleted with their history counters and the kept copy takes the earliest timestamp. Neither is tombstoned: a transcription delete is pushed by cloud id and would take the dictation, and the cloud removes duplicate counters itself and may have kept any copy's. A cloud delete of such a row removes every local copy
  - A pass is pinned to the sign-in it started under (`passGeneration`, `passIsCurrent`): every stage boundary and dirty-flag loop ends the pass once the token generation changes, a same-account rotation included, so it can't finish as the next account or advance that account's cursors. The next trigger runs the rest
  - A delete the cloud didn't confirm (a 404, or a dictation the batch answer leaves out) ends only for the pass's own row, or an unattributed one on a device no other account has used (`openDeleteQueue`). Otherwise the tombstone may be another account's, so it stays and is parked for this account (`parkedDelete.<kind>.<account>`) until its owner signs in. A word or snippet whose PATCH 404s is never parked when it is the pass's own row
  - Sharing a personal word to a workspace list sends it as `{id, word}` only when it is the signed-in account's own row; an unattributed row carrying a cloud id goes as a plain word
  - A chat's cloud create inserts its messages again on a client id already in the cloud, and leaves that row's tombstone in place, so `SyncService` sends a chat's messages in a create only once. An edit during the create (`acknowledgeConversationCreate` outcome `changed`) links the returned copy and keeps the chat pending; a create that may already have landed (`cloud_create_attempted`) goes without messages. Both then read the copy and send only what it lacks (`sendMissingConversationContent`), so a retry repeats nothing. Every local write to a chat (`addAgentMessage`, `updateAgentMessage`, `updateAgentConversationTitle`) sets it pending again, since only pending chats are pushed: a synced chat's later messages reach the cloud this way. The pull also queues a linked, synced chat whose copy lacks some of its messages and holds fewer with text (`markConversationPending`), and each account checks its synced, linked local chats once by cloud id (`repairUnsentChatMessages`), so ties in the cloud list's timestamp pagination cannot hide what builds before this left on the device. A message counts as sent while the copy holds one of its role in its place, whatever the text: a reply regenerated in place isn't sent again, and the cloud, which can't change a message, keeps the earlier text. Marking the chat synced takes the copy's `updated_at`, so the same pass's pull doesn't put that text back over this device's. A create answered with a tombstone gives the chat a new client id (`replaceConversationClientId`). In the pull, a tombstone deletes a live chat only when it is linked to that copy, and a cloud copy with fewer messages never replaces a chat. Pulled rows keep the cloud's ISO timestamps beside SQLite's format, so chat messages are read in `id` order and chat lists sort on `datetime(updated_at)`
- **debugLogger.js**: Debug logging system with file output
- **localModelPolicyGate.js**: Main-process authorization for workspace allow lists of local models (`transcription`/`llm.allowedLocalModels`; `null` allows all, `[]` none). Every manager in `ipcHandlers.js`'s gate setup gets `localModelPolicy`; a new local engine or server must be added there, or it runs unenforced. `runLocalModelOperation` holds a lease across nested calls (`AsyncLocalStorage`), rechecked before network transfer, native load and inference, and when a result is delivered. Decisions reuse `policyRules.ts`. A held verdict answers at once and refreshes behind it, so a slow network never holds up dictation; only an identity with no verdict waits. A token change refuses new work until its verdict lands, while running work and loaded servers keep theirs (`retained`); `cancelJobs` ends work on an account switch or sign-out, and an unresolved verdict never stops anything. Under a guest or unmanaged verdict a blank model means the engine's default; only a managed policy refuses it. Refusals carry `POLICY_MODEL_BLOCKED`, `POLICY_LOCAL_MODE_BLOCKED`, `POLICY_APP_VERSION_BLOCKED` or `POLICY_UNRESOLVABLE` and are terminal: no retry, no fallback to another engine or the cloud. Transfers keep `createDownloadSignal`'s plain signal, which `bindLocalModelDownload` connects to the lease. In the renderer, `selectPolicyEffectiveSettings` leaves a blocked selection inert (`policyBlockedLocalScopes`) without touching the saved preference, and Local turned off moves the member to an allowed mode
- **assemblyAiDictation.js**: AssemblyAI's Dictation API (BYOK model `dictation`), the one batch model on a realtime-only provider (`isStreamingOnlySelection` in `transcriptionRoute.ts`). `transcribeWithAssemblyAiDictation` posts a finished recording to `dictation.assemblyai.com/v1/transcribe` (raw key, the dictionary as `keyterms_prompt`, the language only when it is one of the API's 32) and returns the verbatim `text` plus `cleanedText`, the provider's own rewrite, absent when only the rewrite failed. The dictation proxy (`proxy-assemblyai-transcription`), `retry-transcription` and the voice-take file handler all call it; voice takes keep the verbatim text. All three paths require workspace permission for AssemblyAI transcription and LLM inference before upload, including verbatim voice takes. An enforced enterprise cleanup provider also blocks upload. The rewrite replaces the app's cleanup pass only under `providerCleanupStandsIn` (`dictationRouting.js`): cleanup on, no managed cleanup selected, and no custom cleanup prompt or Tone & Style that the app's own cleanup could apply. Assistant commands and translation always take the verbatim text
- **elevenLabsTranscription.js**, **elevenLabsStreaming.js**: `transcribeWithElevenLabs` posts a finished recording to ElevenLabs Scribe (`api.elevenlabs.io/v1/speech-to-text`, BYOK provider `elevenlabs`) and returns `{ text, model, acceptedKeyterms }`, plus `segments` when an upload asks for `timestamps` or `diarize`: Scribe's words grouped by `groupWordsIntoSegments` (a new segment on a new speaker, a pause over 1 s, a sentence end past 20 s, and 30 s at the latest), which `transcribe-audio-file-byok` turns into a speaker transcript when Speaker detection is on (`shouldUseByokDiarize`). Dictation and Retry never ask for either. Silence is an empty `text`: an empty or `[pause]` transcript (`SCRIBE_SILENCE_MARKER`, `src/utils/scribeSilence.js`, which Retry, the dictation result check and the OpenRouter upload compare against too), or audio under 100 ms, refused as `audio_too_short`. `transcribeElevenLabsSpeech` (`ipcHandlers.js`) turns it into `NO_SPEECH_DETECTED` for its three callers: the dictation proxy (`proxy-elevenlabs-transcription`, cancelled through `cloud-transcribe-cancel`), `retry-transcription` and `transcribe-audio-file-byok`. Only dictation sends the dictionary, as keyterms filtered to ElevenLabs' limits (`src/utils/elevenLabsKeyterms.js`); a request still refused over them goes again without them. `acceptedKeyterms` is what the accepted request carried (none after that retry), and the renderer runs `rejectOrStripElevenLabsEcho` on every proxy result. The key check (`providerConnectionTest.js`) posts to the same route without audio: a 400 or 422 passes the key unless its code is `invalid_api_key`, a 402 passes it, and a 401 rejects it unless its status is `quota_exceeded`. `ElevenLabsStreaming` is the socket client for Scribe v3 Live (`scribe_v3_live`), which is Note Recording only (`isNoteRecordingOnlyTranscriptionModel`). It queues what `sendAudio` takes and sends one message of at most 1 s every 100 ms (a replay sent frame by frame is closed as `queue_overflow`), so `audioBytesSent` counts audio taken, not written. It commits before the server's own cut, which comes about 35 s after the last commit and loses the word under it: in a 0.2 s pause once 20 s have gone out, and with the first keep-alive of a capture gap, each commit carrying 0.35 s of silence because a bare one is refused (`commit_throttled`). A pause is audio under the meeting's activity level for its stream (`MEETING_MIC_ACTIVITY_RMS`, `MEETING_SYSTEM_ACTIVITY_RMS`, picked by `streamLabel`), since the microphone has no gain control and a quiet speaker sits under dictation's speech level. A stop sends three commits and ends at the second empty committed transcript in a row, or 2 s plus 0.15 s per second flushed after them; one that flushed more than live audio queues (3 s, a replay still leaving) waits for that deadline, because the VAD's empty answers to pauses in the flushed audio can't be told from the stop's own. A `finalize` that throws still closes the socket; an open partial becomes a final then, and before a dropped socket, a fatal error or the session time limit is reported. Audio still queued when a session ends unasked is kept for the reconnect replay (`takeUnsentAudio`, read by `requeueUnsentMeetingAudio` in `ipcHandlers.js`), and exact silence handed over faster than it can leave, such as a capture gap repaired in one burst, is not queued. A capture time more than 0.5 s past the audio before it anchors the clock again, so a replay with such holes keeps its timing. Its errors are built by `providerHttpErrors.js`, and `describeMeetingSetupError` (`meetingRecordingStore.ts`) translates a start error that carries `messageParams`. The socket authenticates with the saved key whatever the mode (`SAVED_KEY_PROVIDERS`), and `elevenlabs-realtime` in `realtimeTokenProviders.js` releases it only for `purpose: "meeting"`. Keyterm limits are 100 terms of 50 characters for batch and 50 of 20 on the socket, five words in both
- **sarvamTranscription.js**: Sarvam AI's REST speech-to-text (BYOK `saaras:v4`/`saaras:v3`), used by uploads, retries and dictation's batch fallback. `transcribeWithSarvam` converts the audio to 16 kHz PCM and sends pieces of at most 30 s, cut at the quietest frame of the last two seconds, with the output mode (`codemix` by default; `transcribe`, `verbatim`, `translate`, `translit`), the language as Sarvam's `xx-IN` code (none on auto) and, on v4, up to 50 dictionary keyterms. A piece rejected on its own (400/413/422) is skipped; any other failure stops the upload, and what was transcribed is kept with `[missing audio]` marks unless more than half was lost, as the OpenRouter upload does. Dictation callers wait up to 10 s on a rate limit with a 30 s attempt timeout; uploads pass `SARVAM_UPLOAD_LIMITS` (60 s each). A timed-out attempt is not retried
- **sarvamRealtimeStreaming.js**: Sarvam's realtime WebSocket (`/speech-to-text-realtime/ws`) for dictation (`SarvamRealtimeStreaming`, 16 kHz) and Note Recording (`SarvamMeetingStreaming`, 24 kHz tracks downsampled with phase kept across frames). Audio goes in base64 frames of 8,000 bytes, a ping every 20 s keeps an idle socket open, and `end` drains the last utterance. Keyterms ride in the URL, capped by encoded size because Sarvam's gateway refuses a request line over about 8 KB. A refused key or spent budget is fatal (no reconnect, no batch fallback); a 1003 rate-limit close reads as `PROVIDER_RATE_LIMITED`. Dictation captures are bound in main to their renderer, account and key generation (`reserveSarvamCapture`); one begun signed out continues for whoever signs in during it
- **meetingCaptureClock.js**: Capture times for meeting audio. `captureStartFromDelivery` dates a 24 kHz chunk's first sample from its arrival, and `createMeetingCaptureClock(bytesPerMs)` maps a provider's audio offsets back to capture time across pauses and delivery bursts: Sarvam, the OpenAI realtime and AssemblyAI clients (which pass their own stream rate, AssemblyAI as a function since its rate is known only once the session opens), and the raw diarization captures (`meetingClockByPcm` in `ipcHandlers.js`). The macOS tap's timeline (`meetingAudioTimeline.js`) anchors at first-sample time only for Sarvam; other providers time the microphone at arrival, so their system track keeps its arrival anchor
- **providerHttpErrors.js**: Pure ESM classifier for BYOK provider failures (transcription and AI models), shared by main (require(esm)) and renderer. `providerHttpError({ provider, status, body, headers, model, surface, selfHosted })` builds an Error carrying `code` (`PROVIDER_AUTH_FAILED`, `PROVIDER_QUOTA_EXHAUSTED`, …), `messageKey` (`providerErrors.*`), `messageParams`, `settingsTarget` (`speechToText`/`llms`, fixable errors only) and redacted `technicalDetails`; `asProviderError` classifies AI SDK, timeout and network errors and leaves already-keyed errors alone. Raw provider bodies never reach UI text. Rendered by `src/utils/describeProviderError.ts`
- **selfHostedMeetingTranscription.js**: Pure ESM helper for live Note Recording against a self-hosted speech server, loaded by main through `require(esm)`. Delegates URL validation, endpoint building and language hinting to `transcriptionRoute.ts` (`resolveSelfHostedMeetingRoute`), slices oversized 16 kHz PCM buffers into <=30 s WAV chunks (`slicePcm16kBuffers`), bounds one-shot transient retries (`requeueSelfHostedEntries`), and posts chunks with a 30 s timeout and session abort signal, classifying HTTP/network/redirect failures through `providerHttpErrors.js` with meeting-surface headers only (`selfHostedSttHeaders.js`).
- **devServerManager.js**: Vite dev server integration
- **dockManager.js**: Single owner of the macOS Dock icon
  - The icon follows the control panel: it appears when the panel opens and goes away when the panel closes to the tray, so no other caller (in particular the dictation panel's hide path) can resurrect it
  - Every path that surfaces or hides the control panel reports that state explicitly: openers (tray, app menu, deep links, `activate`, second instance, first show) go through `windowManager.showControlPanel()`, hiding through `hideControlPanelToTray()`
  - `showControlPanel()` reports the Dock before restoring, showing and focusing the window: on an active app `dock.show()` activates the Dock and then re-activates the app, which macOS does not honour, so a window surfaced first is left behind the previously frontmost app
  - `showControlPanel()` calls `show()` even on an open panel, since on macOS that activates the app and `focus()` does not; openers that send the user to another app (meeting-prompt Join, the meeting hotkey, Upcoming Meetings' Join & transcribe) pass `{ activate: false }`, so an open panel updates behind the meeting instead of covering it. A hidden panel is still shown
  - `app.dock.show()`/`hide()` run only when the requested state differs from `app.dock.isVisible()`, so reopening an already open panel never triggers that Dock hand-off
  - Never derive that state from the window's `show`/`hide` events: on macOS those are occlusion events, so they also fire when the panel is merely covered by another window, minimized, or on another Space, and the icon flickers as the user switches windows
  - Decision logic lives in `dockPolicy.js` (pure, unit-tested in `test/helpers/dockPolicy.test.js`)
- **dragManager.js**: Window dragging functionality
- **environment.js**: Environment variable and OpenAI API management
- **hotkeyManager.js**: Global hotkey registration and management
  - Named hotkey slots: `dictation` and `meeting` (the removed `voiceAgent` and `translation` slots keep their saved keys, unread)
  - Handles platform-specific defaults (GLOBE on macOS, Control+Super on Windows/Linux)
  - Auto-fallback to F8/F9 if default hotkey is unavailable
  - Notifies renderer via IPC when hotkey registration fails
  - Integrates with GnomeShortcutManager for GNOME Wayland support
  - Integrates with HyprlandShortcutManager for Hyprland Wayland support
  - Integrates with KDEShortcutManager for KDE Wayland support
  - Integrates with CosmicShortcutManager for COSMIC Wayland support, routes unmanaged Wayland Tap/Hold shortcuts through `linux-key-listener` (`evdev`) when `/dev/input` is readable (including `setgid` binaries), and serializes hotkey updates and capture-mode transitions via `runExclusive`
  - Starts `LinuxDbusService` (`com.openwhispr.App`) across all Linux sessions without coupling D-Bus presence to `isUsingNativeShortcut()`
  - Each press and release of a bound hotkey writes a debug-level `Hotkey event` line (`logHotkeyEvent`: source, action, key, owning slots, activation mode; key names only). Unbound keys and hotkey capture are skipped, since the macOS listener reports every right modifier and side mouse button. Every `globalShortcut` registration goes through `registerGlobalShortcut`, which logs a held key once and leaves keys the Windows/Linux listener watches to that listener; GNOME, KDE, Hyprland and COSMIC report through their `onHotkeyEvent` hook, and `handleMacPushModifierUp` logs the release of a macOS compound hold
- **linuxDbusService.js**: Universal Linux session D-Bus server (`com.openwhispr.App` at `/com/openwhispr/App`) shared by GNOME, Hyprland, COSMIC, the `linux-launcher.js` CLI control fast-path, and external compositor/script bindings (`Toggle`, `StartDictation`, `StopDictation`, `CancelDictation`, `PttDown`, `PttUp`, `ToggleMeeting`, `ToggleVoiceAgent`, `ToggleTranslation`, `GetStatus`) with bounded 5 s `requestName` timeout
- **linuxCliControl.js**: Parses and dispatches non-focus-stealing CLI control flags (`--toggle-dictation`, `--start-dictation`, `--stop-dictation`, `--cancel-dictation`, `--toggle-voice-agent`, `--toggle-translation`, `--toggle-meeting`), paired with sub-5 ms `dbus-send` / `gdbus` / `busctl` interception in `scripts/lib/linux-launcher.js` and local `CliBridge` `/v1/dictation/*` routes
- **linuxConfigFile.js**: Shared symlink-safe, `uid`/`gid`-preserving, `fsync` atomic config writer used by `hyprlandShortcut.js` and `cosmicShortcut.js`
- **linuxKeysyms.js**: Shared Electron accelerator → X11/XKB keysym conversion and shifted punctuation handling used across Linux shortcut backends
- **cosmicShortcut.js**: Native COSMIC Wayland shortcut integration (`$XDG_CONFIG_HOME/cosmic/com.system76.CosmicSettings.Shortcuts/v1/custom` RON map watched by `cosmic-comp` via `inotify`), supporting both regular-key chords and modifier-only chords (`Control+Super`) in Tap mode with conflict checks against system defaults and atomic config writes; COSMIC Hold delegates to `linux-key-listener` (`evdev`)
- **gnomeShortcut.js**: GNOME Wayland global shortcut integration
  - Dictation Hold presses and releases through the Global Shortcuts portal, but Mutter sends no `Deactivated` when a modifier is released before the hotkey's own key. In Hold, `reconcileNativeKeyListeners` (windowManager.js) keeps the Linux key listener on the dictation hotkey as a spare release source that covers that order; it needs `/dev/input` access. Without it, `HotkeyManager.getGnomeHoldReleaseHelp` has Settings and onboarding name the key to release first and, when access is denied, show the input group setup (`LinuxPttSetupInfo` with `releaseOrder`).
  - Uses D-Bus service to receive hotkey toggle commands
  - Registers shortcuts via gsettings (visible in GNOME Settings → Keyboard → Shortcuts)
  - Converts Electron hotkey format to GNOME keysym format
  - Only active on Linux + Wayland + GNOME desktop
  - D-Bus transport: `@homebridge/dbus-native` (pure JavaScript, no native addons)
- **hyprlandShortcut.js**: Hyprland Wayland global shortcut integration
  - Uses D-Bus service to receive hotkey toggle commands (same `com.openwhispr.App` service)
  - Registers shortcuts via `hyprctl keyword bind` (runtime keybinding)
  - Converts Electron hotkey format to Hyprland bind format (`MODS, key`)
  - Only active on Linux + Wayland + Hyprland (detected via `HYPRLAND_INSTANCE_SIGNATURE`)
  - D-Bus transport: `@homebridge/dbus-native` (pure JavaScript, no native addons)
- **kdeShortcut.js**: KDE Wayland global shortcut integration
  - Uses D-Bus to communicate with KGlobalAccel for global hotkey registration
  - Registers hotkeys via `setShortcut`/`doRegister` D-Bus calls on the KGlobalAccel interface
  - Listens for `globalShortcutPressed` signals to trigger callbacks
  - Converts Electron hotkey format to Qt key codes
  - Only active on Linux + KDE desktop (detected via `XDG_CURRENT_DESKTOP`)
  - D-Bus transport: `@homebridge/dbus-native` (pure JavaScript, no native addons)
- **autoStart.js**: Single entry point for launch at login, used by `ipcHandlers.js` and `main.js`
  - Dispatches to `setLoginItemSettings()` on macOS/Windows and to `linuxAutostart.js` on Linux
  - `getAutoStartState()` returns `{ enabled, requiresApproval }`; `requiresApproval` is macOS-only and means SMAppService registered the item but the user has not allowed it under System Settings → General → Login Items yet
  - `wasLaunchedAtLoginHidden()` decides whether this launch should go straight to the tray
  - `syncAutoStartEntry()` runs from `initializeCoreManagers()` and repairs entries written by older builds
  - Decision logic lives in `autoStartPolicy.js` (pure, unit-tested in `test/helpers/autoStartPolicy.test.js`)
- **autoStartPolicy.js**: Electron-free launch-at-login and relaunch decisions
  - `HIDDEN_LAUNCH_FLAG` (`--hidden`) is how a login launch tells the app to start in the tray. Windows has no native equivalent (`openAsHidden` is macOS-only and a no-op on macOS 13+), so the flag rides on the login item's `args`; Linux puts it on the autostart entry's `Exec`; macOS uses `wasOpenedAtLogin` instead
  - On Windows, read the state from `executableWillLaunchAtLogin`, never from `openAtLogin`: `openAtLogin` only compares the `Run` value against the current executable and args and ignores the `StartupApproved` key that Task Manager and Settings write when a user disables a startup app
  - Reads and writes must pass identical `args`, or `openAtLogin` always reports false
  - `getRelaunchOptions()` and `getRelaunchWaiter()` shape the `relaunch-app` IPC that follows `cleanup-app` (Reset app data; Delete account with device erase): the relaunch drops `--hidden` and any cold-start deep link, and an AppImage is started again from its on-disk file (`$APPIMAGE`) by a detached waiter, since it runs from a FUSE mount that disappears when the app exits. The handler in `ipcHandlers.js` only quits under `npm run dev` and, on macOS with an update Squirrel already holds, hands the restart to the updater
- **linuxAutostart.js**: Launch-at-login on Linux via an XDG autostart entry
  - `app.setLoginItemSettings()` is a no-op on Linux, so the entry is written directly to `$XDG_CONFIG_HOME/autostart/open-whispr.desktop`, matching the executable name electron-builder packages under
  - `Exec` resolves from `$APPIMAGE` first: `process.execPath` is the ephemeral AppImage FUSE mount
  - `isAutostartEnabled()` honors `X-GNOME-Autostart-enabled=false` and `Hidden=true`, which GNOME Tweaks and KDE's autostart editor write in place instead of deleting the file
  - `Exec` carries `--hidden` (see `autoStartPolicy.js`), and `syncAutostartEntry()` compares against the full value including that flag — comparing against the bare path would make every launch look stale
  - `syncAutostartEntry()` runs from `autoStart.syncAutoStartEntry()` in `initializeCoreManagers()` and re-points a stale `Exec` after the executable moves (renamed or auto-updated AppImage); it never re-enables an entry the user disabled, and no-ops in development
  - Unit-tested in `test/helpers/linuxAutostart.test.js`
- **ipcHandlers.js**: Centralized IPC handler registration
- **oauthDeepLinkGuard.js**: Browser sign-in PKCE guard and callback validator (Google, Microsoft, Apple, SSO). `auth-begin-oauth-signin` issues a 32-byte `state` and S256 `code_challenge` for `desktop-callback` while keeping the `code_verifier` in main (15 min TTL, up to 5 concurrent pending attempts, capped exchange failures). `handleOAuthDeepLink` and the dev-only loopback bridge accept only `?code=&state=` on `auth/callback` for a pending attempt, redeem via `POST /api/desktop-signin/token`, refuse links carrying `bearer_token` or `token`, and require confirmation before replacing a live session belonging to a different account.
- **windowsKeyManager.js**: Windows Push-to-Talk support with native key listener
  - Spawns native `windows-key-listener.exe` binary for low-level keyboard hooks
  - Supports compound hotkeys (e.g., `Ctrl+Shift+F11`, `CommandOrControl+Space`)
  - Emits `key-down` and `key-up` events for push-to-talk functionality
  - Graceful fallback if binary unavailable
- **meetingDetectionEngine.js**: Orchestrates meeting detection from all sources
  - Gates notifications during recording (tap-to-talk and push-to-talk)
  - Post-recording cooldown (2.5s) before showing queued notifications
  - Priority-based coalescing (process > audio) — one notification, not three
  - Both detectors start off and only run once the renderer has synced its saved notification preferences (`sync-notification-preferences`); they stop when meeting prompts are disabled and restart when re-enabled. The derivation lives in `meetingDetectionPreferencePolicy.js` (pure, unit-tested in `test/helpers/meetingDetectionPreferencePolicy.test.js`); `ipcHandlers.js` is a thin adapter over it
- **managedDevicePolicy.js / effectivePolicyManager.js**: Reads administrator-controlled device policy (forced macOS preferences, 64-bit HKLM registry, root-owned Linux policy.json and device.json) before policy-dependent startup. Merges it with credential-fenced workspace policy. Invalid device sources fail closed; RequireSignIn=false always limits the device to local processing, including saved accounts. Effective snapshots have monotonic revisions and survive sign-out. The legacy DisableMeetingRecording alias is consumed through the same trusted reader. Local model assets and software updates use explicit infrastructure sessions; product-cloud traffic is gated in main and renderer transports.
- **meetingProcessDetector.js**: Detects running meeting apps
  - macOS: Event-driven via `systemPreferences.subscribeWorkspaceNotification` (zero CPU)
  - Windows/Linux: Shared `processListCache` polling (30s interval)
  - Scans are start-generation guarded: a process-list read that completes after `stop()` or a newer `start()` is discarded, since the detector is now stopped and started at runtime (notification toggles, auto-end sessions)
- **audioActivityDetector.js**: Detects microphone usage for unscheduled meetings
  - macOS: Event-driven via `macos-mic-listener` binary (CoreAudio process objects; aggregate device activity prompts only while a known meeting app is running)
  - Windows: Event-driven via `windows-mic-listener.exe` (WASAPI sessions, self-PID exclusion)
  - Linux: Event-driven via `pactl subscribe` (PulseAudio source-output events)
  - Windows/Linux: Graceful fallback to polling if the native approach fails; macOS has no safe polling signal and respawns the listener with backoff instead
- **processListCache.js**: Shared singleton process list cache (5s TTL, `ps-list` npm)
- **meetingCaptureApps.js**: Names the app behind a capture PID for meeting detection, from `processListCache`: macOS takes the outermost `.app` bundle in the executable path (ps-list reports a long, spaced path as `name`, not `path`), Windows the image name, Linux the executable; Windows' unattributable pid 0 is never named. `AudioActivityDetector` looks up each external capture, and its ignore list and the prompt use the result
- **meetingEchoLeakDetector.js**: Audio-layer echo analysis for meeting recordings — O(1) PCM ring buffer correlates each mic chunk against the recent system-audio tap (lag search 0–500 ms: every fourth sample on a 4x-downsampled copy, then sample by sample around the three best lags, with a 0–3 kHz fallback when only the downsampled copy correlates) and classifies it `clean_local` / `suspected_render_bleed` / `double_talk`; tracks `hasProbedSystemAudio()` (resetting after ≥10 s of remote silence to re-probe output changes) and `hasRecentBleed()` (decaying after 15 s of clean system speech) so headphones and active AEC bypass reference-alignment delay and 3 s mic holdback without leaking onset echo. PCM-driven tests in `test/helpers/meetingEchoLeakDetector.test.js`
- **meetingMicGate.js**: Pure RMS/peak chunk stats + the meeting mic gate verdict (`send` / `zero` for streaming, `send` / `skip` for local) with the exported silence and bleed thresholds; `ipcHandlers.js` (`dispatchMeetingAudioBuffer`, `transcribeLocalMeetingChunk`) only applies the verdict. Unit-tested in `test/helpers/meetingMicGate.test.js`
- **meetingMicHoldback.js**: Pure holdback/retract policy for risky mic finals — pending-final partition, retract window, risky-profile classifier, text-layer duplicate check, racing-retract candidate selection, pending-overlap partition. `ipcHandlers.js` keeps thin adapters over its closure state (`meetingDiarizationSegments`, `meetingPendingMicFinals`, `hasNearbyTranscriptMatch`). Unit-tested in `test/helpers/meetingMicHoldback.test.js`
- **meetingAuditLog.js**: Local JSON Lines audit log of meeting recordings for IT log collectors (#3029)
  - One line per `recording.started` / `recording.stopped` / `recording.refused`, with `sessionId`, `noteId`, `trigger` (start source), `reason` (stop reason or refusal code) and `durationSec`, plus the OS account name; never titles, attendee names or content
  - On while the effective policy is managed (MDM or workspace). Writes to MDM `AuditLogPath` when absolute, else `userData/audit/`; one `meeting-audit-<os-user>-YYYY-MM-DD.jsonl` per OS user per UTC day, each user's 90 newest kept, since `AuditLogPath` is device-wide. IT pre-creates a shared `AuditLogPath` writable by every user, with the sticky bit on macOS and Linux; the app creates a missing folder with the default mode. On macOS and Linux it refuses a daily file that is a symlink, a hard link or another user's, and rotation counts only the user's own single-link files; on Windows only the hard-link check applies, so the folder's ACLs must stop users creating files in each other's names. A line `AuditLogPath` can't take (a refused daily file, a folder it can't write) goes to `userData/audit/` instead, so a collector should read both. On macOS and Linux a share must keep each user's own file ownership: one that maps users to a single owner (NFS squash or an idmap mismatch, CIFS without unix extensions) has every line refused, leaving an empty daily file there. Writes go one at a time, so a share that stops answering holds up every later line and the crash marker until it answers
  - Starts and stops are logged at `meetingTranscriptionLifecycle` in `ipcHandlers.js`; refusals at the meeting policy gate (`audioFeaturePolicy.run`'s `onRefused`), the engine's manual starts (`onStartRefused`) and the renderer's own pre-check (`meeting-recording-refused` IPC)
  - A quit closes a live recording with `reason: "app-quit"` in `before-quit`, before its windows close. A quit to install an update doesn't wait for that write, so a stop it cuts short is written from the marker at the next launch. One the app never stopped (a crash, or a power cut that leaves the marker intact) is closed on the next launch with `reason: "interrupted"`, from a checkpoint marker in userData, tried once at launch (the marker goes either way)
  - Writes never block or fail a recording, and the log's entry points catch their own errors, so nothing it does throws into a start, stop or quit; each failure is logged once. Unit-tested in `test/helpers/meetingAuditLog.test.js`
- **meetingConnectionStartup.js**: Retries a meeting start's streaming connection (`connectMeetingWithRetry`, called from `startMeetingTranscription`). A transient failure (`isTransientMeetingConnectionError`: transport codes, ElevenLabs' `PROVIDER_TIMEOUT`/`UNAVAILABLE`/`UNREACHABLE`, Chromium `net::ERR_*` from token requests, 502–504) closes both tracks and tries again with fresh connections after 1 s and 3 s, stopping 45 s after the start; the first attempt keeps its own timeouts. Clients tag their own timeouts, 1006 closes and ws's untyped handshake failures with `networkCode` (`streamingCloseError.js`, before an enterprise session hides the message), which nothing else interprets, so dictation's error copy is unchanged. Refusals, fatal errors and certificate errors surface at once; a policy change that ends the start (including one that aborts its token request) reports its own refusal, and an attempt's own refusal outranks a bare abort, so policy refusals keep their code and audit line. `connectRealtimeStreaming` publishes both tracks only once both connect; until then each track's failures report to provisional handlers, so a fatal error from a ready track ends the start instead of leaving a dead track. Main sends `meeting-transcription-start-progress` (`accepted` once the lifecycle registered the session, from when the renderer's stop can cancel the connect; `retrying` before each retry), and the note shows "Reconnecting…" and, after exhaustion (`MEETING_CONNECTION_RETRIES_EXHAUSTED`), a failed banner with Retry connection while it's open, or a toast when it isn't. Quitting stops starts still connecting (`stopStartingSessions`). Unit-tested in `test/helpers/meetingConnectionStartup.test.js` and `test/helpers/meetingProviderStartupErrors.test.js`
- **meetingUsageMeter.js**: Meters OpenWhispr Cloud meeting time (Note Recording mode `openwhispr`) for the API's monthly meeting hours. Managed meeting mints carry the recording's session id as `meetingSessionId` (`managedMintBody` in `realtimeTokenProviders.js`), which the API registers; the meter, started and stopped by `meetingTranscriptionLifecycle` in `ipcHandlers.js`, posts the recording's total seconds to `POST /api/meeting-usage` every 5 minutes and at stop, and the API keeps the highest report, capped by the time since the session's first mint. Start to stop is the time counted, mute included. The API refuses a new session over the monthly limit with `MEETING_LIMIT_REACHED`, which `MeetingRecordingMount` shows with View Plans. A running session is never refused, so a meeting that crosses the limit runs to its end; when the report at its stop shows the month's hours used up, the meter's `onLimitReached` sends `meeting-limit-reached` to the control panel, and `MeetingRecordingMount` says so with View Plans. Limit notices offer upgrading only, never a local model or an API key. Unit-tested in `test/helpers/meetingUsageMeter.test.js`
- **meetingFragmentFilter.js**: Drops meeting finals of four characters or fewer whose letters are in a script none of the meeting's languages use (the set language, or the spoken languages under auto); `ipcHandlers.js` applies it to streaming and local finals. Unit-tested in `test/helpers/meetingFragmentFilter.test.js`
- **googleCalendarManager.js**: Google Calendar sync (REST, OAuth via `googleCalendarOAuth.js`)
  - 10s socket timeout on API requests
  - Incremental sync via `syncToken`; full re-sync on 410 prunes stale events (note-linked rows retained)
  - Sync tokens pin the `timeMin`/`timeMax` window of the full sync that created them (incremental syncs never roll it forward), so tokens are discarded after 1 day to keep the 33-day lookahead covering the availability tool's 31-day horizon
- **microsoftCalendarManager.js**: Microsoft Calendar sync via Graph API (OAuth via `microsoftCalendarOAuth.js`)
  - `calendarView/delta` incremental sync over a 38-day window; delta token discarded after 7 days (Graph delta links never roll their window forward)
  - Delta can return recurring-series occurrences as bare stubs (no subject/attendees/meeting link); they're backfilled from their series master, one `GET /me/calendars/{calendarId}/events/{id}` per series (calendar-scoped: `/me/events/{id}` 404s for shared calendars). A failed backfill shortens the delta token TTL to 10 min so an early full sync retries instead of leaving untitled blocks
  - Full re-sync (410 or expired token) prunes stale events like Google
- **appleCalendarManager.js**: Apple Calendar (EventKit) via the `macos-calendar-listener` Swift helper — macOS only, snapshot-push over stdout, no tokens ("connected" = `apple_calendars` has rows). The helper takes `--lookback-seconds` (an old binary ignores it and keeps a ~2-hour lookback; rebuild with `npm run compile:calendar-listener`)
- **calendarCacheWindow.js**: `CALENDAR_LOOKBACK_DAYS` (3) — every provider keeps this much past history (Google `timeMin`, Microsoft `startDateTime`, the Apple helper flag) so notes can link recent meetings offline. Widening it needs a `user_version` token reset in `database.js` (v5 did it for 3 days)
- **calendarReminderScheduler.js**: Provider-agnostic meeting reminder scheduling over the shared `calendar_events` table (provider-scoped reset keys, so one provider's disconnect doesn't re-fire another's reminders)
- **calendarSyncInterval.js**: Shared interval runner for the REST providers — exponential backoff (2min → 4min → 8min → cap 30min on consecutive failures, reset on success) and 30s focus-sync throttle
- **oauthLoopbackFlow.js**: Shared PKCE auth-code flow over an ephemeral 127.0.0.1 server, used by both calendar OAuth helpers
- Events from all providers land in the shared `calendar_events` table with a `provider` column; queries suppress the Apple copy of a meeting when a REST row occupies the same time slot + title (Calendar.app mirrors the same accounts); all-day rows pair by local start and end days + title, since REST stores plain dates and the Apple helper local instants
- A Google or Microsoft calendar login belongs to the OpenWhispr account that connected it, as connector logins do: `google_calendar_tokens` / `microsoft_calendar_tokens` carry `account_id` (NULL when connected signed out), stamped by the OAuth helpers with the account signed in when the connect started (a connect that finishes under another account is dropped, `account_changed`); a refresh (`updateGoogleTokens` / `updateMicrosoftTokens`) keeps the owner and never re-inserts a disconnected login. `database.js` reads logins through `_calendarLoginScope` (the signed-in account's only; signed out, only logins connected signed out; unlike history, a sole account's logins don't stay in view after it signs out), calendars through `_calendarScope` (by `account_email`), stored events through `_calendarEventScope`, and contacts through `_contactSourcesInScope` (`manual`, `apple`, and `google:`/`microsoft:<address>` of logins in scope), so another account neither syncs with a login, reads what it synced, nor disconnects or reselects it by address. Apple Calendar (EventKit) and hand-added contacts have no login to own and stay device-wide. Logins stored before this carry `legacy_unattributed = 1` and show to nobody until the `user_version` 7 step (`_attributeLegacyCalendarLogins`, after the v6 split) gives them to the device's only recorded account, leaves them with the signed-out user when no account was ever recorded, or keeps them hidden until reconnected when several were. A login connected signed out joins the account that signs in only on a device nobody else used (`claimSignedOutCalendarLogins`). On a sign-out, an account switch, a claim or an account deletion, `IPCHandlers._calendarAccountsChanged()` calls each REST manager's `accountChanged()`, which stops the previous sync mid-request, reloads the logins in scope (restarting the sync only if the manager was started) and broadcasts `gcal-`/`mcal-connection-changed`, which `settingsStore` applies in every window. Reconnecting the same provider identity moves the login to the new account. Microsoft rejects a conflicting tenant or object ID and rebuilds an unverifiable legacy cache on reconnect, keeping only the meetings the reconnecting account's notes link to (`_resetUnverifiedMicrosoftLogin`); their calendars stay as `kept_for_notes` (not primary, never synced, listed or read by `find_contact`) until the provider lists them again. Account deletion removes the account's logins and what they synced locally (the provider grant stays); device erasure also requests Google revocation (by refresh token) before removing the deleted account's logins. Reset and Gmail's shared-grant check can read every account's logins (`getAllGoogleTokens`)
- REST calendar caches and sync cursors are keyed by login and calendar ID. Event copies also include the provider and event ID. `calendarCacheSchema.js` migrates surviving rows and resets old cursors once. Legacy Google secondary calendars need a matching login in the event link to retain cached details, except on a device with one Google login, where a copy whose link names no login, or that login, falls back to it, even one whose calendar row is gone or names none; with several logins a note link doesn't keep one, since the note may be another account's. Public event IDs and note links stay unchanged. Each visible invitation appears once and REST reminders are delivered per OpenWhispr account. Changing scope retires pending reminders. Deferred reminders recheck the current event before display. Contact names belong to their sources. A legacy name with ambiguous sources is cleared until sync can supply it again. Reconnecting creates a fresh login row ID so delayed refreshes cannot overwrite the replacement. Renderer login lists live in memory and subscribe before reading initial status. A failed switch clears the affected provider’s list. A repeated scope request retries failed reloads and guest claims.
- The note header's date/attendees dropdown (`NoteParticipants.tsx` + `NoteEventPicker.tsx`) links a note to a stored event (`getLinkableCalendarEvents`, local only): linking merges the event's guests into `participants` in the same write, leaving out rooms and declined guests and leaving attendees already on the note as they are, and tags the ones it adds `addedByEvent: <event id>` (meeting detection tags the attendees it copies onto new notes the same way, via `eventAttendees.js`); the user's own `self` row (every calendar sync stores `self` as the user, Google's shared calendars included) is kept whatever they answered and never tagged, since they recorded the note whichever event it links. Removing or switching the event drops exactly the tagged ones, and speaker counts skip `resource` attendees; Join only opens the link; `web_link` (Google `htmlLink`, Outlook `webLink`, none for Apple) backs "Open in calendar". An unlink is stored as `calendar_event_id = ""`, never NULL (`updateNote` converts an explicit NULL on a linked note), because the cloud and `upsertNoteFromCloud` COALESCE a NULL as "unchanged"
- **menuManager.js**: Application menu management
- **toneAppCategories.js**: Tone & Style's app classifier (pure, `test/helpers/toneAppCategories.test.js`): an app identity, window title and page host map to `personal`, `work`, `email` or `other` (see Tone & Style)
- **tray.js**: System tray icon and menu
- **markdownMirror.js**, **noteFilesSync.js**, **notePlacement.js**: "Save notes as files". The layout follows the sidebar: `Workspaces/<Workspace>/Private/<Folder>/` and `Workspaces/<Workspace>/Teamspaces/<Space>/<Folder>/`; a private space with no `workspace_id` (on main today the only one; with workspace private notes, a pending default or the signed-out stand-in) sits in `Private notes/<Folder>/`, and a team space with no workspace in `Workspaces/Other spaces/Teamspaces/`. A note with no folder sits one level up, with no `folder:` in its frontmatter. A subfolder's directory sits inside its parent's (`<Folder>/<Subfolder>/`, frontmatter `folder: "Folder/Subfolder"`); one whose parent is missing, elsewhere or in a cycle is laid out at its space's top level, and a folder name shaped like a note file gets the hash suffix. `notePlacement.js` (pure) derives every path from the database's spaces, folders and `workspace_names`. Same-named siblings stay apart, ignoring case: the first keeps the name and the rest get a short id (spaces and folders in id order, workspaces by their earliest local space id after "Other spaces"), except folders with the very same name in one directory (two accounts' Private sections of a workspace share theirs), which share it; names differing only in case never do, or each write would rename the directory. Notes are written in place, so a file keeps its creation date and Finder tags; a save that fails partway puts the previous content back. Renaming edited files aside goes through `renameWithRetry.js` (shared with the skills library), which retries a rename Windows refuses for a moment. A name no file system takes as is (reserved, unsafe characters, trailing dot or space, over 120 bytes) keeps a readable form plus ` (<8-hex hash>)`. **Ownership:** `note_mirror_files` records every file and folder directory the mirror writes, per base path, with a hash of the content (`owner_id` is the note's id, or the folder's for a directory). The mirror replaces or removes only a recorded file that still matches its hash (line endings and a BOM aside); any other file in its way (an outside edit, a file from before a database reset, a file of the user's) is renamed `edited-<name>` in place and never touched again. Files it never recorded are never looked for, except the old layout's: one level inside each top-level directory, read once per reconcile, a note file only when its first frontmatter field names that note's `id`, its legacy `title`, `type` and `folder` fields remain, and it has no new-layout `space` or `workspace` field; a transcript only in a known legacy folder (or one identified by a legacy note) and when it opens as `transcriptFormatter` writes one. An old file goes only when it says what the row says (id, title, type, created, body, or the formatted transcript, whose speaker lines may carry today's names or the unnamed labels, since naming a speaker never rewrote the old file); otherwise it's kept as `edited-`, and with no row it stays. **Reconcile** (`noteFilesSync.js`; at launch, on an account switch, after a rebuild, and after `containersChanged()` or `notesMoved()`) checks every note in the active account's scope from `getMirrorNoteSummaries()` (no content), reads the full rows only of misplaced notes just before writing them, removes the recorded files of deleted notes and of notes gone from the database, moves recorded folder directories (a locked case-only rename keeps the existing spelling without blocking and retries on a later write after a short cooldown), and moves the old `<folder>/<id>-<slug>.md` layout. Before a write after an observed container change, an exclusively allocated folder can move with its attachments when its destination is absent and every recorded descendant belongs there in the active scope. Shared paths, occupied destinations, and uncertain ownership retain per-file handling. A separate in-memory placement snapshot makes this safe for renames observed during the session; it is reset when the mirror path changes. Old file ledger rows lose their content hashes but remain until metadata refresh, so an interrupted relocation resumes on restart without claiming files recreated at the old path. A handler that changes spaces or folders calls `containersChanged()`, which skips the reconcile when nothing placement reads changed (every sync pass upserts every space); one that moves notes by SQL without writing them calls `notesMoved()` (no caller on main; the workspace private notes work's bind, relocate and claim need it). Workspace names only reach main from `workspaceStore` (`note-files-set-workspace-names`) and persist in SQLite; until one arrives the directory is `Workspace <id>` and frontmatter leaves the workspace out. Sync pulls queue notes in 1 s batches and write at most 50 per event-loop turn; account changes and shutdown still drain synchronously. Legacy files changed while mirroring was off, through a path that never wrote the old mirror, or after a speaker, locale or time-zone change can remain as `edited-` copies because no old hash distinguishes those changes from outside edits. Attachments and `edited-` copies inside a safely relocated folder move with it. Legacy upgrades, renames without a previous placement snapshot, shared or occupied paths, root-level attachments, and links to assets outside the moved folder still need manual link updates. New title, folder, workspace and space metadata is quoted as YAML strings; legacy matching retains the old title serializer. Copies merged at launch (`mergedNotes`) have their old files checked against their rows once the mirror starts
- **whisper.js**: Local whisper.cpp integration and model management
- **parakeet.js**: NVIDIA Parakeet model management via sherpa-onnx
- **parakeetServer.js**: sherpa-onnx CLI wrapper for transcription
- **llamaServer.js**: The one shared llama-server, holding one model. A start that needs a restart (another model, a bigger context, a different drafter) never cuts off work: it waits while `/slots` reports a slot processing (a read that times out counts as busy, since the server answers between batches; a failed read doesn't), while main has an inference in flight, or for 1 s after a caller was told the server is ready, since the renderer connects to the port itself. The wait stays outside `startupPromise`, so the running model keeps serving. `busyWaitMs` is the deadline (default 60 s; dictation 2 s via `processWithReasoningModel`; pre-warm 0), also covering a wait on another model's load, and running out throws `LOCAL_MODEL_BUSY` with the server untouched, so cleanup falls back to the raw transcript. A caller that gives up ends its wait without swapping its model in (`signal`, `LOCAL_MODEL_CANCELLED`): a note action's cancel reaches it through `localReasoningBridge.cancel`, and Esc in chat through `llama-server-cancel-start`. A policy revoke ends a waiting start the same way and stops only a server that is, or is becoming, the revoked model, never the one answering. A `/slots` read that a handoff or a main-side request overtook counts as busy. Explicit `stop()` calls don't wait. Local chat turns ask main for the server before every request (`localServerFetch.ts`), since a model swapped in during a tool step usually reuses the port
- **windowConfig.js**: Centralized window configuration
- **plasmaWorkAreas.js**: Per-monitor work areas on KDE Plasma. On X11 and XWayland, Chromium clips only the primary display with the single root `_NET_WORKAREA`, which KWin builds from every monitor's panels at once (#1110). This asks plasmashell over D-Bus (`evaluateScript`) for each screen's always-visible panels and rebuilds each display's `workArea` for the dictation pill, the agent window and dragging. On X11, Qt reports a screen's origin in device pixels and only its size scaled, so those origins are divided by the display scale before matching. It refreshes on display events and each time a dictation shows the pill, retrying after 1, 5 and 15 s when plasmashell isn't ready; a display event starts those retries over. An auto-placed pill re-anchors when the result changes; a dragged one stays put. With a single display, or outside Linux + KDE, Chromium's work area is used as is
- **windowManager.js**: Window creation and lifecycle management
- **cliBridge.js**: Loopback HTTP server on ports 8200–8219, bearer-token auth (token at `~/.openwhispr/cli-bridge.json`), 127.0.0.1-only. Used by the unified CLI to talk to a running desktop app. `POST /v1/transcribe` takes a file **path** (never audio) and runs the user's downloaded local model through `IPCHandlers.transcribeLocalFile`, approving the path with `approveAudioPath` first; `GET /v1/transcribe/models` lists local models with download state and the app's default (`localTranscriptionModels.js`, read from the `.env` pre-warm values). Both go through `localModelPolicyGate.js`: the list leaves out what the workspace refuses, and a refused transcription is 403 `forbidden` with the refusal's message, never a switch to another model. `PATCH /v1/notes/:id` applies a note's content fields and `folder_id` and drops its sync-owned fields (space, identity, sync state), as the cloud v1 PATCH drops keys it doesn't take, so a whole row sent back from `GET` saves; only a `space_id` other than the note's own is refused (400), since a move goes through `folder_id` (D44).
- **postMigrationDetector.js**: Detects users returning from the pre-Gizmo bundle ID via a `.bundle-migrated` sentinel in userData; consumed by `ipcHandlers.js` to drive the `PostMigrationOnboarding` modal
- **permissionGuideManager.js**: macOS onboarding permission overlay — a frameless always-on-top window anchored to the bottom of the System Settings window (placement in `permissionGuidePlacement.js`, pure), polled one read at a time via `settingsWindowState.js` (exec of `macos-window-bounds`). Steps aside for authorization prompts, other apps and a dialog on another Space; closes when the dialog closes; never subscribes to the control panel's `hide` (occlusion fires it), so `hideControlPanelToTray()` closes it explicitly. Renderer side: `permissionGuideController.ts` (pure state machine, unit-tested) + `usePermissionGuide.ts`
- **computerProfile.js**: Reads the computer for onboarding's local setup in the main process, cached (`get-computer-profile`): model name (never the hostname or serial), chip or processor, installed memory, graphics, Parakeet support and every preferred system language as tags. Each read fails soft with a default, the GPU read is capped at 3 s, and nothing is logged or sent. Renderer side: `src/hooks/useComputerProfile.ts`
- **localSetupSpace.js**: Free disk space for local setup (`get-local-setup-space`) plus the unpack factors the downloads reserve (shared with `whisper.js`, `parakeet.js` and `gpuBinaryManager.js`). A folder that doesn't exist yet reads from its nearest parent; a failed read counts as room to spare, as the downloads' own check does. Renderer side: `useLocalSetupSpace.ts`
- **templatePrompts.js**: Pure compiler from a note template or action to the system prompt the model receives (see Note Templates and Actions). Shared by `actionProcessingStore.ts`, the note chat, and the live canary's note probe

### React Components (src/components/)

- **App.jsx**: Main dictation interface with recording states
- **ControlPanel.tsx**: Settings, history, model management UI
- **OnboardingFlow.tsx**: First-time setup wizard over a versioned, route-based step machine (`src/components/onboarding/flow.ts`; session persisted in `onboardingSessionV2`). Routes vary by auth path (account vs guest), policy (agent allowed), and setup mode (cloud / BYOK / local / enterprise); step components live in `src/components/onboarding/`
- **onboarding/LocalSetupStep.tsx**: The "We recommend these settings" screen, the one step of the Local route. `src/config/localSetup.ts` (pure) picks from `src/models/localSetupTable.json` (data only, keyed by machine type; Macs by chip): dictation by language and allow-list, cleanup and the assistant by machine, hiding rows the policy doesn't approve. A row too slow for the computer reads as "Not enough memory" with no figures and shows no switch; one short of memory shows the figures. `useLocalSetupDownloads.ts` and `localSetupDownloadState.ts` run the downloads one at a time, and on an NVIDIA PC the Vulkan pack (`graphicsPack`) rides with the first text row but still downloads if that row fails. Nothing is written before Proceed, which opens once dictation is on disk: `localSetupSettings.ts` writes every switched-off, unavailable or hidden scope as mode `local` with no model, never `openwhispr`, and rows still downloading stay off until their model lands. `BackgroundModelDownloadTray.tsx` carries on after Proceed and across a quit: it resumes a pending row (`pendingLocalModels.ts`) unless Settings has since answered its scopes or policy denies it, stops retrying by itself after 3 failures (the row keeps a Retry), and fetches a pack still on its way. Under `AppRouter`, a policy refetch for the same account keeps a download-owning step mounted (`keepsOnboardingStepThroughPolicyRefetch`)
- **PostMigrationOnboarding.tsx**: One-time modal for users returning from the pre-Gizmo bundle ID; reuses `PermissionsSection` to walk through re-granting Microphone, Accessibility, and System Audio. Triggered by `postMigrationDetector.js` (see Helper Modules)
- **SettingsPage.tsx**: Comprehensive settings interface
- **WhisperModelPicker.tsx**: Model selection and download UI
- **settings/billing/ (one plan per workspace)**: A workspace has one plan that everyone in it has (`billing_model: "members"`, billed per member). Limits follow the person: the API applies the best plan they have anywhere (their own Stripe or store plan, or any workspace that covers them) in every workspace. Main sends `x-openwhispr-workspace-id` (its `databaseManager.activeWorkspaceId`, none when it has no active workspace) with every request that carries the policy headers (`withPolicyRequestHeaders`' third argument, through the `withPolicyHeaders` closure in `ipcHandlers.js` and `createCloudApiRequestHandler`'s `getWorkspaceId`) and on `cloud-usage` (`withWorkspaceHeader`; usage stays outside the policy headers). The API uses it only for `/api/usage`'s `workspaceScope`, never to narrow a limit. `/api/usage` answers with `workspaceScope` (`{ workspaceId, plan, source }`, null without the header or from an older API; `normalizeUsage` keeps only a well-formed one), and the scope bridge dispatches `usage-changed` each time main takes another active workspace. Once the workspace list carries `billing_model`, Plans & Billing is one view of Settings' workspace (`settingsWorkspace`, `workspacePlanView` in `plansBillingView.ts`; a skeleton until the list loads), listed under Workspace when signed in (`buildSettingsNav`; signed out it stays under Account), with no picker. `WorkspaceBillingView` shows a Free or per-member workspace (`usesWorkspacePlanCard`) in the lazy `WorkspacePlanCard`, and a paid seats workspace (existing Business and Enterprise) in today's `WorkspaceBillingCard`, unchanged. `WorkspacePlanCard` renders the pure `workspacePlanCard` (`src/lib/workspacePlanCard.ts`): the plan and its tag; on a paid plan "Everyone in {workspace} has {plan}"; on a Free workspace where the person is covered from elsewhere, "You have {plan} on your own plan" (with Manage billing or Manage in App Store/Google Play) or "You have {plan} through {workspace}" (`yourPlan`, from `usage.entitledWorkspaceIds` and the workspace list); for owners and admins (`upgrade_workspace`) the bill, from the summary's `quantity` × `unit_amount` (the API serves a per-member workspace's summary to its admins too; until it answers, the member count) and the renewal date; for members "{owner} manages {workspace}'s billing"; and the actions: Upgrade (owners and admins of a Free workspace, opening the upgrade dialog), Ask {owner} (a mailto to `billing_manager_email`, `useAskOwner`), Change plan (owners and admins, `ChangePlanDialog`: `preview-change-plan`, then `change-plan`, the proration on the next bill) and Manage billing (owner only; the portal through `useWorkspaceBillingRedirect`, which also opens the dialog's checkout). At the weekly limit the banner holds the one Upgrade or Ask; a failed payment keeps the plan (Update payment for the owner); a plan set to end names its date; a per-member plan Stripe still holds unpaid shows Free with the owner's Manage billing in place of Upgrade, since the API refuses a new checkout while the subscription exists. The user's own workspace with a personal plan from before (`workspaceScope.source` `personal` or `store`, or without the scope today's `isPersonallySubscribed`/`storeBilling`) shows that plan, "Billed to you", and Manage billing or Manage in App Store/Google Play as before, except a trial with no card (`isCardlessTrial`), which shows its days left with Upgrade and the plans, since the portal has nothing for it (elsewhere it is named without Manage billing); it waits for usage read in this workspace, since usage answered for the workspace just left never shows as this one's. Usage meters are the scoped usage's (`CloudUsageBlock`, `cloudUsageRows`, shared with the Personal view). A Free workspace's owners and admins get Pro and Business per member with what they cost for everyone (`PlansGrid`'s `members`, `PLAN_PRICE_CENTS` in `billingFormat.ts`), and Enterprise at its list price with Contact sales (`CONTACT_SALES_URL`). The upgrade dialog (`UpgradePrompt`) upgrades Settings' workspace when it is Free or per member: Pro preselected, yearly by default, a receipt "{plan}, N members, 12 months at $X" and Due today N × price, Business bought directly (`billingCheckout(..., { tier, billing: "members" })`); without `upgrade_workspace` the primary button is Ask {owner}; opened from Plans & Billing (`reason: "plansBilling"`) it has no meter. The invite dialog prices every invitation to a paid per-member workspace (`billsPerMember`) from `preview-seats` for owners and admins, and shows no seat line or seat warning. Tests: `test/lib/workspacePlanCard.test.js`, `test/components/workspacePlanCard.test.js`, `changePlanDialog.test.js`, `upgradePrompt.test.js`, `workspaceBillingView.test.js`, `inviteTeammateDialog.test.js`, `test/lib/plansBillingView.test.js`, `settingsNav.test.js`, `usageStore.test.js`, `test/helpers/policyRequestHeaders.test.js`, `cloudApiRequest.test.js`, `ipcPolicyHeaderCoverage.test.js`, `test/stores/workspaceStore.test.js`
- **settings/billing/**: With an API that predates `billing_model`, Settings → Plans & Billing shows one plan per view: Personal, or one workspace's. The request (`usePlansBillingRequest`) is Settings state and never the active workspace, so picking a workspace here doesn't move the header switcher or People; it resets to Personal when the page is entered again and on an account change (`subscribeAuthBoundary`). Targets are `plansBilling` (Personal) and `plansBilling:workspace:<uuid>` (`plansBillingTarget`/`isPlansBillingTarget` in `settingsTargets.js`, `parsePlansBillingTarget` in `settingsNav.ts`); a workspace link waits for the workspace list and settles to Personal if the list loads without it (`resolveBillingView`, `settleBillingRequest` in `plansBillingView.ts`). `PlansBillingPicker` is view-only: it switches the view and starts no purchase. Every checkout names its tier (the Business tile uses `businessTileAction` and `coveringWorkspaces` in `workspaceBilling.ts`). `BillingSummaryService` reads Personal billing details from `GET /api/billing/summary` and the viewed workspace's details from `GET /api/workspaces/:id/billing/summary`. `useBillingSummary` requests details for the visible eligible plan, and workspace requests require `manage_billing`. Requests carry the validated sign-in generation and are fenced to the current view and permission. An unavailable summary leaves the legacy plan display usable. Seat quotes and people counts (`useWorkspacePeopleCount`, `workspacePeople.ts`) use the captured workspace and sign-in (`billingRequestIdentity.ts`). The workspace list's `member_count` and `invitation_count` lead for people counts, with the member list and live pending invitations as legacy fallbacks. Paid seat usage comes from `seats` and `seats_used`. The Add seats dialog uses the latest positive-delta preview for the quoted quantity, seat breakdown and next-invoice amounts. It confirms that quoted total once, with proration added to the next invoice. The Teams paywall, the invite dialog's seat-limit Upgrade and the teamspace seat notice link into a workspace's view. The Personal view is `PersonalPlanView` over `usePersonalPlanBilling`, which combines the eligible summary with the pure `personalPlanState` (`src/lib`: tier, badge, price line, actions, coverage banners, usage and details from `useUsage` plus `coveringWorkspaces`), with `PlansGrid` below it. A member covered by a workspace gets no Subscribe or upgrade action; a Pro subscriber who is also covered cancels in the Stripe portal; a store subscriber is sent to the store, never the portal; while the workspace list loads, coverage banners use their unnamed variant. `personalGridHandlers.ts` holds the pure button logic (`personalProCardKind`, `runPersonalAction`, `personalBusyAction`, `billingIntervalChoice`); `SettingsPage` supplies the handlers, and `CONTACT_SALES_URL` lives in `src/lib/contactSales.ts`. A workspace's view is `WorkspaceBillingCard` over the pure `workspacePlanState` (`src/lib`: role, tier, badge, plan line, actions, banners, seats or members usage and details, from the workspace and its people count): a member or admin of a past-due or paused workspace is pointed at their personal plan, never shown a payment button, and a provisioned (non-Stripe) plan shows no Stripe button (Manage billing, Add seats, Update payment). The Enterprise purchase path (`EnterpriseCheckoutDialog`) lives only on a workspace's view: the Personal view's Enterprise tile switches to a workspace's view or contacts sales. A free workspace's owner gets the Business and Enterprise cards of `PlansGrid` under the card, Business leading only once there is a team to pay for (`freeWorkspaceCta`). Shared pieces: `BillingUi.tsx` (`BillingBadge`, whose `success` tone marks money saved) and `billingFormat.ts` (`translationParams`; `formatBillingDate` shows a string that isn't a date as it came; `planPriceLine`, the per-month or yearly-equivalent price line `PlansGrid` and the limit dialog share). The Personal view's usage block shows cloud dictation words and, from `/api/usage`'s `meeting` (absent from older APIs), cloud meeting hours this UTC month (`meetingHours` / `meetingUnlimited` rows; see `meetingUsageMeter.js`). The Plans grid lists the pricing page's plan ladder (sync, AI chat, the iPhone app and the assistant are free, so the paid plans list what they add): Pro unlimited cloud dictation, 20 hours of cloud meeting transcription a month, the connectors, the personal API, MCP and remote CLI, and email support; Business unlimited cloud meeting transcription, Salesforce, the workspace API, the shared dictionary and snippets, groups and policies, HIPAA with a BAA and priority support; Enterprise SSO and SCIM, audit logs and MDM, org-wide HIPAA, admin and model controls, hosted models, retention, analytics with dedicated support and free IT admin seats. Enterprise shows its list price ($24, or $20 billed yearly, per seat or member; `planPriceLine`), and the "Billed yearly" switch stays. The weekly Cloud limit dialog (`src/components/UpgradePrompt.tsx`, shown once per session by `ControlPanel` after a dictation crosses the limit) is the checkout: Pro preselected with Business beside it, billed yearly by default with the monthly price crossed out and "2 months free" in the `success` tone, and a receipt ending in the exact Due today (Pro's list prices in cents live beside it, matching the pricing strings). Pro opens checkout with that interval; Business continues in Plans & Billing (`onViewPlans`), since a workspace buys it (with one plan per workspace it upgrades the workspace instead, above). It offers upgrading only, and a past-due account gets Update payment method instead. The dictation pill offers it where the user is: the dictation that crosses the limit is followed by a notice pill, and one refused at the limit (`LIMIT_REACHED`) gets Upgrade in place of Retry. Every limit pill shares its title and Upgrade (`showCloudLimitPill`, never the API's English), and a refused batch upload says whether History kept the recording (`recordingKept`). A streaming start is refused at the token mint before any speech; once the window has seen the limit, a batch Cloud dictation asks `cloud-usage` first (1.2 s, failing open) and shows the pill instead of recording one the API would refuse. All open it through `open-settings-section`'s `upgradePrompt` target (`UPGRADE_PROMPT_TARGET`), which `SettingsHost` hands to `ControlPanel`'s `openUpgradePrompt`, so the request reaches a control panel that is hidden or not yet created (a login launch creates none). Tests: `test/components/upgradePrompt.test.js`, `test/helpers/useAudioRecordingLimitUpgrade.test.js`, `test/helpers/audioManagerLimitRefusal.test.js`, `test/lib/plansBillingView.test.js`, `test/components/usePlansBillingRequest.test.js`, `plansBillingPicker.test.js`, `workspaceBillingView.test.js`, `workspaceBillingSeatQuote.test.js`, `test/lib/personalPlanState.test.js`, `test/components/personalPlanView.test.js`, `personalGridHandlers.test.js`, `test/lib/workspacePlanState.test.js`, `test/components/workspaceBillingCardLayout.test.js`, `billingFormat.test.js`, `test/services/billingSummaryService.test.js`, `test/components/useBillingSummary.test.js`, `addSeatsDialog.test.js`, `test/lib/addSeatsState.test.js`, `workspacePeople.test.js`, `test/locales/translationCoverage.test.js`
- **settings/WorkspaceTeamspacesSection.tsx**: Settings → Workspace → Teamspaces, the workspace's teamspace directory (`SpacesService.listInWorkspace`, via `useWorkspaceSpaces`): every teamspace, including ones the user isn't in, with its admins (the workspace admins when none is named), Join for an open one and a row menu for Settings and Delete teamspace; Create teamspace needs `workspaceCan(…, "create_spaces")`. Teamspaces carry `is_default` and `is_open`, set when creating and in the settings dialog (`SpaceSettingsDialog`, whose Members tab is `SpaceMembersPanel`: direct, invited and inherited rows, Add members). A default teamspace takes every new workspace member through the API's `workspace_members` INSERT trigger (`add_member_to_default_spaces`, migration 103), so invitations, join requests and SSO all land there and the desktop never adds anyone itself; turning Default on adds nobody already in the workspace. People → Add to teamspace (`workspace/AddToTeamspaceMenu.tsx`) reads `SpacesService.coverage` when it opens (how many of the selected people already have access to each teamspace) to draw none, some or all, then adds with one `addMembers` call per chosen teamspace. Deleting a teamspace is still the soft delete (`DELETE /api/spaces/:id` sets `deleted_at`, and its notes' share links stop resolving): there is no trash or purge in this release. The delete itself waits out the 10 seconds of its Undo toast (`holdSpaceDelete`, `heldSpaceDeletes.ts`, and the toast's `onSettled`): until then the teamspace is only out of this device's view (`hideSpaceInView`, the directory hook), so Undo has nothing to repair, here or on another member's device, whose next sync pass would otherwise purge it (chats scrubbed, unsynced notes forked into Private). A failed delete brings it back with Try again, unsynced notes that do move to Private are counted in a toast, and a quit inside the window sends the held delete, best effort and bounded at 1.5 s, except a quit to install an update, which main doesn't hold for (only the page's `beforeunload` tries), so being offline, a slow server, a force-quit or an update install can still leave the teamspace in place. Past the window only the API can restore it. Every directory field is optional, so an older API reads as absent. Tests: `test/components/spaceSettingsDialog.test.js`, `spaceMembersPanel.test.js`, `addToTeamspaceMenu.test.js`
- **ui/**: Reusable UI components (buttons, cards, inputs, etc.)
- **ui/DropZone.tsx**: the keyboard-reachable drop zone of Upload audio
- **ui/RichTextEditor.tsx**: Tiptap note editor. Note bodies (`content`, `enhanced_content`) are stored as Markdown via tiptap-markdown (`html: false`). NoteBottomBar publishes its height in `--bottom-overlay-height`; the editor reads it for its bottom scroll margin and threshold and its bottom padding, so the caret stays clear of the bar
  - `RichTextEditorExtensions.ts` holds the extension list (`RichTextEditor` adds the mention extension in front of it); order matters: at equal priority, later extensions' keymaps and clipboard props run first. `KeepTabInNote` (priority 1) holds Tab and Shift-Tab at a caret once list, table and suggestion keymaps have had their turn. The editor shows a hint when it holds Tab. Escape lets the next Tab or Shift-Tab follow the browser focus order, including in lists and tables. Menus get first use of Escape, and selected text and task checkboxes keep their usual focus order
  - `RichTextEditorTable.ts` keeps every table to what a GFM pipe table can store: header first row, one single-line paragraph per cell, no merged cells, no alignment or column widths. Pasted cells are flattened while parsing, a normalizer fixes what commands and pastes leave behind, and the table serializer escapes `|` in cells. Tests: `test/components/richTextEditor.test.js` (happy-dom)
  - Floating menus: `RichTextEditorFormatMenu.tsx` shows one formatting toolbar (marks, text style, lists, quote, insert table) above selected text (Tiptap `BubbleMenu`), never on an empty line; `RichTextEditorTableMenu.tsx` is the table's `⋯` menu. They share `RichTextEditorMenus.ts`: a menu hides when focus leaves it, so dropdowns portal into the menu element itself, never into the editor's scroller (EditorContent moves the scroller's children when a note closes); `useHideOnFocusLeave` hides a menu when focus leaves from inside it or after a click on it, which Tiptap misses. The menus detach their element without unmounting it, so buttons use a native `title` rather than `<Tooltip>`, and a dropdown inside a menu is controlled and closed from the menu's `onHide` — otherwise it stays open over a scroll-locked page when the menu hides. Keep menu props stable, or each render dispatches an `updateOptions` transaction

### React Hooks (src/hooks/)

- **useAudioRecording.js**: MediaRecorder API wrapper with error handling
- **useLiveTranscriptPanel.js**: Live transcript panel lifecycle (entrance choreography, buffered text scheduler, measure-then-reveal resize pipeline, preview IPC wiring)
- **useMainWindowSizeOwner.js**: Single owner of the main window size: the Live Transcript panel, then the ladder (error > menu > toast > pill > base), and the dictation-error pill handoff
- **useWindowResizeCompensation.js**: Masks split native setBounds frames via CSS-variable counter-translation
- **useMainProcessNotifications.tsx**: Main-process notifications (hotkey fallback, GPU fallback, learned corrections) as toasts
- **useClipboard.ts**: Clipboard operations hook
- **useDialogs.ts**: Electron dialog integration
- **useHotkey.js**: Hotkey state management
- **useLocalStorage.ts**: Type-safe localStorage wrapper
- **usePermissions.ts**: System permission checks and settings access
  - `openMicPrivacySettings()`: Opens OS microphone privacy settings
  - `openSoundInputSettings()`: Opens OS sound input device settings
  - `openAccessibilitySettings()`: Opens OS accessibility settings (macOS only)
- **useSettings.ts**: Application settings management
- **useWhisper.ts**: Whisper binary availability check

### Services

- **ReasoningService.ts**: AI processing for dictation cleanup and note summaries and actions
  - Each streaming call takes the caller's `AbortSignal` and owns its controller and cloud request id, so streams run concurrently and starting or cancelling one never touches another. `cancelAllRequests()` (dictation cancel, in the dictation window's instance) aborts all of them. An aborted stream ends with `finishReason: "abort"`, which the chat engine saves as a stopped turn, never as an answer
  - Provider implementations live in a registry at `src/services/ai/inferenceProviders/index.ts` covering 8 providers (`anthropic`, `enterprise`, `gemini`, `groq`, `lan`, `local`, `openai`, `openwhispr`), each implementing the `InferenceProvider` interface from `types.ts`; workspace-managed Anthropic routes through `enterprise` and the main-process authenticated relay (`/api/workspaces/:id/enterprise-providers/anthropic/messages`) while personal BYOK Anthropic continues through `anthropic`
  - Per-scope LLM config: 2 scopes (`dictationCleanup`, `noteFormatting`) defined in `src/config/inferenceScopes.ts`
  - `selectResolvedLLMConfig(state, scope)` in `settingsStore.ts` resolves provider/model per scope with fallback chains

### whisper.cpp Integration

- **whisper.js**: Native binary wrapper for local transcription
  - Bundled binaries in `resources/bin/whisper-cpp-{platform}-{arch}`
  - Falls back to system installation (`brew install whisper-cpp`)
  - GGML model downloads from HuggingFace
  - Models stored in `~/.cache/openwhispr/whisper-models/`

### NVIDIA Parakeet Integration (via sherpa-onnx)

- **parakeet.js**: Model management for NVIDIA Parakeet ASR models
  - Uses sherpa-onnx runtime for cross-platform ONNX inference
  - Bundled binaries in `resources/bin/sherpa-onnx-{platform}-{arch}`
  - Windows: the bundled ONNX Runtime ships as `ow-onnxrt.dll`, not `onnxruntime.dll`. `scripts/download-sherpa-onnx.js` renames it and rewrites the import tables of every sherpa image (`scripts/lib/pe-imports.js`) because Windows 11 ships an older `onnxruntime.dll` in System32 and some loader configurations resolve the bare name to that copy (#2054). `afterPack.js` fails the Windows build if `onnxruntime.dll` is present or `ow-onnxrt.dll` is missing
  - Uses the upstream `-no-tts` archives and bundles only the three executables plus ONNX Runtime. The TTS builds statically link espeak-ng (GPL-3.0) into `sherpa-onnx-c-api`, and nothing in the app loads the sherpa C/C++ API libraries, so they are not shipped
  - INT8 quantized models for efficient CPU inference
  - Models stored in `~/.cache/openwhispr/parakeet-models/`
  - Server pre-warming on startup when `LOCAL_TRANSCRIPTION_PROVIDER=nvidia` is set
  - Provider preference persisted to `.env` via `saveAllKeysToEnvFile()` on server start/stop

- **Available Models**:
  - `parakeet-tdt-0.6b-v3`: Multilingual (25 languages), ~680MB
  - `parakeet-unified-en-0.6b`: English-only, ~631MB, state-of-the-art EN accuracy (5.91% avg WER on Open ASR Leaderboard)
  - `parakeet-tdt-110m-en`: English-only, ~136MB, lightweight TDT transducer with punctuation for low-end machines
  - `nemotron-speech-streaming-en-0.6b`: English-only, ~632MB, cache-aware streaming FastConformer (`"runtime": "online"` in the registry)
  - `nemotron-3.5-asr-streaming-0.6b`: Multilingual (15 transcription-ready languages, auto detection), ~650MB, cache-aware streaming FastConformer (`"runtime": "online"`)
  - `cohere-transcribe-03-2026`: Multilingual (14 languages, NO auto detection — one language per server start), ~1.7GB download / ~2.7GB on disk, Conformer encoder-decoder (`"modelType": "cohere-transcribe"`), most accurate local model (5.42% avg WER). Exposed as the `"cohere"` local provider in settings/UI but served by the same ParakeetManager/sherpa-onnx offline WS server; the dictation language is part of the server identity, so changing it restarts the server. Segments long audio at 30s (model max ~35s)

- **Runtimes**: Models are `offline` (default) or `online` per their registry `runtime` field. Offline models use the bundled `sherpa-onnx-ws-{platform}-{arch}` (offline websocket server); online models use `sherpa-onnx-online-ws-{platform}-{arch}` (online websocket server). Both are downloaded by `scripts/download-sherpa-onnx.js`. Partial/final JSON results are merged by `parakeetWsResult.js`.

- **Streaming Commit (online models)**: For online-runtime models, dictation streams worklet PCM to a persistent websocket stream during capture (regardless of the preview toggle) and commits the flushed text at stop as the final transcript — no second decode of the recording. The stop flush is truncation-aware (`finish()` extends its deadline while results keep arriving and flags `truncated`); anything but a clean flush falls back to the record-then-transcribe path (`transcribe-local-parakeet`), which for online models decodes the whole recording over a single stream (no 15s segmentation; segments only bound memory for very long files).

- **Live Transcription Preview**: When the preview toggle is on and an online-runtime model is selected, the preview shares the streaming-commit websocket: partial results update the preview window live (replacing text via `showTranscriptionPreview`). Offline models keep the 1.5s buffered-chunk path (appending via `appendTranscriptionPreview`). If the stream can't start or dies mid-dictation, the preview falls back to the chunked path and the final transcript falls back to the full decode. Tests: `test/helpers/parakeetOnlineStream.test.js` (mock websocket server).

- **Download URLs**: Models from sherpa-onnx ASR models release on GitHub

### Build Scripts (scripts/)

- **download-whisper-cpp.js**: Downloads whisper.cpp binaries from GitHub releases
- **download-llama-server.js**: Downloads llama.cpp server for local LLM inference into `resources/bin/llama/` (`LLAMA_SERVER_BIN_SUBDIR`, `src/helpers/llamaCppRelease.js`), never `resources/bin` itself: whisper-server's `ggml_backend_load_all()` loads every ggml library beside it, and llama.cpp's (another ggml version) aborted it at startup on Windows in 1.12.1. On Windows it copies whisper's MSVC runtime DLLs into that folder, since llama.cpp's DLLs link them and its archive doesn't ship them. It deletes llama.cpp files an older layout left in `resources/bin`, and `afterPack.js` fails a build with a ggml library there
- **download-windows-key-listener.js**: Downloads prebuilt Windows key listener binary
- **download-windows-mic-listener.js**: Downloads prebuilt Windows mic listener binary
- **download-sherpa-onnx.js**: Downloads sherpa-onnx binaries for Parakeet support
- **download-brand-fonts.js**: Fetches the licensed Yowza font files from the private `OpenWhispr/brand-assets` release into the git-ignored `src/assets/fonts/yowza/`. Runs in `predev:main` and every `prebuild*` chain; skips (Noto Sans fallback) without repo access, fails only when `BRAND_FONTS_REQUIRED=1` (release CI)
- **sync-nucleo-icons.js**: Regenerates `src/components/icons/` from `nucleo-map.json` using the local Nucleo install (`~/.nucleo/skills`); only the icons the app uses are vendored
- **generate-theme-tokens.js**: Writes `src/styles/theme-tokens.css` from `design/tokens/colors.json`, the copy of the Figma `Colors` collection (see Colors under Image and Icon Assets). `test/scripts/themeTokens.test.js` fails when the CSS and the JSON disagree
- **rename-color-tokens.js**: One-time codemod from the color names used before the Figma names. Not idempotent (`text-primary`, `text-secondary` and `text-accent` exist under both schemes), so a branch cut before the rename runs it on its own files before merging main
- **build-globe-listener.js**: Compiles macOS Globe key listener from Swift source
- **build-macos-mic-listener.js**: Compiles macOS mic listener from Swift source
- **build-macos-window-bounds.js**: Compiles the System Settings window reporter from Swift source
- **build-windows-key-listener.js**: Compiles the Windows key listener (MSVC, MinGW or clang) whenever `compile:native` runs on a Windows host, downloading the prebuilt binary when no compiler works; skips a binary newer than its source
- **verify-linux-sqlite.js**: Run by `afterPack.js` on Linux x64: fails the package when the SQLite addon needs a newer glibc or libstdc++ than RHEL 9's (GLIBC_2.34, GLIBCXX_3.4.29) or contains AVX/AVX2/BMI instructions, then runs a SQLite + FTS5 probe under `qemu-x86_64` on pre-AVX2 CPU models. CI must set `OPENWHISPR_VERIFY_SQLITE_BASELINE` (`1` checks, `0` skips) or the build fails; elsewhere the check is skipped unless it is `1`
- **run-electron.js**: Development script to launch Electron with proper environment
- **lib/download-utils.js**: Shared utilities for downloading and extracting files
  - `fetchLatestRelease(repo, options)`: Fetches latest release from GitHub API
  - `downloadFile(url, dest)`: Downloads file with progress and retry logic
  - `extractZip(zipPath, destDir)`: Cross-platform zip extraction
  - `parseArgs()`: Parses CLI arguments for platform/arch targeting
  - Supports `GITHUB_TOKEN` for authenticated requests (higher rate limits)

## Key Implementation Details

### 1. FFmpeg Integration

FFmpeg is bundled with the app and doesn't require system installation:

```javascript
// FFmpeg is unpacked from ASAR to app.asar.unpacked/node_modules/ffmpeg-static/
```

### 2. Audio Recording Flow

1. User presses hotkey → MediaRecorder starts
2. Audio chunks collected in array
3. User presses hotkey again → Recording stops
4. Blob created from chunks → Converted to ArrayBuffer
5. Sent via IPC
6. Main process writes to temporary file
7. whisper.cpp processes file → Result sent back
8. Temporary file deleted

For offline local engines (whisper.cpp, Parakeet/Orukeet, Cohere) the renderer also keeps a 16 kHz mono PCM copy of the same stream from the moment the mic opens (`pcmTap.js`, pre-roll included, capped at 4 minutes) and sends that WAV instead of the WebM, so no FFmpeg decode runs after stop; the WebM still goes to history and remains the fallback for cloud providers and long recordings.

The capture is stereo (`TRANSCRIPTION_AUDIO_CONSTRAINTS` asks for `channelCount: 2`, #472) and the `pcm-streaming-processor` worklet reads only its first channel, so every node running it (this tap, the local preview and online-model streaming commit, and managed streaming dictation) is created with `{ channelCount: 1, channelCountMode: "explicit" }`: Web Audio mixes both channels down, as FFmpeg's `-ac 1` does on the batch path, and a mic that carries the voice on its right channel isn't streamed as silence.

### 3. Local Whisper Models (GGML format)

Models stored in `~/.cache/openwhispr/whisper-models/`:

- tiny: ~75MB (fastest, lowest quality)
- base: ~142MB (recommended balance)
- small: ~466MB (better quality)
- medium: ~1.5GB (high quality)
- large: ~3GB (best quality)
- turbo: ~1.6GB (fast with good quality)
- large-q5 / turbo-q5: ~1.1GB / ~574MB (the same models quantized to q5_0)

### 4. Database Schema

```sql
CREATE TABLE transcriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
  original_text TEXT NOT NULL,
  processed_text TEXT,
  is_processed BOOLEAN DEFAULT 0,
  processing_method TEXT DEFAULT 'none',
  agent_name TEXT,
  error TEXT
);
```

Transcriptions, `agent_conversations`, `custom_dictionary` and `snippets` also carry `account_id` and `legacy_unattributed` (see `database.js` under Helper Modules).

### 5. Settings Storage

Settings stored in localStorage with these keys:

- `whisperModel`: Selected Whisper model
- `useLocalWhisper`: Boolean for local vs cloud
- `language`: Selected language code
- `agentName`: User's custom agent name
- `reasoningModel`: Selected AI model for processing
- `reasoningProvider`: AI provider (openai/anthropic/gemini/local)
- `hotkey`: Custom hotkey configuration
- `hasCompletedOnboarding`: Onboarding completion flag
- `customDictionary`: JSON array of words/phrases for improved transcription accuracy
- `keepLocalModelLoaded`: Keeps the shared llama-server loaded instead of unloading it after 5 idle minutes (#1207; default off). Synced to main with `sync-startup-preferences`, outside its policy gate; `LlamaServerManager.setKeepResident` acts only on a change, since every window resyncs on load
- `toneStyleEnabled`, `toneStyles`: whether Tone & Style is on (the setup dialog's Finish, or Settings' Tones & voices switch) and the tone picked per kind of app (JSON, normalized by `normalizeToneStyles`)
- `meetingDetectionIgnoredApps`: Apps the user marked "not a meeting" from an audio prompt (`[{ id, name }]`, ids from `meetingCaptureApps.js`), synced to main with `sync-notification-preferences` and listed under Settings → General → Notifications → Ignored apps. Malformed entries are dropped when read (`parseIgnoredApps`)
- `meetingMicChannel`: The microphone input Note Recording streams (`0` Input 1, the default; `1` Input 2); `meetingMicChannelHintDismissed`: the user turned down the recording's offer to switch to Input 2, so it isn't offered again

Secret env vars (the BYOK API keys listed in `src/config/secretKeys.js` plus the Corti, custom endpoint, self-hosted header and enterprise cloud creds — see `SECRET_KEYS` in `environment.js`) are encrypted at rest via Electron `safeStorage` and stored as per-key files under `userData/secure-keys/`. They are loaded into `process.env` at startup by `EnvironmentManager.init()`. Renderer reads them via IPC (`get-*-key`) and writes via debounced IPC (`save-*-key`). On Linux without a keyring, secrets fall back to plaintext.

Non-secret env vars persisted to `.env` (via `saveAllKeysToEnvFile()`):

- `LOCAL_TRANSCRIPTION_PROVIDER`: Transcription engine (`nvidia` for Parakeet)
- `PARAKEET_MODEL`: Selected Parakeet model name (e.g., `parakeet-tdt-0.6b-v3`)
- `OPENWHISPR_LOG_LEVEL`: Log level written by the Settings debug toggle (`set-debug-logging`): `debug` when on, `info` when off

### 6. Language Support

76 languages supported, defined in `src/config/languageRegistry.json` and read through
`src/utils/languageSupport.ts`:

- Each entry has a language code (ISO 639-1, ISO 639-3 where no two-letter code exists, or a
  regional tag such as `zh-CN`), label, flag, and per-engine support flags
  (`whisper`, `parakeet`, `assemblyai`) — 68 Whisper, 26 Parakeet, 7 AssemblyAI. Eight Indian
  languages (`brx`, `doi`, `kok`, `ks`, `mai`, `mni`, `or`, `sat`) carry `sttProviders: ["sarvam"]`:
  only Sarvam transcribes them, so every other cloud provider, OpenWhispr Cloud included, leaves the
  hint out and detects the language (`getProviderLanguageHint` in batch routes, the proxied dictation
  payload, streaming dictation and Note Recording options; `getCloudTranscriptionLanguageHint` for
  Cloud). Local engines keep their own fallback: Whisper detects, Cohere falls back to English
- "auto" is a 77th entry for automatic detection
- Passed to whisper.cpp via -l parameter

### 7. Agent Naming System

- User names their agent during onboarding (step 6/8)
- Name stored in localStorage and database
- There is no wake word: "Hey [AgentName] …" is dictated as ordinary text, and cleanup keeps the name as a dictated word
- Supports multiple AI providers (all models defined in `src/models/modelRegistryData.json`):
  - **OpenAI** (Responses API):
    - GPT-6 Astra (`gpt-6-astra`) - Most capable OpenAI model for coding, computer use, and research, 1M context
    - GPT-6.1 Sol (`gpt-6.1-sol`) - Near-Astra capability at lower cost, 1M context
    - GPT-6 Luna (`gpt-6-luna`) - Fastest, lowest-cost GPT-6, 1M context
    - GPT-5.6 Series (`gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna`) - Flagship, balanced, and fastest tiers
    - GPT-5.5 (`gpt-5.5`) - Frontier model for complex reasoning, 1M context
    - GPT-5.2 (`gpt-5.2`) - Strong reasoning model
    - GPT-5 Mini (`gpt-5-mini`), GPT-5 Nano (`gpt-5-nano`), GPT-4.1 and GPT-4.1 Mini (`gpt-4.1`, `gpt-4.1-mini`) - legacy. GPT-4.1 Nano was shut down on 2026-10-23; `retiredCloudModels.ts` moves it to GPT-6 Luna
    - GPT-5 and newer reject `temperature`, so their registry entries carry `supportsTemperature: false`
  - **Anthropic** (Via IPC bridge to avoid CORS):
    - Claude Fable 5.1 (`claude-fable-5-1`) - Most capable Claude model, Mythos-class, 1M context
    - Claude Fable 5 (`claude-fable-5`) - Previous Mythos-class flagship, 1M context
    - Claude Opus 5.5 (`claude-opus-5-5`) - Latest Opus model for complex reasoning, 1M context
    - Claude Sonnet 5.5 (`claude-sonnet-5-5`) - Latest Sonnet: fast and capable for everyday work, 1M context
    - Claude Haiku 5.5 (`claude-haiku-5-5`) - Fastest, lowest-cost Claude model, 1M context
    - Claude Sonnet 5 (`claude-sonnet-5`) - Fast, capable agentic model at lower cost
    - Claude Sonnet 4.6 (`claude-sonnet-4-6`) - Balanced performance
    - Claude Haiku 4.5 (`claude-haiku-4-5`) - Fast with near-frontier intelligence
    - Claude Opus 5 (`claude-opus-5`) - Previous Opus flagship, 1M context
    - Claude Opus 4.8 (`claude-opus-4-8`) - Powerful Opus model tuned for honesty and reliability, 1M context
    - Claude Opus 4.7 (`claude-opus-4-7`) - Powerful Opus model, 1M context
    - Claude Opus 4.6 (`claude-opus-4-6`) - Previous Opus generation, 1M context
    - Claude Sonnet 4.5 (`claude-sonnet-4-5`) - Previous Sonnet generation (legacy)
    - Claude Opus 4.5 (`claude-opus-4-5`) - Earlier Opus model
    - Models from Opus 4.7 onward (including the 5.5 generation) reject `temperature` (`supportsTemperature: false`). The Anthropic IPC bridge sends `thinking` only to turn it off when `disableThinking` is true, taking the value from the model's catalog entry (`thinkingOff`, read in main; models without it, which can't turn thinking off or don't think unasked, get no field), and then strips from the reply a leading `<thinking>` block the model leaks (a reply that is only that block fails as empty). Settings shows the thinking toggle for a model with `thinkingOff` (`offersThinkingToggle`). Anthropic entries never carry `supportsThinking`, which a 1.12.0 reader would keep without a bridge to honor it. The AI SDK chat path doesn't send `thinking`, so Chat shows no toggle for Anthropic, and in Voice Assistant it reaches selection edits only, not conversations
  - **Google Gemini** (Direct API integration):
    - Gemini 3.6 Flash (`gemini-3.6-flash`) - Fast, high-capability Gemini model
    - Gemini 3.8 Flash (`gemini-3.8-flash`) - Most capable Flash model
    - Gemini 4 Argon (`gemini-4-argon`) - Google's frontier reasoning model
    - Gemini 3.5 Flash (`gemini-3.5-flash`) - legacy; Google now routes it to 3.6 Flash
    - Gemini 3.5 Flash Lite (`gemini-3.5-flash-lite`) - Fastest, most cost-effective 3.5 model
    - Gemini 3.1 Pro (`gemini-3.1-pro-preview`) - Next-gen flagship model for complex reasoning
    - 3.8 Flash, 4 Argon and 3.1 Pro reject the `minimal` thinking level, so suppressed thinking sends `low` (`gemini-no-minimal` in `modelFamilyConstraints.ts`, plus the native provider's per-model table)
    - Gemini 3.1 Flash Lite (`gemini-3.1-flash-lite`) - Frontier-class performance at low cost. It thinks, and requests that aren't streamed pin it to `minimal` unless a reasoning effort is picked; it has no `supportsThinking` flag, so Settings shows the effort picker rather than the thinking toggle
    - Gemini 3 Flash (`gemini-3-flash-preview`) - Ultra-fast, high-capability next-gen model
    - Gemini 2.5 Flash Lite (`gemini-2.5-flash-lite`) - Lowest latency and cost (retired for new API keys; kept for existing ones)
    - Gemma 4 (`gemma-4-31b-it`, `gemma-4-26b-a4b-it`) - Google's open Gemma 4 models served through the Gemini API
  - **Local**: GGUF models via llama.cpp (Qwen, Llama, Mistral, GPT-OSS)

### 8. Model Registry Architecture

The desktop model catalog lives in **`model-registry/`** at the repository root (until November 2026 it was the separate `OpenWhispr/model-registry` repository; its history came across with it). Add, retire or correct models there (its README and CONTRIBUTING explain the rules); a merge that changes the folder is signed and published by `model-registry-publish.yml`, in the protected `registry-publish` environment, to this repository's `model-registry-published` branch, which installed apps poll between releases. Publishing is separate from app releases in both directions: its source is the last commit that changed the folder, so app merges never publish. Each run also mirrors the published commit to `OpenWhispr/model-registry`'s `published` branch, which apps released before the move still read; never remove that step while those versions are in use. `src/models/modelRegistryData.json` and the reader files beside it are generated copies, not files to edit: `npm run model-registry:verify` (part of `quality-check`) fails if they differ from the folder. A model that also needs app code goes in one PR: the data with `minAppVersion`, the code, and the regenerated copy:

```bash
npm run model-registry:sync
```

Outside a release the bundled copy has `manifestVersion` 0 and no signed bundle, so any signed publication replaces it at runtime (a dev build therefore shows the live publication's fields for models that exist in both). `release.yml` runs `npm run model-registry:pin-release`, which bundles the signed publication of that commit's catalog and fails when the catalog is not published yet or the reader is missing from `model-registry/compat/clients`. The registry's own tests run inside `npm test`; `model-registry.yml` adds the online checks and a publishing dry run (`REGISTRY_DRY_RUN=1`, a throwaway key, nothing pushed) on every PR that touches the folder. The mobile app keeps its own hand-updated copies (see below).

**Lifecycle:** `legacy: true` keeps a model working but hidden unless selected or (local) downloaded; `retired: true` with an optional `replacement` means it no longer works. Retired entries are stripped from `registryData` (what every picker and route reads) and kept in its retired index; `reconcileRetiredCloudModelSelections()` moves saved selections to the replacement (or the provider default) on startup and on every catalog update, with the retired-model toast, and `resolveRetiredCloudModel()` maps them at request time. Retired local models move the same way: Whisper and sherpa-onnx selections to the replacement or the engine's recommended model (`reconcileRetiredLocalSpeechSelections`), GGUF selections to a replacement on disk or to none (`reconcileRetiredLocalLlmSelections`), and Settings → Developer removes their files (`retiredLocalModels.js`). Moves wait in localStorage (`retiredModelSwitchesQueue`) until the control panel has focus, since it is usually closed or in the tray when a catalog changes. While a catalog is pending (`isCatalogPending`, a cached catalog that can't be used yet or, with updates off, one newer than the bundle), an ID no catalog knows is left alone (`isAwaitingCatalog`): it may be one of that catalog's additions. Otherwise it is repointed to the provider's default with a notice. A verified publication no newer than the catalog in use clears pending and replaces the unusable cache. `registryDownloadTrust.js` checks downloads at runtime, since a stolen signing key skips registry CI: Hugging Face publishers must be on its list (copied from the registry's `trusted-publishers.json`), and a new or moved download must name its hash; a failing entry keeps its shipped copy or leaves. Every Parakeet archive gets the structural check (`validateModelArchive`), hashed or not. `npm run model-registry:pin-release` runs in `release.yml` and fails unless a signed publication of that commit's catalog exists, was tested with the build's reader, and the reader is listed under `model-registry/compat/clients`. Every provider names `defaultModel`; list order is display only.

**Key files:**

- `src/models/modelRegistryData.json`, `registrySchema.cjs`, `registryEnvelope.cjs`, `registrySelection.js`, `registryTrustedKeys.json`, `registryMetadata.json` (and `registryBundle.json` in a release build) - generated from `model-registry/` by `scripts/sync-model-registry.mjs`; never edit by hand
- `src/helpers/registryLoader.js` - main-process loader: applies signed publications through `acceptCatalog` (lenient), only when their `testedClientContracts` include this build's `clientContract`, never throws, keeps a backup cache, honours `OPENWHISPR_MODEL_REGISTRY_MODE=bundled` (Settings → Privacy → Model list updates)
- `src/models/registryData.js` - the per-process catalog store (`getRegistryData`, `subscribeRegistry`, `getRetiredModel`); `src/models/modelLifecycle.js` - retired/unknown helpers
- `src/helpers/installedModels.js` - remembers each downloaded local model so it keeps working without its catalog entry
- `openwhispr-mobile/src/config/providerCatalog.json` - Mobile's trimmed copy of the OpenAI and Groq entries. It, mobile's endpoint rules and its cleanup prompt (`openwhispr-mobile/src/config/prompts/defaultPrompts.json`) are copies, not shared code, so update them by hand when desktop's change (the catalog is covered in `openwhispr-mobile/CONTRIBUTING.md`)
- `src/models/ModelRegistry.ts` - TypeScript wrapper with helper methods; also derives
  `REASONING_PROVIDERS` (`buildReasoningProviders()`), consumed by the model pickers
- `src/models/providerDefaultModel.ts` - `pickProviderDefaultModel()`: the provider's `defaultModel`, else the first model
- `src/models/legacyModels.ts` - `isListedModel()`: pickers list a legacy entry only while it is selected
  (muted, marked Legacy and disabled) or, for a local model, while its file is still downloaded so
  it can be deleted. Speech-to-text pickers don't read the flag yet, so no Whisper or Parakeet
  entry may carry it (`test/helpers/legacyModels.test.js`).
- `src/config/retiredCloudModels.ts` - the built-in retirement table, for models retired before the
  registry existed. Mobile keeps its own copy (`openwhispr-mobile/src/lib/retiredModels.ts`)
- `src/helpers/modelManagerBridge.js` - Handles local model downloads
- Adding or removing a local model also means updating `lib/local-model-catalog.ts` in openwhispr-api and openwhispr-admin, or restricted workspaces can't approve it (the API's `npm run catalog:check` reports drift against desktop `main` daily)

**Local model features:**

- Each model has `hfRepo` for direct HuggingFace download URLs
- Chat formatting comes from the GGUF's embedded template (llama-server runs with `--jinja`); the registry carries no prompt templates
- Download URLs constructed as: `{baseUrl}/{hfRepo}/resolve/{revision or main}/{fileName}`; registry-added models are pinned to a commit and carry a SHA-256 the download is checked against

### 9. API Integrations and Updates

**OpenAI Responses API (September 2025)**:

- Migrated from Chat Completions to new Responses API
- Endpoint: `https://api.openai.com/v1/responses`
- Simplified request format with `input` array instead of `messages`
- New response format with `output` array containing typed items
- Automatic handling of GPT-5 and o-series model requirements
- No temperature parameter for newer models (GPT-5, o-series)

**Anthropic Integration**:

- Routes through IPC handler to avoid CORS issues in renderer process
- Uses main process for API calls with proper error handling
- Model IDs use alias format (e.g., `claude-sonnet-4-6` not date-suffixed versions)

**Gemini Integration**:

- Direct API calls from renderer process
- Increased token limits for Gemini 3.1 Pro (2000 minimum)
- Proper handling of thinking process in responses
- Error handling for MAX_TOKENS finish reason

**API Key Persistence**:

- All API keys now properly persist to `.env` file
- Keys stored in environment variables and reloaded on app start
- Centralized `saveAllKeysToEnvFile()` method ensures consistency

### 10. System Settings Integration

The app can open OS-level settings for microphone permissions, sound input selection, and accessibility:

**IPC Handlers** (in `ipcHandlers.js`):

- `open-microphone-settings`: Opens microphone privacy settings
- `open-sound-input-settings`: Opens sound/audio input device settings
- `open-accessibility-settings`: Opens accessibility privacy settings (macOS only)
- `open-login-items-settings`: Opens the login/startup items pane (macOS Login Items, Windows Startup Apps)
- `open-recording-devices-settings`: Opens the Sound dialog's Recording tab (`control mmsys.cpl,,1`, Windows only), where a mic's Properties → Advanced holds the exclusive-mode checkbox; the "Microphone In Use" pill's Sound Settings button

**Platform-specific URLs**:

| Platform | Microphone Privacy                                                           | Sound Input                                                  | Accessibility                                                                   | Login Items                                                         |
| -------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| macOS    | `x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone` | `x-apple.systempreferences:com.apple.preference.sound?input` | `x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility` | `x-apple.systempreferences:com.apple.LoginItems-Settings.extension` |
| Windows  | `ms-settings:privacy-microphone`                                             | `ms-settings:sound`                                          | N/A                                                                             | `ms-settings:startupapps`                                           |
| Linux    | Manual (no URL scheme)                                                       | Manual (e.g., pavucontrol)                                   | N/A                                                                             | N/A (XDG autostart entry, see `linuxAutostart.js`)                  |

**UI Component** (`MicPermissionWarning.tsx`):

- Shows platform-appropriate buttons and messages
- Linux only shows "Open Sound Settings" (no separate privacy settings)
- macOS/Windows show both sound and privacy buttons

### 11. Debug Mode

Enable with `--log-level=debug` or `OPENWHISPR_LOG_LEVEL=debug` (can be set in `.env`):

- Logs saved to platform-specific app data directory
- Comprehensive logging of audio pipeline
- FFmpeg path resolution details
- Audio level analysis
- Complete reasoning pipeline debugging with stage-by-stage logging

Packaged Windows builds keep logger output off stdout/stderr by default. Launch with
`--console-logs` to opt into terminal output independently of the configured log level.
Default INFO entries are not persisted in this mode; enabling debug logging retains them
in the existing log file without enabling terminal output.

### 12. Windows Push-to-Talk

Native Windows support for true push-to-talk functionality using low-level keyboard hooks:

**Architecture**:

- `resources/windows-key-listener.c`: Native C program using Windows `SetWindowsHookEx` for keyboard hooks
- `src/helpers/windowsKeyManager.js`: Node.js wrapper that spawns and manages the native binary
- Binary outputs `KEY_DOWN` and `KEY_UP` to stdout when target key is pressed/released

**Compound Hotkey Support**:

- Parses hotkey strings like `CommandOrControl+Shift+F11`
- Maps modifiers: `CommandOrControl`/`Ctrl` → VK_CONTROL, `Alt`/`Option` → VK_MENU, `Shift` → VK_SHIFT
- Verifies all required modifiers are held before emitting key events

**Binary Distribution**:

- Compiled from source by `scripts/build-windows-key-listener.js`, part of `compile:native`, so every `prebuild*`, `predev:main` and `prestart` chain on a Windows host builds it; neither script runs on other hosts
- Fallback: prebuilt binary from GitHub releases (`windows-key-listener-v*` tags) via `scripts/download-windows-key-listener.js`
- Release CI (`release.yml`, `build-and-notarize.yml`) compiles it with MSVC during `build:win`
- CI workflow: `.github/workflows/build-windows-key-listener.yml` rebuilds the prebuilt binary when `resources/windows-key-listener.c` changes on main
- `afterPack.js` fails a Windows package without the binary. A dev run without it starts with Hold unavailable (a saved Hold is reset to Tap at startup), modifier-only hotkeys refused, and `F8` as the default hotkey (`hotkeyManager.js`)

**IPC Events**:

- `windows-key-listener:key-down`: Fired when hotkey pressed (start recording)
- `windows-key-listener:key-up`: Fired when hotkey released (stop recording)

### 13. Custom Dictionary

Improve transcription accuracy for specific words, names, or technical terms:

**How it works**:

- User adds words/phrases through Settings → Custom Dictionary
- Words stored as JSON array in localStorage (`customDictionary` key)
- On transcription, words are joined and passed as `prompt` parameter to Whisper
- Works with both local whisper.cpp and cloud OpenAI Whisper API
- Local sherpa-onnx models with a measured hotword score (only Orukeet so far, `src/utils/sherpaHotwords.js`) get up to 100 dictionary words as sherpa hotwords instead, personal words first; other Parakeet and Cohere models ignore the dictionary

**Implementation**:

- `src/hooks/useSettings.ts`: Manages `customDictionary` state
- `src/components/SettingsPage.tsx`: UI for adding/removing dictionary words
- `src/helpers/audioManager.js`: Reads dictionary and adds to transcription options
- `src/helpers/whisperServer.js`: Includes dictionary as `prompt` in API request

**Whisper Prompt Parameter**:

- Whisper uses the prompt as context/hints for transcription
- Words in the prompt are more likely to be recognized correctly
- Useful for: uncommon names, technical jargon, brand names, domain-specific terms

### 14. GNOME Wayland Global Hotkeys

On GNOME Wayland, Electron's `globalShortcut` API doesn't work due to Wayland's security model. OpenWhispr uses native GNOME shortcuts:

**Architecture**:

1. `main.js` enables `GlobalShortcutsPortal` feature flag for Wayland
2. `hotkeyManager.js` detects GNOME + Wayland and initializes `GnomeShortcutManager`
3. `gnomeShortcut.js` creates D-Bus service at `com.openwhispr.App`
4. Shortcuts registered via `gsettings` as custom GNOME keybindings
5. GNOME triggers `dbus-send` command which calls the D-Bus `Toggle()` method

**Key Constants**:

- D-Bus service: `com.openwhispr.App`
- D-Bus path: `/com/openwhispr/App`
- gsettings path: `/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/openwhispr/`

**IPC Integration**:

- `get-hotkey-mode-info`: Returns the backend flags (`isUsingGnome`, `isUsingHyprland`, `isUsingKDE`, `isUsingNativeShortcut`) and Hold availability (`supportsPushToTalk`, `pushToTalkUnavailableReason`, `linuxInputAccessDenied`, `gnomeHoldReleaseKey`, `gnomeHoldInputAccessDenied`) to the renderer
- Settings keeps the activation mode selector on Linux; elsewhere it hides it when `isUsingNativeShortcut` is true
- Hold goes through the Global Shortcuts portal (GNOME 48+) and needs a hotkey with a regular key; see `gnomeShortcut.js` under Helper Modules for the modifier-first release

**Hotkey Format Conversion**:

- Electron format: `F8`, `CommandOrControl+Shift+Space`
- GNOME format: `F8`, `<Control><Shift>space`
- Backtick (`) → `grave` in GNOME keysym format
- F13-F24 bind the keysym the active keymap gives that key (`xkbcomp -xkb $DISPLAY -`, xkb keys `<FK13>`-`<FK24>`), for gsettings and the Hold portal alike: stock xkeyboard-config sends `XF86Launch7` for F16 and has no `F16` keysym, so GNOME can't grab `F16` (#1716). A key with no keysym (`keysym_missing`, e.g. stock F19/F24) or one gsd-media-keys already binds (`keysym_reserved`, e.g. F13 → `XF86Tools` opens Settings) is refused with a message. An unreadable keymap keeps the F-key name

### 15. Hyprland Wayland Global Hotkeys

On Hyprland (wlroots Wayland compositor), Electron's `globalShortcut` API and the `GlobalShortcutsPortal` feature don't work reliably. OpenWhispr uses native Hyprland keybindings:

**Architecture**:

1. `main.js` enables `GlobalShortcutsPortal` feature flag for Wayland (fallback)
2. `hotkeyManager.js` detects Hyprland + Wayland and initializes `HyprlandShortcutManager`
3. `hyprlandShortcut.js` creates D-Bus service at `com.openwhispr.App` (same as GNOME)
4. Shortcuts registered via `hyprctl keyword bind` (runtime keybinding)
5. Hyprland triggers `dbus-send` command which calls the D-Bus `Toggle()` method

**Detection**:

- Primary: `HYPRLAND_INSTANCE_SIGNATURE` environment variable (set by Hyprland)
- Fallback: `XDG_CURRENT_DESKTOP` contains "hyprland"

**Hotkey Format Conversion**:

- Electron format: `Control+Super`, `CommandOrControl+Shift+Space`
- Hyprland format: `CTRL, Super_L`, `CTRL SHIFT, space`
- Modifier-only combos (e.g., `Control+Super`) → `CTRL, Super_L`

**Bind/Unbind Commands**:

- Register: `hyprctl keyword bind "ALT, R, exec, dbus-send --session ..."`
- Unregister: `hyprctl keyword unbind "ALT, R"`
- Bindings are ephemeral (don't survive Hyprland restart) but re-registered on app startup

**Limitations**:

- Push-to-talk not supported (Hyprland `bind` fires a single exec, not key-down/key-up)
- Requires `hyprctl` on PATH (ships with Hyprland)

### 16. Meeting Detection (Event-Driven)

Detects meetings via three independent sources, orchestrated by `MeetingDetectionEngine`:

**Architecture**:

- `MeetingDetectionEngine` listens to events from `MeetingProcessDetector` and `AudioActivityDetector`
- `CalendarReminderScheduler` provides calendar context (imminent events, active meetings) from the shared `calendar_events` table, fed by the Google/Microsoft/Apple calendar managers
- All three sources feed into a unified notification pipeline

**Process Detection** (known meeting apps — Zoom, Teams, Webex, FaceTime):

- macOS: `systemPreferences.subscribeWorkspaceNotification` — zero CPU, instant detection
- Windows/Linux: `processListCache` shared polling (30s interval, `ps-list` npm)
- Context-only: a running meeting app never prompts by itself (FaceTime idles in the background). It corroborates unattributed macOS device activity (below) and drives the auto-end process-exit fast path

**Microphone Detection** (unscheduled/browser meetings like Google Meet):

- macOS: `macos-mic-listener` binary — CoreAudio process-object input monitoring, excluding the background `com.apple.CoreSpeech` service (it runs input during ordinary playback). `CAPABILITY PID` transitions prompt on their own. `CAPABILITY AGGREGATE` device activity (no process objects — roughly macOS < 14.2 — or a transient snapshot failure) includes playback on combined input/output devices, so it prompts only while a known meeting app is running; the helper retries PID monitoring every 30s from its heartbeat and the detector accepts the later `CAPABILITY PID`. Capability is logged at info level; `sustained-audio-detected` carries `attributed`
- Windows: `windows-mic-listener.exe` — WASAPI `IAudioSessionManager2` session monitoring; self-mic exclusion happens in JavaScript using current OpenWhispr and capture-helper PIDs
- Linux: `pactl subscribe` — PulseAudio source-output events. Production captures (`media.role=production`, e.g. OBS) and sink-monitor captures (`stream.capture.sink=true`) still hold the mic for auto-end but don't prompt. Peak meters (PipeWire `stream.monitor=true`, PulseAudio's `peaks` resampler; e.g. KDE's PlasmaPA volume meters, pavucontrol) neither prompt nor hold the mic, since they carry levels and stay open as long as their process lives; the unfiltered fallbacks (a failed or JSON-less `pactl` listing, a failed excluded-pid lookup while polling, `pw-cli`) can't tell them apart
- Windows/Linux: Fall back to polling if the native binary/command is unavailable. macOS has no safe polling signal: a missing binary pauses audio prompts, a crashed listener is respawned with exponential backoff (5s → 60s), and meanwhile only calendar reminders prompt while auto-end uses its existing silence fallback

**Calendar Reminders** (scheduled meetings):

- `CalendarReminderScheduler` fires `meetingDetectionEngine.handleCalendarReminder(event)` 1 minute before the scheduled start (`MEETING_REMINDER_LEAD_MS`) — no native OS notifications; all meeting prompts use the in-app overlay so they survive Focus/DND and screen-share notification muting
- Calendar-sourced prompts show a Join primary action when the event has a meeting link (`getMeetingJoinUrl` in `src/helpers/meetingJoinUrl.js`, shared with the renderer's Upcoming Meetings join button) — Join opens the link and starts the note

**UX Rules**:

- All prompts render in one always-on-top overlay window (`MeetingNotificationCard`), content-protected so it never appears in screen shares
- Prompt copy is derived in the renderer from `{ variant, event, joinUrl }` (`meetingNotification.*` i18n keys); variants: `detected` (mic evidence), `starting` (calendar event not yet started), `underway` (event in progress)
- Per-source notification prefs: `notifyCalendarReminders` gates calendar prompts, `notifyMeetingDetection` gates mic/process prompts and, with `notificationsEnabled`, whether the mic and process detectors run at all (`meetingProcessDetection` additionally gates the process detector); nothing runs until the renderer has synced the saved snapshot
- During recording (tap-to-talk or push-to-talk): ALL notifications suppressed
- After recording: 2.5s cooldown before showing queued notifications
- Multiple signals coalesced: one overlay at a time; a newer prompt replaces the current one
- Calendar-aware: if an ongoing or imminent calendar event exists, the prompt shows the event name and links the note to the event
- Active meeting recording (meeting mode): all detections suppressed
- One recording at a time, one meeting per note: while one is live (`_recordingSession`, set once its provider connects; it keeps `calendarEventId`, so the event is still recognized after a recovery copy), Join & transcribe or a notification card's Start or Join for another meeting stops it first (`_stopRecordingForSwitch`: `meeting-stop-requested` to its renderer, which stops with reason `user`; main waits up to 5 s for the session to end, then runs the normal start, and the pill names the stopped note through `meeting-recording-switched`). A join or card for the meeting already recording, and the hotkey, tray and pill's manual start, open the live note instead (`_showActiveRecordingNote`; the control panel follows it to a recovery copy and closes open modals). A notes-only join, an invite-refused join, or one under `meetings.transcriptionStart: "manual"` opens the event's note beside the recording without stopping it. In the renderer, `startRecording` never answers for a note it isn't recording: once a start has passed meeting admission it answers `true` to the owning note and `"busy"` to any other (the "Another note is recording" toast), and `handleMeetingRecordingRequest` then releases that request's note session without restoring the meeting layout
- An audio prompt raised by one named app offers "Not a meeting? Don't ask for <app>" (#3412): that app's captures stop prompting (Windows, Linux, and macOS in PID mode; macOS aggregate activity has no PID) but still hold the mic for auto-end, and the card closes without the dismissal cooldown, re-checking the mic so a call that started while it was open still prompts. A capture whose app is still being looked up, or can't be named, counts as a meeting, and a prompt with one names no app; the prompt waits up to 3 s past the 2 s threshold for a pending lookup, so a slow process listing doesn't let an ignored app prompt. The link is never offered on a prompt matched to a calendar event, or for a browser or calling app (`isIgnorableCaptureApp`: browsers per `toneAppCategories.js`, Zoom, Teams, Webex, FaceTime's daemons, Slack, Discord, WebKit's GPU process), since the id covers every use of the app
- Workspace policy `meetings.transcriptionStart: "manual"` (desktop 1.11.1+; older builds ignore it) stops automatic starts: new note, meeting prompt and calendar join open the note without capturing, while Record and the hotkey, tray and pill still start. Requests carry a `noteSessionId`; `useMeetingAutoTranscriptionCheck` is read after every async step up to the first capture, and a request it suppresses isn't replayed. Under automatic, a recording policy already refuses isn't suppressed, so `startRecording` still explains why; under manual the note just opens, since nobody asked for that recording. A suppressed note releases meeting mode at once (`markMeetingNoteOnly`) so later meetings prompt, even with the note left open or hidden in the tray; until a calendar event ends, only that event's reminder and the first mic detection after joining stay quiet, queued ones included. A token the server hasn't refused (`hasUsableCredential`) isn't a guest, so a sign-in in progress or a stale offline profile waits for its policy. Recording from that note takes the hold back until Stop

**Binary Distribution**:

- macOS: Compiled from Swift source via `scripts/build-macos-mic-listener.js` during `compile:native`
- Windows: Prebuilt binary downloaded via `scripts/download-windows-mic-listener.js` during `prebuild:win`
- CI workflow: `.github/workflows/build-windows-mic-listener.yml` auto-builds on push to main

**Calendar Sync Resilience**:

- 10s socket timeout on all Google Calendar API requests
- Exponential backoff on consecutive failures: 2min → 4min → 8min → cap 30min
- Reset to normal 2min interval on any successful sync

### 18. Meeting Transcription: Echo, Duplicate, and Segment Pipeline

Live meeting transcription runs two streams (mic + system-audio tap) and must keep the remote party's voice, as heard through the local speakers, out of the mic transcript. The policy lives in pure, unit-tested seams so it can be tuned without touching the IPC plumbing:

- **Audio layer**: `meetingEchoLeakDetector.js` correlates mic chunks against recent system audio; `meetingMicGate.js` turns chunk RMS/peak (+ a "system speaking" lookback) into a `send` / `zero` / `skip` verdict that `ipcHandlers.js` applies in `dispatchMeetingAudioBuffer` (streaming) and `transcribeLocalMeetingChunk` (local)
- **Echo cancellation**: the WebRTC AEC3 helper (`meetingAecManager.js`, `native/meeting-aec-helper/`) replaces the mic channel only when Settings → Speech-to-Text → Note Recording → Echo cancellation for meetings is on (`meetingAecEnabled`, default off, sent as the `aecEnabled` start option). With headphones there is no echo, and AEC3 still cuts the user's own speech, worst in the first seconds (#1025)
- **Mic channel**: the `meeting-pcm-processor` worklet (`src/utils/meetingWorkletSource.ts`, kept as source text and evaluated by its tests) streams one input channel as it is, Input 1 unless Settings → Speech-to-Text → Note Recording → Microphone channel picks Input 2 (`meetingMicChannel`, 0 or 1, passed as `processorOptions` and applied to a running recording with a `{ channel }` message; a device without that input streams its first). Its nodes keep `channelCountMode: "max"` so Web Audio never averages a one-sided mic to half level, and mirror the selected channel to a mono output (`outputChannelCount: [1]`) that feeds `micAnalyser`. While streaming Input 1, the mic's worklet also watches for a voice on Input 2 with Input 1 silent (100 ms energies on a 200 Hz high-passed copy over 10 s; speech is a 90th percentile 12 dB over its floor, above the audibility floor, and 20 dB over Input 1's unpadded 90th percentile, held for a second after 3 s; never once Input 1 has carried an audible voice) and posts `"suggest-input-2"` once. `MeetingRecordingMount` then offers Switch to Input 2 / Keep Input 1 (`micInput2Suggested`); Keep sets `meetingMicChannelHintDismissed`, which stops the detection for good, and changing the setting or recovering to a new mic dismisses an open prompt. Nothing switches on its own: a dead Input 1 can't be told from a user who hasn't spoken yet (#2893, #3524). Mic recovery posts `"reset"`, restarting detection if it is still active. Tests: `test/utils/meetingWorkletSource.test.js`, `test/stores/meetingRecordingStoreStartupAudio.test.js`, `test/components/meetingMicInput2Suggestion.test.js`
- **Mic mute**: the note header exposes `MicMuteButton` as soon as the microphone opens. `setMicMuted` disables the recording's mic track and the renderer zero-fills mic chunks received while muted. Startup buffering preserves each chunk as received, including speech before mute. System audio continues, replacement mics inherit mute, and each new recording starts unmuted. The renderer reports mute through `meeting-transcription-set-mic-muted` so `meetingAutoEndController` pauses its ordinary silence timer. A confirmed mic release or the last tracked meeting app exiting can still end the recording under the usual quiet-window rules (#2090).
- **Text layer**: `meetingMicHoldback.js` decides whether a mic final is risky (held back only when bleed is observed, during unprobed startup, or on un-AEC'd speakers; bypassed on headphones and active AEC once system audio is probed clean), a duplicate of recent system text (dropped), or racing an arriving system final (retracted); the `ipcHandlers.js` adapters (`shouldSkipDuplicateMicSegment`, `hasRiskyMicDuplicateProfile`, `removeRacingMicEntriesFor`, `removePendingMicFinalsFor`) apply the results to closure state and emit `meeting-transcription-segment` events (`partial` / `final` / `retract`). The matcher depends on the evidence: double talk matches loosely (including chunk-boundary trailing-word prefixes), a bleed flag uses `transcriptsOverlap` (whole-word token sequences for Latin scripts plus character containment for CJK/Thai), and a mic final with no audio flag, heard while the system side was speaking and no louder than `MAX_SYSTEM_ECHO_MIC_RATIO` times it (`isSystemEchoCandidate`), is dropped only when 80% of its words appear in order in the system text and both have four or more (`transcriptEchoesSystem` in `transcriptText.js`), so a user who answers in a few of the same words keeps their line. `splitMicEchoDuplicates` (`diarization.js`) applies the same choice to stored rows
- **Renderer**: `src/stores/meetingSegmentReducer.ts` is the pure `(state, event, deps) → reduction` transition for those events (timestamp-sorted insert, retract by exact match, per-source partial slots; a final with `replaceText`, AssemblyAI's formatted turn, rewrites the row with that text and time in place, keeping its id and speaker, and adds nothing when the row was retracted meanwhile); `meetingRecordingStore.ts` supplies `mintSegmentId` / `decorateFinal` (speaker identifications, provisional speaker, locks — must not write to the store) and applies the reduction. Tests: `test/stores/meetingSegmentReducer.test.js`, `test/stores/meetingRecordingStoreImports.test.js`
- **Row timing**: a row with a speech range is a ranged row. OpenAI realtime and AssemblyAI finals carry the provider's speech start and end, mapped to capture time; a local-model meeting row carries the speech range of its chunk, `timestamp` = speech start plus an internal `endTimestamp` = speech end, both from capture times (`meetingLocalChunk.js`, `describeLocalChunk`), so a mic row and a system row from the same chunk are stamped near-equal instead of a decode apart. `mergeWithTranscript` (`diarization.js`) matches a ranged row by overlap with the diarized turns. Live labels (`applyLiveIdentificationToRows` / `storeMeetingDiarizationSegment` in `ipcHandlers.js`, `meetingRecordingStore.ts`) pick by `speakerRangeMatch.js`: identifications within one speech segment share its start and only their end grows (a mid-turn speaker change starts a new segment at the change), so each is credited only with the slice it added after the previous one; the speaker with the most slice overlap wins (a tie goes to the one heard more recently), and each ranged row a new identification hears is picked again. A finalized speaker correction replaces tentative windows for that turn. Both processes retain the last 120 s of identifications and any older windows needed by queued or in-flight local decodes, including the final decode at stop. Speaker merges update those windows. `meetingMicHoldback.test.js` pins that a mic row and a system row from the same chunk still pair inside the racing-retract window; its holdback and duplicate tests stub the transcript match, so they check the bleed path, not timing
- **Post-call turn split**: a streaming provider can keep one turn open across several speakers. `mergeWithTranscript` (`diarization.js`) hands each unlocked diarized-source row that carries its own speech range (`endTimestamp`) to `diarizationTurnSplit.js`, which returns a row per consecutive speaker turn when the row is 8 s or longer and diarization heard two or more speakers for 1.5 s each inside it; only those speakers can take a sentence, and an isolated flip under 0.8 s stays with the speaker around it. Rows timed at completion, or at onset with an estimated end, are never split, since their window isn't their audio. Sentences come from `sentenceBoundaries.js` (ESM, shared with the manual split editor's `findSentenceSplitPoints`), and each is timed linearly in characters, between the provider's sentence times where it sends them: Gemini Live stamps `sentenceTimings` (`{ charEnd, atMs }`) when a partial first ends at or just runs past a sentence, drops the ones a revised partial moved without re-stamping buried sentences, and keeps only those that are sentence ends of the final text; `ipcHandlers.js` attaches them only while the stored text is the text they were measured on, converts them to seconds for diarization and never sends them to the renderer. Parts keep the row's exact text, carry `splitGroupId` and `splitParentText`, and clear live names/suggestions when offline voices are available so reconciliation and profile matching name the actual matching voices (falling back to the voice heard longest when offline voices are unavailable). In the renderer, `mergeTranscriptSegments` replaces the live line with its parts through the same `mergeSpeakerFields` an unsplit row uses, the first part keeping the line's id; a line the user locked stays one line with the voice heard for most of it, unless the lock came from naming a live speaker that diarization split into voices, when it follows the voice the name went to. Parts whose live line is gone are matched like any other row, so applying a result twice adds nothing. `mergeSessionDiarization`'s `removedCount` goes negative by the rows a split added. Tests: `test/helpers/diarizationTurnSplit.test.js`, `diarizationSpeakerMerge.test.js`, `geminiLiveStreaming.test.js`, `test/utils/diarizationCompletion.test.js`
- **Live speaker gate**: whenever a meeting can have more than one remote speaker (`liveSpeakerLimit.js`: no count, an attendee count, or a stepper count above 2), in-meeting voices match at 0.45 (`AUTO_MATCH_THRESHOLD`), an enrolled attendee takes precedence over a live match below 0.6, and a new voice is held as a candidate until 3 or more finished segments totalling 8 s, or one of 12 s. A finished segment that doesn't match the speaker its live window gave it is judged again on its own. Live windows are the last 3 s of the segment, probed every second; when two probes in a row hear the same other speaker in a turn longer than a window, the segment is split where that voice took over (`_splitActiveSpeechSegment`), so a reply with no pause before it gets its own speaker. At the cap a new voice is folded onto the nearest speaker instead of being held. When a candidate is confirmed, absorbed, or matched by a speaker confirmed without it, `retroactive` identifications relabel its earlier lines. Every identification carries its speech range (`speechStartTime`/`speechEndTime`, the window without its 0.75 s padding): a row a window's padding gave to one speaker moves to the speaker in whose speech it starts (`takesRowFromOtherSpeaker` in `speakerRangeMatch.js`, main and renderer alike), and naming a speaker doesn't lock such a row, a carried row or a local-model row. A retroactive window moves a confirmed local-model row only when it covers half of it. With no count at all (automatic mode, up to 7 remote speakers) the untouched stepper follows the confirmed count (main broadcasts `meeting-session-speaker-config-updated` with `auto: true`); attendees added mid-call end automatic mode, and removing them all again resumes it. Gate decisions are logged at debug level (`Live speaker gate`).
- **Call or in-person**: a session diarizes its system track once system audio has been audible for 2 s with no 3 s gap (`createSustainedSystemAudioDetector` in `meetingDiarizationInput.js`); until then the raw mic capture is kept, so a notification sound doesn't turn an in-person recording into a call. The 45 s "no system audio" warning is separate: any audible system chunk cancels it
- **1-on-1 naming**: with one other participant, the live identifier enrols the lone remote speaker under that attendee only after 2 finalized turns totalling 8 s, with one confirmed speaker and no profile for the attendee yet (`bindOneOnOneAttendeeToSpeaker`). After diarization, `_tryAutoLabelOneOnOne` names the one system speaker that is neither mapped nor the attendee already; a speaker mapped to someone else, or two unmapped ones, is left alone. A speaker post-stop matching already confirmed as someone else is left alone too, and an invitee who already has a voiceprint that no session on the note matched gives the speaker their name without blending the voice in. Voiceprint blends (`upsertSpeakerProfile`, `mergeSpeakerProfiles`) normalize both embeddings first, so an older unnormalized profile doesn't outweigh the new sample
- **Stop commit**: the OpenAI realtime client commits at stop only when audible audio was sent after the server's last known cut (`speech_stopped`'s `audio_end_ms`, taken when its `committed` arrives; a commit with no known end moves nothing) or a turn is still open, and Tinfoil only when its open turn holds audible audio, so a silent tail isn't transcribed as a hallucinated line. The mobile app's `RealtimeMeetingWsService.ts` keeps the same accounting per leg
- **Regression pins**: BYOK `session.update` payload and the disconnect-commit callback (`test/helpers/openaiRealtimeStreaming.test.js`, `tinfoilRealtimeStreaming.test.js`), token-endpoint wire bodies (`test/helpers/realtimeTokenProviders.test.js`). Tests named `characterization: …` pin known oddities on purpose — flip them deliberately when changing policy
- **Streaming clients**: every meeting stream's audio goes through `sendMeetingStreamingAudio` (`meetingStreamingProviders.js`), which anchors the session clock on its first sample, so `timestampMs = sessionStartedAt + offset` also holds for replayed reconnect audio. `onFinalTranscript` carries accumulated text for every client; meetings read the per-turn text from `completedSegments`. Clients whose server needs another rate than the 24 kHz meeting capture resample it themselves (Zoom Scribe Live takes 16 kHz: `pcmResampler.js`, tests in `test/helpers/pcmResampler.test.js`, `zoomScribeMeeting.test.js`)
- **Fixtures**: `test/helpers/harness/pcmFixtures.js` — deterministic 24 kHz PCM generators (`makeSine`, `makeSeededNoise`, `mix`, `delayBy`, `toInt16Buffer`, `chunkBuffer`, …) used by the gate and echo-detector tests

### 19. Note Templates and Actions

Rows in the `actions` table (built-ins seeded from `src/helpers/builtinActions.js`) are one of two kinds:

- **Templates** (`kind: 'template'`) write a note's AI summary (`enhanced_content`) from its notes, meeting context, and transcript, never from the summary they replace. A template is a context (`prompt`) plus ordered `sections` (`{heading, instruction}`); `compileTemplatePrompt` wraps sections in the shared notes rules. A template without sections keeps the request it always had after the `SOURCE_FIDELITY_RULE` prefix (the generic system prompt, or the material preamble for a standalone key). The note records the template in `enhancement_template_id` (its `client_id`), which syncs with the note, and `enhancement_prompt` the compiled system prompt
- **Actions** (`kind: 'action'`) work from the AI summary when the note has one, and from its notes and transcript otherwise (`buildNoteRunInput`). Only the built-in Make notes shorter (`shorten`) and Make notes longer (`lengthen`) actions edit that summary, selected by fixed built-in identity (`toActionItem`), never an editable name or stored `output`. A summary edit requires complete output, never splits into parts, and writes only `enhanced_content`; with no summary yet it writes one from the transcript and applies the action to it, run like a template (split into parts on a local model, the material hash recorded); every other built-in and custom action, including Write TL;DR (`addTldr`), answers in a small panel under the note (`NoteActionAnswerPanel`, with Copy and Stop), through `compileAnswerActionPrompt` (`ANSWER_ACTION_ON_SUMMARY_PROMPT` or `ANSWER_ACTION_ON_MATERIAL_PROMPT` after `SOURCE_FIDELITY_RULE`); the answer is never saved and never changes the note
- **The material picks the wrapper** (`runNoteAction`): speaker segments make a meeting (`isMeetingNote`: `MEETING_SYSTEM_PROMPT` or `MEETING_INPUT_PREAMBLE`, the `## Meeting Context` block and `Speaker: text` lines); a transcript in plain text (a recording that captured no segments, one made before 1.6.6, or an upload whose provider named no speakers: its text is stored as segments with no speaker or source (`speakerlessTranscriptText`; one untimed segment when it returned no segments), or as the note's content on uploads saved before the transcript held it) is its own case (`hasPlainTranscript`: `PLAIN_TRANSCRIPT_SYSTEM_PROMPT` or `PLAIN_TRANSCRIPT_INPUT_PREAMBLE`, #2666), with no Meeting Context since nothing shows who is speaking, a part prompt without speaker labels when a local model splits it, and action items as `- [ ] Action — Owner` lines with an owner or deadline only when the transcript or the user's notes state it, never a placeholder, and never a table unless the instructions ask for one; no transcript is a personal note (`BASE_SYSTEM_PROMPT` or `NOTE_INPUT_PREAMBLE`). Both transcript cases get the custom dictionary, and their known people (the user, the invitees, and a meeting's named speakers) turn matching owners into mentions (`tagActionItemOwners`)
- The default template is the built-in AI Summary (the Detailed Notes sections, stored under the old Generate Notes key `generateNotes`), listed first (launch re-applies the built-in order). Launch retires a stock Detailed Notes row (`LEGACY_DETAILED_NOTES`) unless AI Summary was customized; an edited one is kept and listed second, and saved template ids are never rewritten. Invariant: AI Summary, compiled from its sections, equals the flat 1.10.2 Detailed Notes prompt it replaced after the `SOURCE_FIDELITY_RULE` prefix used by templates and summary actions (`sourceFidelity.js`), but for the closing rule on material with nothing to summarize (`test/helpers/templatePrompts.test.js`); a built-in's `previousPrompts` only upgrades rows that are still flat. Chat actions get the rule once, from the chat system prompt (`getAgentSystemPrompt`), and the Cloud request leaves out the leading system message that repeats `systemPrompt`, which the API prepends itself
- For material with nothing substantive (only greetings, filler or recording checks), sectioned templates, AI Summary and a summary action writing a first summary ask the model to answer `NOTHING_TO_SUMMARIZE`; custom context-only templates and flat built-ins edited before this rule keep their own rules. A reply that is the marker (bare, fenced, emphasised or after a short sentence) outside a thinking block writes nothing; a summary that merely contains it is saved, and the runner shows `notes.actions.errors.nothingToSummarize` as a neutral notice (`notice` on the error event) instead of saving a placeholder summary
- UI: `TemplatePicker` opens from the chevron in the AI Summary tab, which names the note's template; the "Generate AI Summary" callout (runs the note's template, else the default); `ActionChips` along the bottom of the note (hovering a chip shows its icon, title and description; All actions keeps every action); and `ActionManagerDialog` (Templates | Actions). A run that writes the summary is undoable for 6 s instead of asking first: the runner queues the fields it overwrote (`appliedEvents`) and `BackgroundActionToastListener` shows the Undo toast

### 20. Tone & Style

Dictation cleanup writes in the tone the user picked for the kind of app they are dictating into: personal messages (formal, casual, very casual), work messages, email and everything else (formal, casual, excited). Off by default (cleanup keeps the speaker's own tone, the standard tone); turned on by finishing the setup dialog or the Tones & voices switch in Settings > Tone & Style.

- **Detection** (main, at dictation start): `capture-dictation-app-category` reads the captured target through `selectionManager.getTargetAppContext()` and classifies it with `toneAppCategories.js`. macOS: `macos-text-monitor --app-context <pid>` prints the app name, bundle id, focused window title (accessibility, no Screen Recording needed) and, for a browser page, the URL host. Windows: `windows-fast-paste --detect-only` also prints `WINDOW_TITLE` (an older helper without it classifies by exe only). Linux: the window title is read on demand (`xdotool`/`kdotool getwindowname`) or taken from Hyprland's active window; an AT-SPI target's comes from `linux-fast-paste --atspi-target` (`WINDOW_TITLE_B64`, the active window's accessible name; an older helper prints none). Titles are kept beside the captured target (`_targetTitles`), never on it, since capture results reach the renderer. A browser (and a Windows UWP frame) is judged by its page or app title (its host, else the site name the title ends with; on a host not listed, only a site name the host carries, so a Notion page titled "Hey" stays `other`); native apps by whole-token app identity. Titles and hosts never leave the main process or reach the logs; only the category does
- **Cleanup**: `useAudioRecording` starts `audioManager.beginToneStyleCapture()` for every non-translation recording while Tone & Style is on; the cleanup route's `consumeToneStyle()` (1.5 s guard, unknown app reads as `other`) puts `toneStyle` on the reasoning config. Cloud cleanup sends `tone` + `appCategory` on `/api/reason`, and in the combined Hosted STT cleanup's `pipelineOptions`: its prompt is fixed when the session is minted, so `startStreamingRecording` waits for the classification until 250 ms after the capture began (overlapping the mic opening, so the start cue isn't held back after it) before minting, returns without minting if the start was cancelled meanwhile, and holds the audio captured meanwhile until the session has started. An app still unknown then (a Wayland AT-SPI target takes about a second) gets no combined cleanup, and `/api/reason` cleans up in its tone at stop. Warmup mints for the app the last start learned in time (`lastToneAppCategory`), and without combined cleanup while none is known; BYOK and local append `appendToneStyleSuffix` (`src/config/prompts/toneStyle.ts`) after the dictionary suffix. Its sentences are verbatim copies of openwhispr-api's `lib/prompts.ts` (English in every locale, as on the server); the mobile app's `composerPrompt.ts` copies the tone and priority sentences too, so change all three together. A custom cleanup prompt takes no tone on any path (server, BYOK, local, mobile), so with one set the Hosted STT start doesn't wait for the app and `pipelineOptions` carry no tone (`cleanupTakesTone`)
- **UI**: Home banner (`ToneStyleBanner`, cleanup-off copy turns cleanup on) and the setup dialog (`ToneStyleSetupDialog`: intro plus one step per category), offered once the user has dictated `TONE_STYLE_PROMPT_MIN_WORDS` (70, `src/config/toneStyle.ts`) words of local history and never while a custom cleanup prompt is set; the dialog opens by itself once, the banner stays until set up or "Not now" (`useToneStylePrompt`). Settings > Tone & Style (`settings/ToneStyleSection.tsx`) has a Tones & voices switch (`toneStyleEnabled`); while it's off, the picks and Save Changes are grayed out, and while a custom cleanup prompt is set a notice says the tones aren't applied to dictation. App badges live in `src/assets/icons/apps/`

### 22. Private Notes and Default Workspaces

Every workspace shows a **Private** section beside its teamspaces, and each account has a server default workspace (`POST /api/workspaces/default` with `{ name }`, `ensureDefaultWorkspace` in `workspaceStore.ts`). The API makes one only for an account in no workspace, and otherwise marks a workspace the user made as theirs (one with just them first, else the oldest); it answers `null` with `reason: "enterprise_managed"` for an Enterprise member and `"workspace_member"` for someone only in another's workspace. For them the entitled Enterprise workspace, else one they made, else the first they belong to, stands in (`resolveDefaultWorkspaceId`, picking as the server would, so a first sign-in binds Private where the server lands).

- **Rows** (`spaces`, `kind = 'private'`): one per `(account_id, workspace_id)`. `workspace_id NULL` is the account's pending default until `bindDefaultPrivateSpace` binds it, and `is_default_private` marks the bound row so main finds the default again after an account change; `account_id NULL AND workspace_id NULL` is the signed-out stand-in, the only Private shown signed out. `user_version` 6 split each account's notes, folders and chats out of the one shared row in a single transaction, retried every launch until it lands
- **On this device**: on any platform, only on a device other accounts have used (`hasOtherAccountRows`), a sidebar section directly below Private (`SpacesTree.tsx`, `deviceNotesStore.ts`) lists, by folder, the signed-out stand-in's notes no account owns, for whoever is signed in (`getDeviceNotes()`: `account_id`, `cloud_id` and `owner_user_id` NULL, `cloud_create_attempted = 0`, `cloud_create_pending IS NULL`, not deleted; `getNote` never returns them). A folder shows its five newest notes, then an "N more" row opening the Private section's searchable list (`FolderNotesPopover` with the held `notes` and no Open folder). A row opens read-only in `DeviceNoteView.tsx` (the transcript as plain lines, its recorder labelled Note taker, never "You"); **Move to my Private** (`moveDeviceNotesToPrivate`, a folder or chosen notes, into the on-screen workspace's Private) is the only way out. The section's menu moves every listed note at once: **Move all to my Private** (each by its folder, as below) or **Move all to folder** (a folder of the on-screen Private, or a new one there; `targetFolderId`, which main refuses as `folder_unavailable` unless it is a live folder of one of the account's Private spaces). A viewed note that leaves the list into the account (moved from the sidebar or another window, or claimed) opens where it went. A moved or claimed note joins the account's live folder of its folder's name, or one made under a free name (`_uniqueFolderName`); a tombstone only joins one, and a note whose stand-in folder is deleted goes to the root. A folder made this way whose create the API converges onto the account's same-named cloud folder, whose client key the stand-in's copy holds here, links under its own key and is found by cloud id (`acknowledgeCreatedFolder` in `SyncService.ts`, as the pull adopts one), or it would never link and its notes never upload; a folder the account can see holding the key leaves it unlinked. A pull leaves such a hidden key holder (`upsertFolderFromCloud`: a private folder with no account outside the signed-in account's view) in place while the account has its own copy or the holder still has notes or chats, updating the account's copy found by cloud id or storing the folder under a new key, so the pull doesn't fail on the key; an empty one, and a team folder of a teamspace the account isn't in, are taken over as before. The sole-account sign-in claim joins a stand-in folder into the account's home folder linked to the same cloud folder before matching by name. On a device holding another account's rows, `claimSignedOutPrivateNotes` claims only a stand-in note whose `owner_user_id` is the signing-in account (cloud proof) and leaves the rest listed; a sole-account device claims as before. A note with a cloud copy and no recorded owner is checked by `standInOwnershipCheck.ts` from `syncAll`, Backup on or off since it only reads (`db-get-stand-in-ownership-candidates`, `GET /api/notes/:id/access`, `db-resolve-stand-in-ownership`, outcomes in `stand_in_ownership_checks`): `my_permission` `owner` with `owner.id` the account → claimed, unless a `space` grant shows a teamspace note, which the owner's team sync brings in; that, `editor`/`viewer`, a 404 or a 403 `note_access_denied` → not this account's, never asked again; anything else (another 403 such as `SSO_REQUIRED`, which refuses even the owner, an unknown permission, another owner id, network, 401, 5xx, an account change) records nothing, and the next sync asks again. One failing note doesn't stop the rest. Nothing else reads these notes; `device-notes-changed` (with `note-updated` for each moved or claimed note) refreshes the section and every window's folders
- **Active workspace**: saved as `activeWorkspaceId` with who picked it (`activeWorkspaceSource`): `user` for the switcher, a link or opening something of another workspace; otherwise the app chose it (`defaultActiveWorkspaceId`: an entitled Enterprise workspace, else the default, else the first listed), `auto` from a list holding the account's own default, `provisional` from one without it (a first sign-in reads the list before the server makes the default). A provisional pick or legacy sourceless saved id is made again, once, in whichever session first lists the default, then settles as `auto`; Enterprise still comes first (D45, D46, D17). It never yields while that would hide the user's own open note or container (one they opened, or the tree's pick once edited: `markNoteEdited`); that keeps it as the user's choice (the note store's `setActiveWorkspaceYieldGuard`). Opening something of the picked workspace adopts it too (`adoptActiveWorkspaceChoice`, D21). While provisional, main hears no active workspace unless the pick is the default itself, so unattended notes go to the pending row the bind folds into the default. When the default first appears, a pending-Private note it hides closes rather than taking the user out of the workspace they chose. An id saved without a source (older builds) is migration-eligible: it stays provisional until an own default is known, then settles once using the same guard, including pending opens whose note or space has not loaded. Explicit user and settled auto choices stay stable
- **Where new notes go**: `getPrivateSpaceId(workspaceId?)`, which every creator that names no space goes through (meeting detection, the CLI bridge, Granola, uploads, `create_note`): signed out the stand-in; otherwise the account's row for the named or active workspace, made the first time, and the default's row for the default workspace or one main doesn't know yet
- **Main's scope**: the control panel's `workspaceScopeBridge` sends the active and default workspace (`set-active-workspace-scope`, refused until a list for the signed-in account has loaded), then `bind-default-private-space`. Main saves each accepted scope per account (`account_workspace_scopes`) and restores it only for the account `main.js` restores at launch (`setActiveAccountId(…, { atLaunch: true })`), so a login or start-minimized launch, which has no control panel, still files a tray meeting in the last active workspace's Private (D40). An account change in a running session (sign-out then sign-in, a switch) forgets both workspaces, as the renderer forgets its own choice and opens the default: notes go to the default's Private until the bridge publishes (D43). Account deletion forgets the saved scope and Reset app data drops it with the database
- **The bind**: the pending row becomes the default's row. When the default already has one (made while main couldn't tell the workspace was the default), the pending row merges into it and each pair of same-named folders folds into one, notes and chats together, keeping the cloud-linked folder (`_mergePrivateSpace` with `foldNamesakes`, D41). `defaultWorkspaceId` changes only once the bind commits
- **Lost workspaces**: `relocatePrivateSpace` moves a lost workspace's Private into the default's, folding default folders and renaming any other taken name " (2)". It runs only after a successful, non-empty list (diffing the account's private rows against every one, D18) or a leave/delete, after the active workspace has switched to the default; the default's own Private never moves
- **One Private section**: the tree and Ctrl+K show only the active workspace's Private beside its teamspaces, the pending row and the default's own row as one Private (D20); the meeting prompt's folder picker lists main's Private for the active workspace and its teamspaces
- **Sync**: ordinary Private notes and folders follow Cloud Backup consent as on main. Teamspace and shared personal notes continue syncing independently. Full queues and normal pulls include personal rows; an account-generation fence protects writes after awaited requests. Chats retain the separately approved device-only provenance policy. Cloud search matches main’s order and Backup gate, with server-side teamspace and Private workspace filtering. Private notes share directly in place; explicit Sync and share uploads only the selected note when Backup is off.
- **Backup recovery**: no one-time import or account-wide device-only cutoff. Normal sync restores existing cloud notes when Backup is enabled. A consent-gated cursor reset recovers rows skipped by preview builds. Owner-only `private_workspace_id` carries Private placement across devices, with a separate folder-name namespace per Private workspace. An explicit UUID includes the default workspace; null means historical unplaced data, and omission by older clients preserves placement. Backfill preserves existing local filing for historical unplaced rows before queuing metadata. Never repurpose cloud `workspace_id`, which controls access, for Private filing.
- **Moves**: team → private is a copy (`copyNoteToSpace`); main refuses moving a synced team row into Private (`team_row_synced`). Private → team requires the same workspace and preserves note/folder cloud identities, updating the existing Backup rows. Sharing a new Private note still means moving it to a teamspace. Private → private moves queue placement updates while preserving identities.
- **Limits**: downgrades aren't supported, and the Markdown mirror still lays folders out by name across workspaces
- **Tests**: `test/helpers/spacesDatabase.test.js` (real DB), `test/helpers/syncServiceNotes.test.js` and `test/services/privateNotesBackup.test.js` (fake cloud)

## Development Guidelines

### Internationalization (i18n) — REQUIRED

All user-facing strings **must** use the i18n system. Never hardcode UI text in components.

**Setup**: react-i18next (v15) with i18next (v25). Translation files in `src/locales/{lang}/translation.json`.

**Supported languages**: en, es, fr, de, pt, it, ru, ja, ar, zh-CN, zh-TW

**How to use**:

```tsx
import { useTranslation } from "react-i18next";

const { t } = useTranslation();
// Simple: t("notes.list.title")
// With interpolation: t("notes.upload.using", { model: "Whisper" })
```

**Rules**:

1. Every new UI string must have a translation key in `en/translation.json` and all other language files
2. Use `useTranslation()` hook in components and hooks
3. Keep `{{variable}}` interpolation syntax for dynamic values
4. Do NOT translate: brand names (OpenWhispr, Pro), technical terms (Markdown, Signal ID), format names (MP3, WAV), or the shared assistant `fullPrompt` in `prompts.json`. The other prompt keys (`cleanupPrompt`, `translatePrompt`, `dictionarySuffix`, `screenContextSuffix`) are translated per locale, and any change to a default prompt must update `CURRENT_DEFAULT_PROMPT_HASHES` in `src/config/retiredPrompts.js`
5. Group keys by feature area (e.g., `notes.editor.*`, `referral.toasts.*`)

### Image and Icon Assets — REQUIRED

Raster UI assets live in `src/assets/` (onboarding ones are named `onboarding-*`). Vector provider/brand marks live in `src/assets/icons/`.

UI icons come from `src/components/icons/` (vendored Nucleo core outline components behind lucide-style names, e.g. `import { Check, Loader2 } from "../icons"`). To add one, map a name to a Nucleo label in `src/components/icons/nucleo-map.json` and run `node scripts/sync-nucleo-icons.js`; never import from `lucide-react` or a machine-local Nucleo path. Icons outside that set — the status marks, the note toolbar's formatting glyphs, the note chat's rounded copy and "/" glyphs, the design's action icons (`ListEnd`, `FolderRounded`), the agent window's and fork glyphs (`Maximize`, `Minimize`, `Volume`, `TextSelect`, `GitFork`, `SkillStack`), the note recording's mute toggle (`MicOff`), its progress row's `Lightbulb` and `MessageCircleQuestion`, and the question card's submit arrow (`ArrowUp`), which have no vendored Nucleo source yet — are drawn by hand in `src/components/icons/primitives.tsx`, which the generated `index.ts` re-exports.

**Colors**: every color comes from the `Colors` collection in the OpenWhispr UI Kit Figma file (30 variables, Light and Dark), copied into `design/tokens/colors.json` and generated into `src/styles/theme-tokens.css`. Never edit that CSS by hand or add a color there: change the Figma variable, update the JSON, run `node scripts/generate-theme-tokens.js`. Utilities carry the Figma names:

- Any variable works on any property as `<group>-<name>`: `bg-surface-primary`, `bg-brand-solid`, `bg-red-surface`, `bg-text-primary/5`, `ring-surface-primary`, `var(--color-border-default)`
- On the one property a group belongs to, the group is dropped: `text-primary`, `text-secondary`, `text-tertiary`, `text-on-solid`, `border-default`, `border-hover`, `border-focus`, `ring-focus`, and per hue `text-red` (red/text) and `border-red` (red/border). `text-text-primary` and `border-red-border` are the same colors spelled the long way; don't write them
- Hues are `brand`, `green`, `red`, `amber` (each `solid`, `surface`, `border`, `text`) and `accent` (`solid`, `text`). A solid is for fills, icons and dots (`bg-red-solid`, `text-red-solid`); text on a page or on the hue's surface is `text-red`
- The tokens switch with the theme, so a `dark:` color override is almost never needed. No raw Tailwind palette classes (`text-amber-600`, `bg-gray-100`): the same test fails on them outside the few files it lists, whose colors have no Figma variable yet (medal and speaker hues, share-card artwork)
- Onboarding keeps its own `--onboarding-*` palette and remaps the shared tokens onto it inside `.onboarding-canvas`

**Typography**: `--font-family-sans` is Yowza (brand, Latin only) falling back to the bundled Noto Sans; `--font-family-display` is Yowza Soft for headings. The font files are licensed and never committed — `src/brandFonts.ts` registers whatever `scripts/download-brand-fonts.js` fetched at build time, and a build without them silently uses Noto Sans.

**Rules**:

1. **Always `import` the asset**; never write a literal path like `/assets/foo.webp`. Packaged builds load the renderer from a `file://` origin, so root-relative paths resolve to nothing. Importing lets Vite fingerprint the file and rewrite the URL:

   ```tsx
   import microphoneIcon from "@/assets/onboarding-permission-microphone.webp";
   <img src={microphoneIcon} ... />;
   ```

2. **WebP, lossless** for UI art with hard edges or alpha — `cwebp -lossless -z 9 -alpha_q 100 in.png -o out.webp` (roughly 40–55% smaller than PNG). Reserve lossy for photographic art.
3. **Author at 2x the CSS slot** and no larger (a 44px slot gets an 88px asset). Retina-sharp without paying for pixels that get downscaled away.
4. **Bake rounded corners into the artwork as transparency** rather than adding a CSS `rounded-*` on the `<img>` — CSS rounding on top of already-rounded art clips the corners twice.
5. **Decorative images take `alt=""` plus `aria-hidden="true"`.** Most icons sit beside a visible label that already names them (e.g. the permission rows), so a descriptive `alt` makes screen readers announce the same thing twice. Only write real `alt` text when the image is the _only_ source of that information.
6. **Always set explicit `width`/`height`** matching the CSS size, to reserve layout space before decode. Add `decoding="async"` and `draggable={false}` (in Electron a draggable image can be dragged out of the window).
7. **Assets under 4 KB are inlined** by Vite as base64 data URIs, so they will not appear in `dist/assets/`. Grep the JS chunks for `data:image/webp;base64,` before concluding an asset went missing.

### Adding New Features

1. **New IPC Channel**: Add to both ipcHandlers.js and preload.js
2. **New Setting**: Update useSettings.ts and SettingsPage.tsx
3. **New UI Component**: Follow shadcn/ui patterns in src/components/ui
4. **New Manager**: Create in src/helpers/, initialize in main.js
5. **New UI Strings**: Add translation keys to all 11 language files (see i18n section above)
6. **New Sidecar Binary**: Add download script in `scripts/`, add to `prebuild*` scripts in package.json, add manager in `src/helpers/`, initialize in `main.js`. Spawn the child with `detached: process.platform !== "win32"` so it has its own process group on Unix. Right after spawn call `sidecarPidFile.write(name, child.pid)` and on `close` call `sidecarPidFile.clear(name)`. Add the binary fragment to `EXPECTED_BINARY_FRAGMENTS` in `sidecarReaper.js`. Register a stop function via `sidecarRegistry.register(name, () => manager.stop())` in `registerSidecars()` — that single registration replaces the old `will-quit` line.

### Testing Checklist

- [ ] Test both local and cloud processing modes
- [ ] Verify hotkey works globally
- [ ] Check clipboard pasting on all platforms
- [ ] Test with different audio input devices
- [ ] Verify whisper.cpp binary detection
- [ ] Test all Whisper models
- [ ] Check agent naming functionality
- [ ] Test custom dictionary with uncommon words
- [ ] Verify Windows Push-to-Talk with compound hotkeys
- [ ] Test GNOME Wayland hotkeys (if on GNOME + Wayland)
- [ ] Test Hyprland Wayland hotkeys (if on Hyprland + Wayland)
- [ ] Verify activation mode selector is hidden on GNOME Wayland and Hyprland Wayland
- [ ] Verify meeting detection works with event-driven mode (check debug logs for "event-driven")
- [ ] Test meeting notification suppression during recording
- [ ] Test post-recording cooldown (notifications shouldn't flash immediately)

### Common Issues and Solutions

1. **No Audio Detected**:
   - Check FFmpeg path resolution
   - Verify microphone permissions
   - Check audio levels in debug logs

2. **Transcription Fails**:
   - Ensure whisper.cpp binary is available
   - Check model is downloaded
   - Check temporary file creation
   - Verify FFmpeg is executable

3. **Clipboard Not Working**:
   - macOS: Check accessibility permissions (required for AppleScript paste)
   - Linux: Native `linux-fast-paste` binary (XTest) is tried first, works for X11 and XWayland apps
     - X11: xdotool fallback if native binary unavailable
     - Hyprland Wayland: wtype → sendshortcut → uinput/ydotool
     - Sway/wlroots Wayland: wtype → uinput/ydotool
     - COSMIC Wayland: wtype for a detected terminal → uinput/ydotool
     - GNOME/KDE Wayland: portal keysyms (Shift+Insert on KDE, except Warp) → uinput/ydotool
     - Physical Wayland fallbacks use Shift+Insert to avoid layout-sensitive KEY_V
   - Windows: native fast-paste helper or PowerShell SendKeys

4. **Build Issues**:
   - Use `npm run pack` for unsigned builds (CSC_IDENTITY_AUTO_DISCOVERY=false)
   - Signing requires Apple Developer account
   - ASAR unpacking needed for FFmpeg
   - Run `npm run download:whisper-cpp` before packaging (current platform)
   - Use `npm run download:whisper-cpp:all` for multi-platform packaging
   - `scripts/afterSign.js` verifies Authenticode for signed Windows builds (see Platform-Specific Notes → Windows → Code signing)
   - **Lockfile**: Always use Node 24 when running `npm install` (matches CI). If your local Node version differs, use `nvm exec 24 npm install`. Running `npm install` with a different major version will produce an incompatible `package-lock.json` that breaks `npm ci` in CI.

5. **Windows Push-to-Talk Binary**:
   - Compiled from `resources/windows-key-listener.c` whenever `compile:native` runs on a Windows host (`prebuild:win`, `predev:main`, …); the prebuilt binary download from GitHub releases is the fallback
   - If neither compiling nor the download produces it, `afterPack.js` fails the Windows build; an unpackaged dev run starts without it, with Hold and modifier-only hotkeys unavailable and `F8` as the default hotkey
   - To compile locally: install Visual Studio Build Tools or MinGW-w64
   - CI workflow (`.github/workflows/build-windows-key-listener.yml`) rebuilds the prebuilt binary when `resources/windows-key-listener.c` changes on main

6. **Meeting Detection Not Working**:
   - Check debug logs for "event-driven" vs "polling" mode; macOS also logs `macOS microphone detection capability` as `PID` or `AGGREGATE`
   - macOS: Verify `macos-mic-listener` binary exists in `resources/bin/` (compiled during `npm run compile:native`)
   - Windows: Verify `windows-mic-listener.exe` exists in `resources/bin/` (downloaded during `prebuild:win`)
   - Linux: Verify `pactl` is installed (`pulseaudio-utils` or `pipewire-pulse` package)
   - If the event-driven binary is missing, Windows/Linux fall back to polling; macOS pauses audio prompts (and respawns a crashed listener with backoff)

### Platform-Specific Notes

**macOS**:

- Requires accessibility permissions for clipboard (auto-paste)
- Requires microphone permission (prompted by system)
- Uses AppleScript for reliable pasting
- Notarization needed for distribution
- Shows in dock with indicator dot when running (LSUIElement: false)
- whisper.cpp bundled for both arm64 and x64
- System settings accessible via `x-apple.systempreferences:` URL scheme
- **Launch at login**: `setLoginItemSettings()`, which routes through `SMAppService` on macOS 13+. `openAsHidden` is deprecated and does nothing, so `wasOpenedAtLogin` is what sends a login launch to the tray. An item can register and still report `status: "requires-approval"` until the user allows it under System Settings → General → Login Items

**Windows**:

- No special accessibility permissions needed
- Microphone privacy settings at `ms-settings:privacy-microphone`
- Sound settings at `ms-settings:sound`
- NSIS installer for distribution
- whisper.cpp bundled for x64
- **Launch at login**: `HKCU\...\Run` entry written by Electron, named after the AppUserModelId, carrying `--hidden` so a login launch goes to the tray
  - Read the state from `executableWillLaunchAtLogin`; `openAtLogin` misses a startup app disabled from Task Manager or Settings
  - `resources/nsis/installer.nsh` removes the `Run` and `StartupApproved\Run` values on uninstall (but not on update), which Electron itself never cleans up
- **Tray identity**: signed production builds pass a permanent GUID to `new Tray()` (`tray.js`) so Windows keeps the user's tray placement across updates. Never change the GUID
  - Windows binds an unsigned executable's GUID to its path, so the GUID is gated on the `windowsTrayIdentity` marker that `electron-builder.json` injects through `extraMetadata`
  - `electron-builder.json` forces Windows code signing; unsigned Windows builds (PR CI, local) must use `electron-builder.unsigned-win.json`, which clears the marker. Never run the `win-unpacked` a failed signed build leaves behind: it carries the marker and may be unsigned
- **Code signing**: The Windows release uses Azure Trusted Signing for executables and native modules. Smart App Control can block an unsigned `better_sqlite3.node` during startup.
  - electron-builder signs executables. The `afterPack` hook also signs DLLs and Node addons that lack an approved signature. It preserves verified Microsoft signatures so App Control publisher rules for ONNX Runtime and DirectML still apply.
  - `afterSign` uses Windows SDK SignTool to verify embedded signatures and timestamps on every packaged `.exe`, `.dll` and `.node` before NSIS runs. SignTool must be on PATH or installed with the Windows SDK. Unsigned builds skip both hooks' Windows signing checks.
  - GPU packs downloaded at runtime (whisper CUDA and Vulkan from `OpenWhispr/whisper.cpp` releases, unsigned through tag 0.0.11 and Authenticode-signed from 0.0.12; llama Vulkan from `ggml-org/llama.cpp` releases) never pass through these hooks, so Smart App Control refuses to start unsigned ones (#3511). Node then throws from `spawn()` (`spawn UNKNOWN`) instead of emitting `"error"`, as it does for every launch error but `EACCES`, `EAGAIN`, `EMFILE`, `ENFILE` and `ENOENT`. `whisperServer.js` sends that throw into the GPU fallback, saved as `could not launch (UNKNOWN)`, and the GPU card adds a hint that Windows blocked the file (`isGpuLaunchBlockedByWindows`). A Remove whose files Windows won't let go of (`GpuBinaryManager.delete()` retries for about 1.5 s, then returns `error`) writes `WHISPER_*_ENABLED=false`, which the status IPCs report as not downloaded, and the card shows the folder to delete by hand
- **Fast paste**: `windows-fast-paste.exe` sends paste and copy chords with `SendInput`; without it every paste goes through PowerShell SendKeys, so `afterPack.js` fails a Windows package without it
  - `--media-play-pause` sends the media key for media pause, ahead of PowerShell's `Add-Type` fallback, which App Control's Constrained Language Mode blocks. `mediaPlayer.js` uses it only when `--capabilities` lists `media-key-v1`, since older builds ignore unknown flags and paste
- **Push-to-Talk**: Native key listener binary (`windows-key-listener.exe`) enables true push-to-talk
  - Uses Windows Low-Level Keyboard Hook (`WH_KEYBOARD_LL`)
  - Supports compound hotkeys (e.g., `Ctrl+Shift+F11`)
  - Compiled from source during the build, with the prebuilt GitHub release binary as fallback (see section 12, Binary Distribution)
  - `afterPack.js` fails a Windows package without it

**Linux**:

- Multiple package manager support
- Standard XDG directories
- AppImage for distribution
- whisper.cpp bundled for x64
- No standardized URL scheme for system settings (user must open manually)
- Privacy settings button hidden in UI (not applicable on Linux)
- Recommend `pavucontrol` for audio device management
- **GPU compositing**: on, as on Windows, except whenever an NVIDIA kernel module (proprietary or open, any version) is loaded (`linuxGpuCompositing.js`, `/proc/driver/nvidia/version`): it flickered transparent windows in #203, Chromium's blocklist doesn't catch it, and explicit sync (driver 555+, Xwayland 24.1+, compositor support) can't be checked before app ready. Anyone else can turn it off with `--disable-gpu-compositing` in `open-whispr-flags.conf`, read by the packaged launcher (`scripts/lib/linux-launcher.js`). The mode is logged at startup, which only reaches the log file at `--log-level=debug`
- **Backdrop blurs**: Linux can still composite on the CPU, where a large blur is redrawn on every repaint above it (#2298):
  - On Linux (`ui/overlayBlur.ts`), the full-window dialog overlays (shared `Dialog`, Settings, Ctrl+K, referral) skip their default backdrop blur; a blur passed through `overlayClassName` still applies
  - On Linux, the note action overlay (`ActionProcessingOverlay`), whose scanner animation never stops, uses a denser scrim and an opaque card, so the scanner line passes behind the label
  - Settings cards (`SettingsPanel`), the Settings selects and the `LanguageSelector` trigger sit on an opaque pane, so they carry no blur on any platform
- **AT-SPI helpers**: `linux-fast-paste` (`--atspi-target`, `--atspi-selection`, the paste's terminal check) and `linux-text-monitor` (C and Python) set `ATSPI_DISABLE_P2P=1` before AT-SPI starts, so every call goes through the accessibility bus. Otherwise libatspi opens a direct D-Bus connection into each app it reaches, and GTK3's bridge before at-spi2-core 2.62 keeps every one, with the pidfds libdbus holds for it, until the app exits. These short-lived helpers run several times per dictation, so GTK3 apps (and Kate and Dolphin on GNOME) ran out of file descriptors (#3242; xdg-desktop-portal-gtk in #1944). Only libatspi 2.61+ reads the variable (Ubuntu 26.04 ships 2.60), so the C helpers also define `dbus_connection_open_private`, which libatspi then calls instead of libdbus's: it forwards until `atspi_init()` returns, which opens the bus, and refuses after, so libatspi stays on the bus. The Python monitor can't do that, so it still leaks on older libatspi; it runs only when the native monitor binary is missing. A new AT-SPI client must do the same, inside the helper, never in Electron's environment, which every app the user opens from OpenWhispr would inherit
- **Launch at login**: XDG autostart entry at `~/.config/autostart/open-whispr.desktop` (see `linuxAutostart.js`), since Electron's `setLoginItemSettings()` does nothing on Linux
  - Disabling it from GNOME Tweaks or KDE's autostart editor is reflected in the Settings toggle
  - "Start minimized" is handled app-side by the `startMinimized` setting, not by the desktop entry
- **Clipboard paste tools** (at least one required for auto-paste):
  - **X11**: `xdotool` (recommended)
  - **Hyprland Wayland**: `wtype`, then `hyprctl` sendshortcut (avoids the sendshortcut stuck-modifier bug when wtype is installed)
  - **Sway/wlroots Wayland**: `wtype` (requires the virtual keyboard protocol)
  - **COSMIC Wayland**: `wtype` for terminals (Warp has no Shift+Insert paste); other windows paste with uinput Shift+Insert. Settings and onboarding ask for `wtype` there once something else pastes (`needsWtype` in `src/utils/linuxPasteTools.ts`), but `checkPasteTools` never reports it as the method
  - **GNOME/KDE Wayland**: RemoteDesktop portal keysyms (Shift+Insert on KDE, except Warp), then uinput/ydotool
  - **Wayland physical fallback**: Shift+Insert avoids layout-sensitive KEY_V; `ydotool` requires the `ydotoold` daemon
  - Terminal detection: Auto-detects terminal emulators and uses Ctrl+Shift+V
  - Fallback: Text copied to clipboard with manual paste instructions
- **GNOME Wayland global hotkeys**:
  - Uses native GNOME shortcuts via D-Bus and gsettings (no special permissions needed)
  - Hotkeys visible in GNOME Settings → Keyboard → Shortcuts → Custom
  - Default fallback: `F8` when `Control+Super` cannot be registered
  - Hold uses the Global Shortcuts portal (GNOME 48+); gsettings shortcuts only fire a single toggle
  - Falls back to X11/globalShortcut if GNOME integration fails
  - D-Bus transport: `@homebridge/dbus-native` (pure JavaScript, no native addons)

## Code Style and Conventions

- Use TypeScript for new React components
- Follow existing patterns in helpers/
- Descriptive error messages for users
- Comprehensive debug logging
- Clean up resources (files, listeners)
- Handle edge cases gracefully

## Performance Considerations

- Whisper model size vs speed tradeoff
- Audio blob size limits for IPC (10MB)
- Temporary file cleanup
- Memory usage with large models
- Process timeout protection (5 minutes)
- Meeting detection uses event-driven OS APIs (near-zero CPU) with polling fallback on Windows/Linux
- Process list cache shared between detectors to avoid duplicate `tasklist`/`pgrep` calls
- Calendar sync (Google/Microsoft) uses exponential backoff to avoid hammering APIs on network failures

## Security Considerations

- API keys and enterprise cloud creds (`SECRET_KEYS` in `environment.js`) encrypted at rest via Electron `safeStorage` → OS keychain (Keychain / DPAPI / libsecret), stored as per-key files in `userData/secure-keys/`. Linux without a keyring falls back to plaintext (Electron default). Closed in #629.
- Context isolation enabled
- No remote code execution
- Sanitized file paths
- Limited IPC surface area

## Future Enhancements to Consider

- Streaming transcription support
- Custom wake word detection
- ~~Multi-language UI~~ (implemented — 11 languages via react-i18next)
- Cloud model selection
- Batch transcription
- Export formats beyond clipboard
