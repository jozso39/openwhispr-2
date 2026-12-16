---
paths:
  - "src/helpers/meeting*"
  - "src/helpers/diarization*"
  - "src/helpers/speaker*"
  - "src/helpers/calendar*"
  - "src/helpers/*Calendar*"
  - "src/stores/meeting*"
  - "src/components/**/Meeting*"
  - "test/helpers/meeting*"
---

# Meeting recording and transcription

The full design is in [docs/architecture-reference.md](../../docs/architecture-reference.md): §16 Meeting Detection and §18 Echo, Duplicate and Segment Pipeline. Read the section for the part you change.

**Invariants:**

- Two streams run in parallel: the microphone and a system-audio tap. The remote voice heard through the speakers must stay out of the microphone transcript. Policy lives in pure, unit-tested modules:
  - `meetingEchoLeakDetector.js`: audio correlation;
  - `meetingMicGate.js`: the send / zero / skip verdict;
  - `meetingMicHoldback.js`: holdback, retract and duplicate decisions;
  - `meetingSegmentReducer.ts`: the renderer's pure segment transitions.
    `ipcHandlers.js` and the store only apply the verdicts. Change policy in those modules, with tests.
- **Saved audio.** `meetingAudioRecorder.js` (`MeetingAudioSession`) saves every meeting as 48 kHz stereo Opus/Ogg in `userData/audio/meetings/`, with retention. Deleting a note while it records keeps the recording in a recovery copy (the owner's decision).
- **One recording at a time, one meeting per note.** Starting another meeting stops the live one first (`_stopRecordingForSwitch`).
- **Prompts.** All meeting prompts render in one content-protected, always-on-top overlay. Nothing prompts during a dictation, and a 2.5 s cooldown follows one. A running meeting app alone never prompts.
- **Speaker labels** follow `speakerRangeMatch.js`. User-named or locked rows must survive any re-run.
- **Tests:** test names starting `characterization:` pin known oddities on purpose. Flip them deliberately.
- **PCM fixtures** for tests are in `test/helpers/harness/pcmFixtures.js`.
