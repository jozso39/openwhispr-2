const fs = require("fs");
const path = require("path");
const { app } = require("electron");
const debugLogger = require("./debugLogger");
const { parseDbTimestamp } = require("./dbTimestamp");

// "OpenWhisprPlus-...-{id}.webm", or legacy "{id}.webm".
function transcriptionIdFromFile(file) {
  const basename = path.basename(file, ".webm");
  const lastDash = basename.lastIndexOf("-");
  return lastDash !== -1 ? basename.slice(lastDash + 1) : basename;
}

// Meeting recordings live in their own folder: every scan of the dictation
// folder reads a file's last dash segment as a transcription id.
const MEETING_AUDIO_EXTENSION = ".ogg";

// "OpenWhisprPlus-Meeting-...-n{noteId}-{session}.ogg"
function noteIdFromMeetingFile(file) {
  const match = /-n(\d+)-[A-Za-z0-9]+\.ogg$/.exec(file);
  return match ? Number(match[1]) : null;
}

class AudioStorageManager {
  constructor() {
    this.audioDir = path.join(app.getPath("userData"), "audio");
    this.meetingAudioDir = path.join(this.audioDir, "meetings");
    this.ensureAudioDir();
  }

  ensureAudioDir() {
    try {
      fs.mkdirSync(this.meetingAudioDir, { recursive: true });
    } catch (error) {
      debugLogger.error(
        "Failed to create audio directory",
        { error: error.message },
        "audio-storage"
      );
    }
  }

  // Named in the user's own wall clock.
  _localStamp(d) {
    const pad = (n) => String(n).padStart(2, "0");
    const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const time = `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
    return `${date}-${time}`;
  }

  _buildFilename(transcriptionId, timestamp) {
    if (timestamp) {
      // The stored instant has to be resolved before it is read -- a bare
      // SQLite timestamp is UTC, not local.
      const d = parseDbTimestamp(timestamp);
      if (d) return `OpenWhisprPlus-${this._localStamp(d)}-${transcriptionId}.webm`;
    }
    return `OpenWhisprPlus-${transcriptionId}.webm`;
  }

  // The note id is in the name from the first sample, so a recording cut short
  // by a crash is still its note's.
  // A take after the first (the encoder restarted mid-meeting) is tagged with
  // its number, so two takes started in the same second never share a name.
  createMeetingAudioPath(noteId, sessionId, startedAt = new Date(), take = 1) {
    this.ensureAudioDir();
    const session =
      (String(sessionId)
        .replace(/[^A-Za-z0-9]/g, "")
        .slice(0, 8) || "rec") + (take > 1 ? `t${take}` : "");
    return path.join(
      this.meetingAudioDir,
      `OpenWhisprPlus-Meeting-${this._localStamp(startedAt)}-n${noteId}-${session}${MEETING_AUDIO_EXTENSION}`
    );
  }

  // A recording whose note vanished mid-meeting goes on in a copy of the note:
  // renamed to the copy's id, so it stays a live note's and the sweep keeps it.
  moveMeetingAudioToNote(filePath, noteId) {
    const fileName = path.basename(filePath);
    if (
      path.dirname(filePath) !== this.meetingAudioDir ||
      noteIdFromMeetingFile(fileName) === null
    ) {
      return null;
    }
    const target = path.join(
      this.meetingAudioDir,
      fileName.replace(/-n\d+-([A-Za-z0-9]+\.ogg)$/, `-n${noteId}-$1`)
    );
    if (target !== filePath) fs.renameSync(filePath, target);
    return target;
  }

  _meetingAudioFiles() {
    try {
      return fs
        .readdirSync(this.meetingAudioDir)
        .filter((file) => file.endsWith(MEETING_AUDIO_EXTENSION));
    } catch {
      return [];
    }
  }

  // A note's recordings, oldest first (the name starts with the start time).
  listNoteAudio(noteId) {
    const recordings = [];
    for (const fileName of this._meetingAudioFiles().sort()) {
      if (noteIdFromMeetingFile(fileName) !== Number(noteId)) continue;
      try {
        const stats = fs.statSync(path.join(this.meetingAudioDir, fileName));
        recordings.push({ fileName, sizeBytes: stats.size, recordedAt: stats.mtimeMs });
      } catch {
        // Deleted since the directory was read.
      }
    }
    return recordings;
  }

  getNoteAudioPath(noteId, fileName) {
    if (typeof fileName !== "string" || path.basename(fileName) !== fileName) return null;
    if (noteIdFromMeetingFile(fileName) !== Number(noteId)) return null;
    const filePath = path.join(this.meetingAudioDir, fileName);
    return fs.existsSync(filePath) ? filePath : null;
  }

  _deleteMeetingAudioWhere(shouldDelete) {
    let deleted = 0;
    let kept = 0;
    for (const file of this._meetingAudioFiles()) {
      const filePath = path.join(this.meetingAudioDir, file);
      try {
        if (!shouldDelete(file, filePath)) {
          kept++;
          continue;
        }
        fs.unlinkSync(filePath);
        deleted++;
      } catch (error) {
        debugLogger.error(
          "Failed to delete meeting audio file",
          { file, error: error.message },
          "audio-storage"
        );
      }
    }
    return { deleted, kept };
  }

  // `exceptPaths` are the recording in progress: its writer still holds them,
  // and a note deleted mid-meeting hands them to the note's copy.
  deleteNoteAudio(noteId, { exceptPaths = [] } = {}) {
    return this._deleteMeetingAudioWhere(
      (file, filePath) =>
        !exceptPaths.includes(filePath) && noteIdFromMeetingFile(file) === Number(noteId)
    );
  }

  // Recordings whose note is gone by a path that never named them: a folder or
  // space delete, a sync tombstone. `exceptPaths` are the recording in progress.
  deleteOrphanedMeetingAudio(isLiveNote, { exceptPaths = [] } = {}) {
    return this._deleteMeetingAudioWhere((file, filePath) => {
      const noteId = noteIdFromMeetingFile(file);
      return noteId !== null && !exceptPaths.includes(filePath) && !isLiveNote(noteId);
    });
  }

  deleteAllMeetingAudio({ exceptPaths = [] } = {}) {
    return this._deleteMeetingAudioWhere((_file, filePath) => !exceptPaths.includes(filePath));
  }

  saveAudio(transcriptionId, audioBuffer, timestamp) {
    try {
      const filename = this._buildFilename(transcriptionId, timestamp);
      const filePath = path.join(this.audioDir, filename);
      fs.writeFileSync(filePath, audioBuffer);
      debugLogger.debug(
        "Audio saved",
        { transcriptionId, filename, size: audioBuffer.length },
        "audio-storage"
      );
      return { success: true, path: filePath };
    } catch (error) {
      debugLogger.error(
        "Failed to save audio",
        { transcriptionId, error: error.message },
        "audio-storage"
      );
      return { success: false };
    }
  }

  getAudioPath(transcriptionId) {
    try {
      const files = fs.readdirSync(this.audioDir);
      const match = files.find(
        (f) => f.endsWith(`-${transcriptionId}.webm`) || f === `${transcriptionId}.webm`
      );
      if (match) return path.join(this.audioDir, match);
    } catch {}
    return null;
  }

  getAudioBuffer(transcriptionId) {
    const filePath = this.getAudioPath(transcriptionId);
    if (!filePath) return null;
    try {
      return fs.readFileSync(filePath);
    } catch (error) {
      debugLogger.error(
        "Failed to read audio",
        { transcriptionId, error: error.message },
        "audio-storage"
      );
      return null;
    }
  }

  deleteAudio(transcriptionId) {
    try {
      const filePath = this.getAudioPath(transcriptionId);
      if (filePath) {
        fs.unlinkSync(filePath);
        debugLogger.debug("Audio deleted", { transcriptionId }, "audio-storage");
      }
      return { success: true };
    } catch (error) {
      debugLogger.error(
        "Failed to delete audio",
        { transcriptionId, error: error.message },
        "audio-storage"
      );
      return { success: false };
    }
  }

  // Deletes the recordings of many transcriptions with one directory read, so
  // clearing a long history doesn't rescan the folder once per row.
  deleteAudioForTranscriptions(transcriptionIds) {
    const ids = new Set(transcriptionIds.map(String));
    if (ids.size === 0) return { deleted: 0 };
    let deleted = 0;
    try {
      for (const file of fs.readdirSync(this.audioDir)) {
        if (!file.endsWith(".webm") || !ids.has(transcriptionIdFromFile(file))) continue;
        try {
          fs.unlinkSync(path.join(this.audioDir, file));
          deleted++;
        } catch (error) {
          debugLogger.error(
            "Failed to delete audio file",
            { file, error: error.message },
            "audio-storage"
          );
        }
      }
    } catch (error) {
      debugLogger.error("Failed to delete audio", { error: error.message }, "audio-storage");
    }
    return { deleted };
  }

  // `exceptPaths`: meeting files still to be read (a queued re-transcription).
  cleanupExpiredAudio(retentionDays, databaseManager, { exceptPaths = [] } = {}) {
    try {
      const cutoffMs = Date.now() - retentionDays * 86400000;
      // Device-wide like the setting: an account that has left this device must
      // not keep a recording past the period Settings promises.
      const files = fs.readdirSync(this.audioDir).filter((f) => f.endsWith(".webm"));
      const expiredIds = [];
      let kept = 0;

      for (const file of files) {
        const filePath = path.join(this.audioDir, file);
        try {
          const stats = fs.statSync(filePath);
          if (stats.mtimeMs < cutoffMs) {
            fs.unlinkSync(filePath);
            expiredIds.push(transcriptionIdFromFile(file));
          } else {
            kept++;
          }
        } catch (error) {
          debugLogger.error(
            "Failed to process audio file during cleanup",
            { file, error: error.message },
            "audio-storage"
          );
        }
      }

      if (expiredIds.length > 0 && databaseManager) {
        databaseManager.clearAudioFlags(expiredIds);
      }

      // A recording in progress is being written, so its mtime is never old.
      const meetings = this._deleteMeetingAudioWhere(
        (_file, filePath) =>
          !exceptPaths.includes(filePath) && fs.statSync(filePath).mtimeMs < cutoffMs
      );

      debugLogger.info(
        "Audio cleanup complete",
        {
          deleted: expiredIds.length,
          kept,
          meetingsDeleted: meetings.deleted,
          meetingsKept: meetings.kept,
          retentionDays,
        },
        "audio-storage"
      );
      return {
        deleted: expiredIds.length + meetings.deleted,
        kept: kept + meetings.kept,
        meetingsDeleted: meetings.deleted,
      };
    } catch (error) {
      debugLogger.error("Audio cleanup failed", { error: error.message }, "audio-storage");
      return { deleted: 0, kept: 0 };
    }
  }

  deleteAllAudio({ exceptTranscriptionIds = [] } = {}) {
    const failedIds = new Set();
    let deleted = 0;
    let failed = false;
    try {
      const except = new Set(exceptTranscriptionIds.map(String));
      const files = fs
        .readdirSync(this.audioDir)
        .filter((f) => f.endsWith(".webm") && !except.has(transcriptionIdFromFile(f)));
      for (const file of files) {
        try {
          fs.unlinkSync(path.join(this.audioDir, file));
          deleted++;
        } catch (error) {
          if (error?.code === "ENOENT") continue;
          failed = true;
          failedIds.add(transcriptionIdFromFile(file));
          debugLogger.error(
            "Failed to delete audio file",
            { file, error: error.message },
            "audio-storage"
          );
        }
      }
      debugLogger.info("Audio deletion complete", { count: deleted, failed }, "audio-storage");
    } catch (error) {
      if (error?.code === "ENOENT") {
        return { deleted: 0, failedIds: [], failed: false };
      }
      failed = true;
      debugLogger.error("Failed to delete all audio", { error: error.message }, "audio-storage");
    }
    return { deleted, failedIds: [...failedIds], failed };
  }

  // `exceptMeetingPaths` are a meeting still being recorded, which Clear Audio keeps.
  getStorageUsage({ exceptTranscriptionIds = [], exceptMeetingPaths = [] } = {}) {
    try {
      const except = new Set(exceptTranscriptionIds.map(String));
      const files = fs
        .readdirSync(this.audioDir)
        .filter((f) => f.endsWith(".webm") && !except.has(transcriptionIdFromFile(f)));
      let totalBytes = 0;
      for (const file of files) {
        try {
          const stats = fs.statSync(path.join(this.audioDir, file));
          totalBytes += stats.size;
        } catch {
          // Skip files that can't be stat'd
        }
      }
      const meetingFiles = this._meetingAudioFiles().filter(
        (file) => !exceptMeetingPaths.includes(path.join(this.meetingAudioDir, file))
      );
      for (const file of meetingFiles) {
        try {
          totalBytes += fs.statSync(path.join(this.meetingAudioDir, file)).size;
        } catch {
          // Skip files that can't be stat'd
        }
      }
      return { fileCount: files.length + meetingFiles.length, totalBytes };
    } catch (error) {
      debugLogger.error("Failed to get storage usage", { error: error.message }, "audio-storage");
      return { fileCount: 0, totalBytes: 0 };
    }
  }
}

module.exports = AudioStorageManager;
module.exports.noteIdFromMeetingFile = noteIdFromMeetingFile;
