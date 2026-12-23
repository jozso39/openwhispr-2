import { registryData } from "./registryData.js";

/** The display name of a local speech or language model, or its id when it isn't known. */
export function localModelName(modelId: string): string {
  const model =
    registryData.localProviders
      .flatMap((provider) => provider.models)
      .find((entry) => entry.id === modelId) ??
    registryData.whisperModels[modelId] ??
    registryData.parakeetModels[modelId];
  return model?.name ?? modelId;
}
