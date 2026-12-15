import type { InferenceMode } from "../types/electron";
import { joinTranscriptSegments } from "./transcriptJoiner.js";

export function supportsLiveTranscriptionPreview(
  mode: InferenceMode,
  selectedCloudModelStreams = false
): boolean {
  return (
    mode === "local" || mode === "openwhispr" || (mode === "providers" && selectedCloudModelStreams)
  );
}

export function buildLiveTranscriptionPreview(committedText = "", partialText = ""): string {
  // The preview runs ahead of the transcript itself, so it joins the same way:
  // Chinese turns stay unspaced while Latin words keep their space (#3196).
  return joinTranscriptSegments([committedText.trim(), partialText.trim()]);
}

export function shouldShowStreamingPreview(
  enabled: boolean,
  cloudTranscriptionMode: string,
  supportsLivePartials = true
): boolean {
  if (!enabled) return false;
  if (cloudTranscriptionMode === "byok") return true;
  return cloudTranscriptionMode === "openwhispr" && supportsLivePartials;
}
