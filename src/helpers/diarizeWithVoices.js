const fs = require("fs");
const debugLogger = require("./debugLogger");
const { normalizeStoredSpeakerCount } = require("./speakerCount");
const {
  resolveClusterThreshold,
  mergeClustersByVoice,
  dropNegligibleClusters,
  isCollapsedDiarization,
  capSpeakerClustersByVoice,
} = require("./diarizationPolicy");
const { PCM16_MONO_16K_BYTES_PER_SECOND } = require("./transcriptionTimeout");
const { MAX_SPEAKER_COUNT } = require("../constants/speakerDetection.json");

// Diarizes one 16 kHz mono WAV holding everyone heard on it (an upload, or one
// side of a saved meeting) and cleans the clusters up by voice. Returns null
// when cancelled.
async function diarizeWithVoices(
  diarizationManager,
  wavPath,
  { numSpeakers = null, threshold = null, signal = null } = {}
) {
  const maxSpeakers = normalizeStoredSpeakerCount(numSpeakers) ?? MAX_SPEAKER_COUNT;
  // Auto-clustering over-splits long single-mic audio at the 0.55
  // default, so the threshold ramps with duration unless pinned.
  const durationSeconds = fs.statSync(wavPath).size / PCM16_MONO_16K_BYTES_PER_SECOND;

  // Always auto-cluster: forcing 2 clusters on #2021's two-person call
  // split short utterances from long ones instead of one speaker from
  // the other, merging both speakers. The requested count is applied
  // as a cap after cleanup instead.
  let segments = await diarizationManager.diarize(wavPath, {
    threshold: resolveClusterThreshold(durationSeconds, threshold),
    signal,
  });
  if (signal?.aborted) return null;
  // A collapsed run's labels are wrong either way: two people under
  // one label, or one person split off into a phantom. With no
  // segments the renderer keeps the plain transcript and shows the
  // diarization warning instead. Judged before phantoms are dropped;
  // a request for one speaker is met by the cap below instead.
  if (maxSpeakers > 1 && isCollapsedDiarization(segments)) {
    debugLogger.warn("Discarding diarization: one cluster holds nearly all speech", {
      durationSeconds,
    });
    segments = [];
  }
  // Raw sherpa output reaching the merge is how a 2-person voice memo
  // surfaced 46 speakers.
  segments = dropNegligibleClusters(segments);
  let centroids = new Map();
  if (new Set(segments.map((s) => s.speaker)).size > 1) {
    const speakerEmbeddings = require("./speakerEmbeddings");
    const similarity = (a, b) => speakerEmbeddings.cosineSimilarity(a, b);
    try {
      centroids = await speakerEmbeddings.extractClusterCentroids(wavPath, segments, { signal });
    } catch (error) {
      debugLogger.warn("Speaker voices unavailable; extra clusters fold into the largest", {
        error: error.message,
      });
    }
    if (signal?.aborted) return null;
    const countedVoices = normalizeStoredSpeakerCount(numSpeakers) ?? 2;
    segments = mergeClustersByVoice(segments, centroids, similarity, countedVoices);
    if (new Set(segments.map((s) => s.speaker)).size > maxSpeakers) {
      segments = capSpeakerClustersByVoice(segments, maxSpeakers, centroids, similarity);
    }
  }
  return { segments, centroids, durationSeconds };
}

module.exports = { diarizeWithVoices };
