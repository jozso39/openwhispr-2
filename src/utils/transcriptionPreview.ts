import { joinTranscriptSegments } from "./transcriptJoiner.js";

/** What a streaming dictation had heard so far, for "View transcript" after an error. */
export function buildLiveTranscriptionPreview(committedText = "", partialText = ""): string {
  // Joined like the transcript itself: Chinese turns stay unspaced while Latin
  // words keep their space (#3196).
  return joinTranscriptSegments([committedText.trim(), partialText.trim()]);
}
