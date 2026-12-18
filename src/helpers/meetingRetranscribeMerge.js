// Pure rules for re-transcribing a meeting from its saved audio: which live
// rows a re-run replaces, which speaker each new voice is, and what the user
// already decided (names, hand-assigned speakers) that must survive it.
const { transcriptEchoesSystem } = require("./transcriptText");

// A live row near a recording's edges still belongs to it: the file starts at
// the first captured chunk, a row's time can lead or trail it slightly.
const TAKE_EDGE_MS = 2000;
// How much of a voice's speech must lie on an old speaker's rows before the
// voice takes that speaker's id (and so its name).
const MIN_OVERLAP_MS = 1500;
const MIN_OVERLAP_SHARE = 0.25;
// The live speaker bar (liveSpeakerIdPolicy) for "same voice".
const VOICE_MATCH_SIMILARITY = 0.6;
// A hand-assigned row passes its speaker to a new row it mostly covers.
const LOCK_COVER_SHARE = 0.5;
const ECHO_OVERLAP_SHARE = 0.3;
const SECONDS_PER_WORD = 0.4;
const MAX_ROW_SECONDS = 30;
// The person recording: on a call their microphone rows carry no speaker id
// (the transcript shows them as You), as the live rows do.
const SELF = Symbol("self");
// A re-run that hears far less than the live transcript did is kept out: the
// live rows stay for that recording.
const MIN_KEPT_WORD_SHARE = 0.5;
const MIN_WORDS_TO_JUDGE = 20;
// A hand-assigned row splits a turn only where both pieces are long enough to
// transcribe on their own.
const MIN_SPLIT_PIECE_SECONDS = 0.5;
// The post-stop speaker pass saves a session's rows in seconds from that
// session's start; while it records they are epoch ms. A row's time going back
// by more than this starts the next session's rows.
const SESSION_BREAK_SECONDS = 1;
// A session's rows can run a little past its audio.
const SESSION_FIT_SLACK_SECONDS = 5;
// The stored row an epoch-ms copy stands for, and the session start a new row's
// seconds count from.
const STORED = Symbol("storedRow");
const ORIGIN = Symbol("sessionOrigin");

const words = (text) =>
  String(text ?? "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

// Only a speaker the user assigned binds the re-run; labels from diarization or
// a suggestion are what the re-run decides again.
const isUserLocked = (row) =>
  !!row?.speaker &&
  (row.speakerLockSource === "user" ||
    (row.speakerLockSource == null && (row.speakerLocked || row.speakerStatus === "locked")));

const isEpochMs = (value) => Number.isFinite(value) && value > 1e9;

// Runs of rows stored in seconds, one per recording session, in note order.
function secondsRuns(rows) {
  const runs = [];
  let current = null;
  rows.forEach((row, index) => {
    const time = row.timestamp;
    if (!Number.isFinite(time) || isEpochMs(time)) return;
    if (!current || time < current.last - SESSION_BREAK_SECONDS) {
      current = { indexes: [], last: time, max: time };
      runs.push(current);
    }
    current.indexes.push(index);
    current.last = time;
    current.max = Math.max(current.max, time);
  });
  return runs;
}

/**
 * Puts a note's stored rows on one epoch-ms timeline. Rows stored in seconds
 * are matched to the recording sessions they came from, last to last, since
 * retention deletes the oldest audio first; a run longer than a session's audio
 * belongs to an earlier one. Rows no session explains keep no time and are never
 * replaced.
 *
 * @param rows the stored rows
 * @param sessions [{ startedAtMs, durationMs }] every recording session of the note
 * @returns { rows: copies with epoch-ms times, inSeconds: whether the note stores seconds }
 */
function placeOnTimeline(rows, sessions = []) {
  const ordered = [...sessions].sort((a, b) => a.startedAtMs - b.startedAtMs);
  const runs = secondsRuns(rows);
  const originOf = new Map();
  for (let run = runs.length - 1, session = ordered.length - 1; run >= 0 && session >= 0;) {
    const fits = runs[run].max <= ordered[session].durationMs / 1000 + SESSION_FIT_SLACK_SECONDS;
    if (fits) {
      for (const index of runs[run].indexes) originOf.set(index, ordered[session].startedAtMs);
      run -= 1;
    }
    session -= 1;
  }
  const placed = rows.map((row, index) => {
    if (isEpochMs(row.timestamp)) return { ...row, [STORED]: row };
    const origin = originOf.get(index);
    const copy = { ...row, [STORED]: row };
    delete copy.timestamp;
    delete copy.endTimestamp;
    if (origin == null) return copy;
    return {
      ...copy,
      timestamp: origin + row.timestamp * 1000,
      ...(Number.isFinite(row.endTimestamp)
        ? { endTimestamp: origin + row.endTimestamp * 1000 }
        : {}),
    };
  });
  return { rows: placed, inSeconds: runs.length > 0 };
}

// Back to what is stored: an old row as it was, a new row in the note's unit.
function toStored(row, inSeconds) {
  if (row[STORED]) return row[STORED];
  const { [ORIGIN]: origin, ...stored } = row;
  if (!inSeconds) return stored;
  delete stored.recordingStartTimestamp;
  const seconds = (value) => Math.round(value - origin) / 1000;
  return {
    ...stored,
    timestamp: seconds(row.timestamp),
    ...(Number.isFinite(row.endTimestamp) ? { endTimestamp: seconds(row.endTimestamp) } : {}),
  };
}

// Rows in time order; a row with no time stays behind the row before it.
function orderOnTimeline(kept, added = []) {
  let key = -Infinity;
  const entries = kept.map((row, rank) => {
    if (Number.isFinite(row.timestamp)) key = row.timestamp;
    return { row, key, rank };
  });
  added.forEach((row, index) =>
    entries.push({ row, key: row.timestamp, rank: kept.length + index })
  );
  return entries
    .sort((a, b) => (a.key === b.key ? a.rank - b.rank : a.key < b.key ? -1 : 1))
    .map((entry) => entry.row);
}

const overlapMs = (a, b) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

// A stored row's audio in epoch ms: its own range when it has one, else up to
// the next row of its side, capped by how long its words take to say.
// `untilNextRow` runs a row with no end of its own up to the next row of its
// side instead: where the user assigned a speaker, a cut there falls between the
// live pieces, not inside a word.
function rowRanges(rows, { untilNextRow = false } = {}) {
  return rows.map((row, index) => {
    const start = row.timestamp;
    if (!Number.isFinite(start)) return null;
    if (Number.isFinite(row.endTimestamp) && row.endTimestamp > start) {
      return { start, end: row.endTimestamp };
    }
    const spoken = Math.min(
      MAX_ROW_SECONDS,
      Math.max(1, words(row.text).length * SECONDS_PER_WORD)
    );
    let end = start + spoken * 1000;
    for (let i = index + 1; i < rows.length; i += 1) {
      const next = rows[i];
      if (next.source === row.source && Number.isFinite(next.timestamp)) {
        const reachable =
          next.timestamp > start && next.timestamp - start <= MAX_ROW_SECONDS * 1000;
        if (untilNextRow && reachable) end = next.timestamp;
        else if (next.timestamp > start) end = Math.min(end, next.timestamp);
        break;
      }
    }
    return { start, end };
  });
}

function takeWindow(take) {
  return {
    start: take.startedAtMs - TAKE_EDGE_MS,
    end: take.startedAtMs + take.durationMs + TAKE_EDGE_MS,
  };
}

function isInTake(row, take) {
  const window = takeWindow(take);
  return (
    Number.isFinite(row.timestamp) && row.timestamp >= window.start && row.timestamp <= window.end
  );
}

const absoluteTurn = (take, turn) => ({
  ...turn,
  start: take.startedAtMs + turn.start * 1000,
  end: take.startedAtMs + turn.end * 1000,
});

const sourceOf = (channel) => (channel === "system" ? "system" : "mic");

// On a call through speakers the microphone also hears the remote side. A mic
// turn spoken while the system side said the same words is that echo.
function dropMicEchoTurns(turns) {
  const system = turns.filter((turn) => turn.channel === "system" && turn.text);
  return turns.filter((turn) => {
    if (turn.channel !== "mic" || !turn.text) return true;
    const length = Math.max(1, turn.end - turn.start);
    const heard = system
      .filter((s) => overlapMs(turn, s) / length >= ECHO_OVERLAP_SHARE)
      .map((s) => s.text)
      .join(" ");
    return !heard || !transcriptEchoesSystem(turn.text, heard);
  });
}

// A file recorded before its start time was kept is placed from its name (to
// the second); the offset that lines its words up with the live rows wins.
function refineTakeStart(oldRows, turns, approxStartMs, { searchMs = 5000, stepMs = 250 } = {}) {
  const ranges = rowRanges(oldRows);
  const rowWords = oldRows.map((row) => new Set(words(row.text)));
  let best = { offset: 0, score: 0 };
  for (let offset = -searchMs; offset <= searchMs; offset += stepMs) {
    let score = 0;
    for (const turn of turns) {
      const span = {
        start: approxStartMs + offset + turn.start * 1000,
        end: approxStartMs + offset + turn.end * 1000,
      };
      const turnWords = words(turn.text);
      if (turnWords.length === 0) continue;
      oldRows.forEach((row, index) => {
        const range = ranges[index];
        if (!range || row.source !== sourceOf(turn.channel)) return;
        const shared = overlapMs(span, range);
        if (shared <= 0) return;
        const matching = turnWords.filter((word) => rowWords[index].has(word)).length;
        // Time the turn shares with a row that says the same words.
        score += shared * (matching / turnWords.length);
      });
    }
    if (score > best.score || (score === best.score && Math.abs(offset) < Math.abs(best.offset))) {
      best = { offset, score };
    }
  }
  return approxStartMs + best.offset;
}

// The name an old speaker id showed, from the rows that named it.
function namesBySpeaker(rows) {
  const names = new Map();
  for (const row of rows) {
    if (!row.speaker || !row.speakerName || row.speakerIsPlaceholder) continue;
    names.set(row.speaker, {
      speakerName: row.speakerName,
      ...(row.speakerNameFromUser ? { speakerNameFromUser: true } : {}),
    });
  }
  return names;
}

// Assigns every voice (cluster) of one recording a speaker id: the old id its
// speech sat on, else a stored voice of the note, else one this run already
// made for the same voice, else a new id.
function assignTakeSpeakers({
  take,
  turns,
  replaced,
  replacedRanges,
  centroids,
  noteVoices,
  similarity,
  freshVoices,
  nextFreshId,
}) {
  const clusters = new Map();
  for (const turn of turns) {
    if (!turn.cluster) continue;
    const entry = clusters.get(turn.cluster) ?? { channel: turn.channel, total: 0, turns: [] };
    entry.total += turn.end - turn.start;
    entry.turns.push(turn);
    clusters.set(turn.cluster, entry);
  }

  // The id an old row stood for: its speaker, or on a call the person
  // recording for a microphone row with none.
  const keyOf = (row) => {
    if (row.speaker && !row.speakerIsPlaceholder) return row.speaker;
    if (!row.speaker && take.isCall && row.source === "mic") return SELF;
    return null;
  };
  const pairs = [];
  for (const [cluster, entry] of clusters) {
    const bySpeaker = new Map();
    replaced.forEach((row, index) => {
      const range = replacedRanges[index];
      const key = keyOf(row);
      if (!key || !range || row.source !== sourceOf(entry.channel)) return;
      let shared = 0;
      for (const turn of entry.turns) shared += overlapMs(turn, range);
      if (shared > 0) bySpeaker.set(key, (bySpeaker.get(key) ?? 0) + shared);
    });
    for (const [speaker, shared] of bySpeaker) {
      if (shared >= Math.max(MIN_OVERLAP_MS, MIN_OVERLAP_SHARE * entry.total)) {
        pairs.push({ cluster, speaker, shared });
      }
    }
  }
  pairs.sort((a, b) => b.shared - a.shared);

  const assigned = new Map();
  const taken = new Set();
  for (const { cluster, speaker } of pairs) {
    if (assigned.has(cluster) || taken.has(speaker)) continue;
    assigned.set(cluster, speaker);
    taken.add(speaker);
  }

  const voiceOf = (cluster) => centroids?.get?.(cluster) ?? null;
  const bestVoice = (voice, candidates) => {
    let best = null;
    for (const candidate of candidates) {
      const score = similarity(voice, candidate.voice);
      if (score >= VOICE_MATCH_SIMILARITY && (!best || score > best.score)) {
        best = { speakerId: candidate.speakerId, score };
      }
    }
    return best?.speakerId ?? null;
  };

  // Largest first, so a split voice's main part claims the stored match.
  const ordered = [...clusters].sort((a, b) => b[1].total - a[1].total);
  for (const [cluster] of ordered) {
    if (assigned.has(cluster)) continue;
    const voice = voiceOf(cluster);
    if (!voice || typeof similarity !== "function") continue;
    const stored = bestVoice(
      voice,
      (noteVoices ?? []).filter((candidate) => !taken.has(candidate.speakerId))
    );
    if (stored) {
      assigned.set(cluster, stored);
      taken.add(stored);
    }
  }

  // On a call, the microphone's main voice is the person recording, unless an
  // old row already gave it a speaker.
  if (take.isCall && !taken.has(SELF)) {
    const mainMic = ordered.find(
      ([cluster, entry]) => entry.channel === "mic" && !assigned.has(cluster)
    );
    if (mainMic) assigned.set(mainMic[0], SELF);
  }

  for (const [cluster] of ordered) {
    if (assigned.has(cluster)) continue;
    const voice = voiceOf(cluster);
    const earlier =
      voice && typeof similarity === "function"
        ? bestVoice(
            voice,
            freshVoices.filter((candidate) => !taken.has(candidate.speakerId))
          )
        : null;
    const speakerId = earlier ?? nextFreshId();
    assigned.set(cluster, speakerId);
    taken.add(speakerId);
    if (!earlier && voice) freshVoices.push({ speakerId, voice });
  }
  return assigned;
}

/**
 * Builds the note's transcript after a re-run.
 *
 * @param oldRows the note's stored transcript rows, in epoch ms or in seconds from
 *   their session's start (see placeOnTimeline)
 * @param sessions [{ startedAtMs, durationMs }] every recording session of the note
 * @param takes [{ startedAtMs, durationMs, isCall, turns: [{ channel, cluster, start, end, text }] }],
 *   turn times in seconds from the take's start, clusters unique across takes
 * @param centroids Map cluster -> voice (optional)
 * @param noteVoices [{ speakerId, voice }] the note's stored speaker voices
 * @param speakerIndexBase first free number for a new speaker_N id
 * @returns { rows, replacedRows, replacedTimes, skippedTakes, speakerByCluster, newSpeakerIds },
 *   rows and replacedRows as stored, replacedTimes their epoch-ms times
 */
function buildRetranscribedTranscript({
  oldRows: storedRows = [],
  sessions = [],
  takes = [],
  centroids = null,
  noteVoices = [],
  similarity = null,
  speakerIndexBase = 0,
}) {
  const { rows: oldRows, inSeconds } = placeOnTimeline(storedRows, sessions);
  const originOf = (take) =>
    sessions.find(
      (session) =>
        take.startedAtMs >= session.startedAtMs - TAKE_EDGE_MS &&
        take.startedAtMs <= session.startedAtMs + session.durationMs + TAKE_EDGE_MS
    )?.startedAtMs ?? take.startedAtMs;
  // A recording whose re-run heard far less than the live transcript keeps its
  // live rows.
  const skippedTakes = [];
  const usedTakes = takes.filter((take) => {
    const liveWords = oldRows
      .filter((row) => isInTake(row, take))
      .reduce((sum, row) => sum + words(row.text).length, 0);
    const newWords = (take.turns ?? []).reduce((sum, turn) => sum + words(turn.text).length, 0);
    const tooLittle =
      (newWords === 0 && liveWords > 0) ||
      (liveWords >= MIN_WORDS_TO_JUDGE && newWords < liveWords * MIN_KEPT_WORD_SHARE);
    if (tooLittle) skippedTakes.push({ startedAtMs: take.startedAtMs, liveWords, newWords });
    return !tooLittle;
  });

  const replacedSet = new Set(
    oldRows.filter((row) => usedTakes.some((take) => isInTake(row, take)))
  );
  const kept = oldRows.filter((row) => !replacedSet.has(row));
  const replacedRows = oldRows.filter((row) => replacedSet.has(row));
  const replacedRanges = rowRanges(replacedRows);
  const names = namesBySpeaker(oldRows);
  const lockRanges = rowRanges(replacedRows, { untilNextRow: true });
  const lockedRows = replacedRows
    .map((row, index) => ({ row, range: lockRanges[index] }))
    .filter(({ row, range }) => range && isUserLocked(row));

  // Never reuse an id the note's rows still carry.
  let freshIndex = oldRows.reduce((base, row) => {
    const match = /^speaker_(\d+)$/.exec(row.speaker ?? "");
    return match ? Math.max(base, Number(match[1]) + 1) : base;
  }, speakerIndexBase);
  const newSpeakerIds = [];
  const nextFreshId = () => {
    const id = `speaker_${freshIndex}`;
    freshIndex += 1;
    newSpeakerIds.push(id);
    return id;
  };
  const freshVoices = [];
  const appliedLocks = new Set();
  const speakerByCluster = new Map();
  const newRows = [];

  for (const take of usedTakes) {
    const takeRows = replacedRows.filter((row) => isInTake(row, take));
    const recorderName = mostCommon(takeRows.map((row) => row.recorderName));
    const origin = originOf(take);
    const turns = (take.turns ?? [])
      .filter((turn) => String(turn.text ?? "").trim())
      .map((turn) => absoluteTurn(take, turn))
      .sort((a, b) => a.start - b.start);
    const assigned = assignTakeSpeakers({
      take,
      turns,
      replaced: replacedRows,
      replacedRanges,
      centroids,
      noteVoices,
      similarity,
      freshVoices,
      nextFreshId,
    });
    for (const [cluster, speakerId] of assigned) {
      if (speakerId !== SELF) speakerByCluster.set(cluster, speakerId);
    }

    turns.forEach((turn, index) => {
      const source = sourceOf(turn.channel);
      const row = {
        id: `retranscribed-${take.startedAtMs}-${index}`,
        text: String(turn.text).trim(),
        source,
        timestamp: Math.round(turn.start),
        endTimestamp: Math.round(turn.end),
        ...(index === 0 ? { recordingStartTimestamp: take.startedAtMs } : {}),
        ...(recorderName ? { recorderName } : {}),
        [ORIGIN]: origin,
      };
      let speaker = turn.cluster ? assigned.get(turn.cluster) : null;
      if (!speaker && take.isCall && source === "mic") speaker = SELF;
      const length = Math.max(1, turn.end - turn.start);
      const lock = lockedRows
        .filter(({ row: old }) => old.source === source)
        .map((entry) => ({ ...entry, cover: overlapMs(turn, entry.range) / length }))
        .filter(({ cover }) => cover >= LOCK_COVER_SHARE)
        .sort((a, b) => b.cover - a.cover)[0];
      if (lock) {
        applyLock(row, lock.row);
        appliedLocks.add(lock.row);
      } else if (speaker && speaker !== SELF) {
        Object.assign(row, {
          speaker,
          ...(names.get(speaker) ?? {}),
          speakerIsPlaceholder: false,
          speakerStatus: "confirmed",
        });
      }
      newRows.push(row);
    });
  }

  // A lock no single turn took goes to the new row that overlaps it most. When
  // the re-run heard nothing there, the locked live row stays as it was.
  for (const { row: old, range } of lockedRows) {
    if (appliedLocks.has(old)) continue;
    const best = newRows
      .filter((row) => row.source === old.source)
      .map((row) => ({
        row,
        shared: overlapMs({ start: row.timestamp, end: row.endTimestamp }, range),
      }))
      .filter(({ shared }) => shared > 0)
      .sort((a, b) => b.shared - a.shared)[0];
    if (best) applyLock(best.row, old);
    else kept.push(old);
  }

  return {
    rows: orderOnTimeline(kept, newRows).map((row) => toStored(row, inSeconds)),
    replacedRows: replacedRows.map((row) => row[STORED]),
    replacedTimes: replacedRows.map((row) => row.timestamp),
    skippedTakes,
    speakerByCluster,
    newSpeakerIds: newSpeakerIds.filter((id) => newRows.some((row) => row.speaker === id)),
  };
}

// A new row takes the speaker, name and lock of the row the user locked.
function applyLock(row, locked) {
  Object.assign(row, {
    speaker: locked.speaker,
    ...(locked.speakerName ? { speakerName: locked.speakerName } : {}),
    ...(locked.speakerNameFromUser ? { speakerNameFromUser: true } : {}),
    speakerIsPlaceholder: false,
    speakerStatus: "locked",
    speakerLocked: true,
    speakerLockSource: locked.speakerLockSource ?? "user",
  });
}

function mostCommon(values) {
  const counts = new Map();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// Cuts turns (seconds from the recording's start) where a row the user
// assigned by hand begins or ends, so the assigned speaker gets its own piece.
function splitTurnsAtLocks(turns, oldRows, startedAtMs) {
  const ranges = rowRanges(oldRows, { untilNextRow: true });
  const cuts = [];
  oldRows.forEach((row, index) => {
    if (!isUserLocked(row) || !ranges[index]) return;
    cuts.push({
      source: row.source,
      at: [(ranges[index].start - startedAtMs) / 1000, (ranges[index].end - startedAtMs) / 1000],
    });
  });
  const pieces = [];
  for (const turn of turns) {
    const points = cuts
      .filter((cut) => cut.source === sourceOf(turn.channel))
      .flatMap((cut) => cut.at)
      .filter(
        (at) =>
          at - turn.start >= MIN_SPLIT_PIECE_SECONDS && turn.end - at >= MIN_SPLIT_PIECE_SECONDS
      )
      .sort((a, b) => a - b);
    let start = turn.start;
    for (const at of points) {
      if (at - start < MIN_SPLIT_PIECE_SECONDS) continue;
      pieces.push({ ...turn, start, end: at });
      start = at;
    }
    pieces.push({ ...turn, start, end: turn.end });
  }
  return pieces;
}

// The live rows a re-run replaced, kept as stored with their epoch-ms times so
// "Restore live transcript" can put them back. A recording keeps the rows from
// before its first re-run.
function addToLiveBackup(backup, takes, replacedRows, replacedTimes = null) {
  const kept = backup ?? { takes: [], rows: [] };
  const keptTimes = kept.times ?? kept.rows.map((row) => row.timestamp);
  const fresh = takes.filter(
    (take) => !kept.takes.some((saved) => Math.abs(saved.startedAtMs - take.startedAtMs) < 1000)
  );
  if (fresh.length === 0) return kept;
  const times = replacedTimes ?? replacedRows.map((row) => row.timestamp);
  const added = replacedRows
    .map((row, index) => ({ row, time: times[index] }))
    .filter(({ time }) => fresh.some((take) => isInTake({ timestamp: time }, take)));
  return {
    takes: [
      ...kept.takes,
      ...fresh.map(({ startedAtMs, durationMs }) => ({ startedAtMs, durationMs })),
    ],
    rows: [...kept.rows, ...added.map(({ row }) => row)],
    times: [...keptTimes, ...added.map(({ time }) => time)],
  };
}

function restoreLiveRows(currentRows, backup, sessions = []) {
  const takes = backup?.takes ?? [];
  const { rows: placed } = placeOnTimeline(currentRows, sessions);
  const kept = placed.filter((row) => !takes.some((take) => isInTake(row, take)));
  const times = backup?.times ?? [];
  const restored = (backup?.rows ?? []).map((row, index) => ({
    ...row,
    timestamp: times[index] ?? row.timestamp,
    [STORED]: row,
  }));
  return orderOnTimeline(kept, restored).map((row) => row[STORED]);
}

module.exports = {
  addToLiveBackup,
  restoreLiveRows,
  TAKE_EDGE_MS,
  VOICE_MATCH_SIMILARITY,
  buildRetranscribedTranscript,
  dropMicEchoTurns,
  splitTurnsAtLocks,
  refineTakeStart,
  isInTake,
  placeOnTimeline,
};
