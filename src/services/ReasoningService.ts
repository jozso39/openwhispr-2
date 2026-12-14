import {
  resolveInferenceProvider,
  getProviderDisplayName,
  isEnterpriseProvider,
} from "../models/ModelRegistry";
import { BaseReasoningService, ReasoningConfig } from "./BaseReasoningService";
import { withRetry, createApiRetryStrategy, httpError } from "../utils/retry";
import { TOKEN_LIMITS } from "../config/constants";
import { resolveRetiredCloudModel } from "../config/retiredCloudModelPolicy.js";
import logger from "../utils/logger";
import { assertValidCleanupOutput } from "../utils/cleanupOutput";
import { getSettings, isCloudCleanupMode, waitForSecretPublication } from "../stores/settingsStore";
import { wrapCleanupTranscript } from "../config/prompts";
import { stripThinkingTags } from "../helpers/stripThinking.js";
import {
  getLlmRequestTimeoutSeconds,
  llmRequestTimeoutError,
} from "../helpers/llmRequestTimeout.js";
import {
  DICTATION_INFERENCE_SCOPES,
  captureInferenceOwner,
  getManagedScopeResolution,
  refreshEnterpriseIdentityForUse,
} from "../stores/enterpriseIdentityStore";
import type { InferenceScope } from "../config/inferenceScopes";
import { enterpriseProvider } from "./ai/inferenceProviders/enterprise";
import { PROVIDER_REGISTRY, type ProviderContext } from "./ai/inferenceProviders";
import {
  applyChatCompletionsParams,
  emptyResponseError,
  fetchWithParamFallback,
  isTruncatedFinishReason,
  truncatedOutputError,
  type ParamFallbackDetails,
} from "./ai/chatRequestBody";
import {
  abortOnCancel,
  cancelRequest,
  isRequestCancelled,
  requestCancelledError,
  requestSignal,
  trackRequest,
} from "./ai/requestCancellation";
import { openCodeSessionHeaders } from "./ai/openCodeSession";
import { extractApiErrorMessage } from "./ai/apiErrorMessage";
import {
  PROVIDER_ERROR_CODES,
  asProviderError,
  providerError,
  providerHttpError,
  redactProviderBody,
} from "../helpers/providerHttpErrors.js";
import { clearTinfoilClientCache } from "./ai/tinfoilClient";
import {
  assertAgentAllowedByPolicy,
  assertReasoningAllowedByPolicy,
  onPolicyRestriction,
  runningPolicyCheck,
} from "./reasoningPolicy";
import type { InferenceMode } from "../types/electron";

function resolveLlmDispatchMode(
  provider: string,
  config: Pick<ReasoningConfig, "lanUrl">
): InferenceMode {
  if (config.lanUrl || provider === "lan") return "self-hosted";
  if (provider === "openwhispr") return "openwhispr";
  if (provider === "local") return "local";
  if (isEnterpriseProvider(provider)) return "enterprise";
  return "providers";
}

function logParamFallback(logEvent: string) {
  return (details: ParamFallbackDetails) => logger.logReasoning(logEvent, details);
}

class ReasoningService extends BaseReasoningService {
  private activeRequestControllers = new Set<AbortController>();
  private requestCancellationGeneration = 0;

  private readonly providerContext: ProviderContext;

  constructor() {
    super();
    this.providerContext = {
      getApiKey: (provider: string) =>
        this.getApiKey(provider as Parameters<ReasoningService["getApiKey"]>[0]),
      getSystemPrompt: this.getSystemPrompt.bind(this),
      getCustomDictionary: this.getCustomDictionary.bind(this),
      getPreferredLanguage: this.getPreferredLanguage.bind(this),
      getUiLanguage: this.getUiLanguage.bind(this),
      callChatCompletionsApi: this.callChatCompletionsApi.bind(this),
      calculateMaxTokens: this.calculateMaxTokens.bind(this),
    };

    if (typeof window !== "undefined") {
      window.addEventListener("beforeunload", () => this.destroy());
    }
  }

  private hasLanCleanupConfiguration(): boolean {
    const settings = getSettings();
    return settings.cleanupMode === "self-hosted" && !!settings.cleanupRemoteUrl?.trim();
  }

  // Managed enterprise access owns the route. Manual self-hosted and BYOK overrides are
  // dropped so a leftover endpoint or key can never outrank the administrator's provider.
  private async resolveManagedScope<T extends ReasoningConfig, P extends string | undefined>(
    model: string,
    provider: P,
    config: T,
    fallbackScope: InferenceScope
  ): Promise<{ model: string; provider: P; config: T; isManaged: boolean }> {
    const inferenceScope = config.inferenceScope || fallbackScope;
    const sameOwner = captureInferenceOwner(inferenceScope);
    const requestGeneration = this.requestCancellationGeneration;
    await refreshEnterpriseIdentityForUse();
    // A cancel while the identity refreshed comes before any provider registered
    // the request, so it is honored here or the request would still be sent.
    if (
      !sameOwner() ||
      requestGeneration !== this.requestCancellationGeneration ||
      isRequestCancelled(config.requestId)
    )
      throw requestCancelledError();
    const managed = getManagedScopeResolution(inferenceScope, getSettings().enterpriseSetupMode);
    if (managed.kind === "error") {
      throw Object.assign(new Error(managed.message), {
        code: managed.code,
        messageKey: managed.messageKey,
      });
    }
    if (managed.kind !== "managed") {
      return { model, provider, config: { ...config, inferenceScope }, isManaged: false };
    }
    return {
      model: managed.model,
      provider: managed.provider as P,
      config: {
        ...config,
        inferenceScope:
          inferenceScope === "dictationAgentVision" && managed.provider === "anthropic"
            ? "dictationAgent"
            : inferenceScope,
        provider: managed.provider,
        lanUrl: undefined,
        baseUrl: undefined,
        customApiKey: undefined,
      },
      isManaged: true,
    };
  }

  private async getApiKey(
    provider:
      "openai" | "anthropic" | "gemini" | "groq" | "tinfoil" | "custom" | "openrouter" | "corti"
  ): Promise<string> {
    if (provider === "custom") {
      await waitForSecretPublication("cleanupCustomApiKey");
      let customKey = getSettings().cleanupCustomApiKey || "";
      try {
        const published = await window.electronAPI?.getCleanupCustomKey?.();
        if (typeof published === "string") customKey = published;
      } catch (err) {
        logger.logReasoning("CUSTOM_KEY_IPC_FALLBACK", { error: (err as Error)?.message });
      }
      const trimmedKey = customKey.trim();

      logger.logReasoning("CUSTOM_KEY_RETRIEVAL", {
        provider,
        hasKey: !!trimmedKey,
        keyLength: trimmedKey.length,
      });

      return trimmedKey;
    }

    await waitForSecretPublication(`${provider}ApiKey`);
    let apiKey: string | undefined;
    try {
      const keyGetters = {
        openai: () => window.electronAPI.getOpenAIKey(),
        anthropic: () => window.electronAPI.getAnthropicKey(),
        gemini: () => window.electronAPI.getGeminiKey(),
        groq: () => window.electronAPI.getGroqKey(),
        openrouter: () => window.electronAPI.getOpenrouterKey(),
        tinfoil: () => window.electronAPI.getTinfoilKey?.(),
        corti: () => window.electronAPI.getCortiKey?.(),
      };
      apiKey = (await keyGetters[provider]()) ?? undefined;
      logger.logReasoning(`${provider.toUpperCase()}_KEY_FETCHED`, {
        provider,
        hasKey: !!apiKey,
        keyLength: apiKey?.length || 0,
      });
    } catch (error) {
      logger.logReasoning(`${provider.toUpperCase()}_KEY_FETCH_ERROR`, {
        provider,
        error: (error as Error).message,
        stack: (error as Error).stack,
      });
    }

    if (!apiKey) {
      const displayName = getProviderDisplayName(provider);
      const errorMsg = `${displayName} API key not configured`;
      logger.logReasoning(`${provider.toUpperCase()}_KEY_MISSING`, {
        provider,
        error: errorMsg,
      });
      throw providerError(PROVIDER_ERROR_CODES.KEY_MISSING, {
        provider: displayName,
        surface: "llm",
      });
    }

    return apiKey;
  }

  private async callChatCompletionsApi(
    endpoint: string,
    apiKey: string,
    model: string,
    text: string,
    agentName: string | null,
    config: ReasoningConfig,
    providerName: string
  ): Promise<string> {
    // No systemPrompt override means the default cleanup path: a deterministic
    // transform, so zero temperature and a delimited transcript.
    const isCleanup = !config.systemPrompt;
    const systemPrompt = config.systemPrompt || this.getSystemPrompt(agentName, config);
    const userPrompt = isCleanup ? wrapCleanupTranscript(text) : text;

    const messages = [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ];

    const requestBody: any = { model, messages };
    applyChatCompletionsParams(requestBody, {
      model,
      provider: providerName,
      endpoint,
      config,
      maxTokens:
        config.maxTokens ||
        Math.max(
          4096,
          this.calculateMaxTokens(
            text.length,
            TOKEN_LIMITS.MIN_TOKENS,
            TOKEN_LIMITS.MAX_TOKENS,
            TOKEN_LIMITS.TOKEN_MULTIPLIER
          )
        ),
    });

    logger.logReasoning(`${providerName.toUpperCase()}_REQUEST`, {
      endpoint,
      model,
      hasApiKey: !!apiKey,
      requestBody: JSON.stringify(requestBody).substring(0, 200),
    });

    // Minted before the retry loop so every attempt of this call is one conversation.
    const openCodeHeaders = openCodeSessionHeaders(endpoint);

    const errorContext = {
      provider: providerName,
      selfHosted: providerName === "LAN",
      model,
      surface: "llm",
    };

    const requestGeneration = this.requestCancellationGeneration;
    const response = await withRetry(async () => {
      if (requestGeneration !== this.requestCancellationGeneration) {
        throw httpError("Request cancelled", 499);
      }
      const controller = new AbortController();
      this.activeRequestControllers.add(controller);
      const timeoutSeconds = getLlmRequestTimeoutSeconds({ scope: config.inferenceScope });
      const timeoutId = setTimeout(() => controller.abort(), timeoutSeconds * 1000);
      const unlinkCancel = abortOnCancel(config.requestId, controller);
      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          ...openCodeHeaders,
        };
        if (apiKey) {
          headers["Authorization"] = `Bearer ${apiKey}`;
        }

        const res = await fetchWithParamFallback(
          endpoint,
          () =>
            fetch(endpoint, {
              method: "POST",
              headers,
              body: JSON.stringify(requestBody),
              signal: controller.signal,
            }),
          requestBody,
          logParamFallback(`${providerName.toUpperCase()}_PARAM_FALLBACK`)
        );

        if (!res.ok) {
          const errorText = await res.text();
          let errorData: any = { error: res.statusText };

          try {
            errorData = JSON.parse(errorText);
          } catch {
            errorData = { error: errorText || res.statusText };
          }

          // Providers echo the rejected key back, so every logged field is redacted.
          logger.logReasoning(`${providerName.toUpperCase()}_API_ERROR_DETAIL`, {
            status: res.status,
            statusText: res.statusText,
            error: redactProviderBody(errorData),
            errorMessage: redactProviderBody(
              extractApiErrorMessage(errorData, `${providerName} API error: ${res.status}`)
            ),
            fullResponse: redactProviderBody(errorText),
          });
          throw providerHttpError({
            ...errorContext,
            status: res.status,
            body: errorText,
            headers: res.headers,
          });
        }

        const jsonResponse = await res.json();

        logger.logReasoning(`${providerName.toUpperCase()}_RAW_RESPONSE`, {
          hasResponse: !!jsonResponse,
          responseKeys: jsonResponse ? Object.keys(jsonResponse) : [],
          hasChoices: !!jsonResponse?.choices,
          choicesLength: jsonResponse?.choices?.length || 0,
          fullResponse: JSON.stringify(jsonResponse).substring(0, 500),
        });

        return jsonResponse;
      } catch (error) {
        if ((error as Error).name === "AbortError") {
          if (requestGeneration !== this.requestCancellationGeneration) {
            throw httpError("Request cancelled", 499);
          }
          if (isRequestCancelled(config.requestId)) throw requestCancelledError();
          throw llmRequestTimeoutError(timeoutSeconds);
        }
        throw error;
      } finally {
        clearTimeout(timeoutId);
        unlinkCancel();
        this.activeRequestControllers.delete(controller);
      }
    }, createApiRetryStrategy()).catch((error) => {
      // Classified only once it has left withRetry, so the deadline is still
      // attempted exactly once.
      throw asProviderError(error, errorContext);
    });

    if (!response.choices || !response.choices[0]) {
      logger.logReasoning(`${providerName.toUpperCase()}_RESPONSE_ERROR`, {
        model,
        response: JSON.stringify(response).substring(0, 500),
        hasChoices: !!response.choices,
        choicesCount: response.choices?.length || 0,
      });
      throw new Error(`Invalid response structure from ${providerName} API`);
    }

    const choice = response.choices[0];
    if (config.requireCompleteOutput && isTruncatedFinishReason(choice?.finish_reason)) {
      throw truncatedOutputError();
    }
    // Reasoning models leak <think> blocks into non-streamed output; strip them
    // unless the user explicitly enabled thinking (same default as streaming).
    const rawContent = choice.message?.content?.trim() || "";
    const responseText =
      config.disableThinking !== false ? stripThinkingTags(rawContent) : rawContent;

    if (!responseText) {
      logger.logReasoning(`${providerName.toUpperCase()}_EMPTY_RESPONSE`, {
        model,
        finishReason: choice.finish_reason,
        hasMessage: !!choice.message,
        response: JSON.stringify(choice).substring(0, 500),
      });
      throw (
        emptyResponseError(providerName, config, isTruncatedFinishReason(choice.finish_reason)) ??
        new Error(`${providerName} returned empty response`)
      );
    }

    logger.logReasoning(`${providerName.toUpperCase()}_RESPONSE`, {
      model,
      responseLength: responseText.length,
      tokensUsed: response.usage?.total_tokens || 0,
      success: true,
    });

    return responseText;
  }

  async processText(
    text: string,
    model: string = "",
    agentName: string | null = null,
    config: ReasoningConfig = {},
    onScriptHandled?: () => void
  ): Promise<string> {
    const managed = await this.resolveManagedScope(
      model,
      config.provider,
      config,
      "dictationCleanup"
    );
    ({ model, config } = managed);
    const trimmedModel = model?.trim?.() || "";
    const settings = getSettings();
    const validateCleanup =
      config.inferenceScope === "dictationCleanup" &&
      !config.systemPrompt &&
      !config.requiresAgent &&
      !(config.cleanupPrompt ?? settings.customPrompts.cleanup);
    const isImplicitCleanup =
      config.provider === undefined && config.baseUrl === undefined && config.lanUrl === undefined;
    const implicitProvider =
      settings.cleanupMode === "openwhispr"
        ? "openwhispr"
        : settings.cleanupMode === "self-hosted"
          ? "lan"
          : settings.cleanupProvider || undefined;
    const isImplicitCustomCleanup =
      isImplicitCleanup && settings.cleanupMode === "providers" && implicitProvider === "custom";
    const dispatchConfig: ReasoningConfig = isImplicitCleanup
      ? {
          ...config,
          provider: implicitProvider,
          baseUrl: isImplicitCustomCleanup ? settings.cleanupCloudBaseUrl : undefined,
          customApiKey: config.customApiKey,
        }
      : config;
    const isLanCleanup = !!dispatchConfig.lanUrl || dispatchConfig.provider === "lan";
    const providerId = isLanCleanup
      ? "lan"
      : resolveInferenceProvider(dispatchConfig.provider, trimmedModel);
    if (!providerId) {
      throw new Error("No reasoning provider selected");
    }
    const assertAllowed = () => {
      if (dispatchConfig.requiresAgent) assertAgentAllowedByPolicy();
      assertReasoningAllowedByPolicy(
        providerId,
        managed.isManaged ? "enterprise" : resolveLlmDispatchMode(providerId, dispatchConfig),
        trimmedModel
      );
    };
    assertAllowed();

    if (!trimmedModel && providerId !== "openwhispr" && providerId !== "lan") {
      throw new Error("No reasoning model selected");
    }

    logger.logReasoning("PROVIDER_SELECTION", {
      provider: providerId,
      model: trimmedModel,
      agentName,
      isLanCleanup,
      textLength: text.length,
    });

    const handler = managed.isManaged ? enterpriseProvider : PROVIDER_REGISTRY[providerId];
    if (!handler) {
      throw new Error(`Unsupported reasoning provider: ${providerId}`);
    }

    const startTime = Date.now();
    const requestId = dispatchConfig.requestId ?? crypto.randomUUID();
    const release = requestSignal(requestId) ? () => {} : trackRequest(requestId);
    const assertStillAllowed = runningPolicyCheck(assertAllowed);
    const unsubscribe = onPolicyRestriction(assertStillAllowed, () => cancelRequest(requestId));
    try {
      let cleanupApplied = providerId !== "openwhispr";
      const result = await handler.call({
        text,
        // A saved selection the catalog has retired must not reach the provider.
        model: managed.isManaged
          ? trimmedModel
          : resolveRetiredCloudModel(providerId, trimmedModel),
        agentName,
        config: { ...dispatchConfig, requestId },
        ctx: this.providerContext,
        onManagedCleanupApplied: () => {
          cleanupApplied = true;
        },
      });
      assertStillAllowed();
      if (isRequestCancelled(requestId)) throw requestCancelledError();
      if (validateCleanup) assertValidCleanupOutput(text, result);
      if (dispatchConfig.cleanupScript && cleanupApplied && result.trim()) onScriptHandled?.();

      logger.logReasoning("PROVIDER_SUCCESS", {
        provider: providerId,
        model: trimmedModel,
        processingTimeMs: Date.now() - startTime,
        resultLength: result.length,
      });

      return result;
    } catch (error) {
      logger.logReasoning("PROVIDER_ERROR", {
        provider: providerId,
        model: trimmedModel,
        error: (error as Error).message,
      });
      throw error;
    } finally {
      unsubscribe();
      release();
    }
  }

  /**
   * Aborts everything in flight in this renderer: every single-shot request
   * (cleanup, selection edit, titles) and the cloud-reason IPC jobs. Used by
   * the dictation cancel path.
   */
  cancelAllRequests(): void {
    this.requestCancellationGeneration += 1;
    for (const controller of this.activeRequestControllers) controller.abort();
    this.activeRequestControllers.clear();
    if (typeof window !== "undefined") {
      window.electronAPI?.cancelCloudReason?.();
      window.electronAPI?.cancelEnterpriseReasoning?.();
    }
  }

  async isAvailable(): Promise<boolean> {
    try {
      const settings = getSettings();
      // Mirrors processText's precedence: managed access on any dictation scope
      // (cleanup, agent, or translation) outranks manual routes.
      const managedResolutions = DICTATION_INFERENCE_SCOPES.map((scope) =>
        getManagedScopeResolution(scope, settings.enterpriseSetupMode)
      );
      // A held managed scope still runs its route, which reports the policy
      // message: a command is never pasted as text, nor cleanup/translation skipped silently.
      if (managedResolutions.some((managed) => managed.kind === "error")) return true;
      if (managedResolutions.some((managed) => managed.kind === "managed")) {
        logger.logReasoning("API_KEY_CHECK", { managedEnterprise: true });
        return true;
      }

      if (isCloudCleanupMode()) {
        logger.logReasoning("API_KEY_CHECK", { cloudCleanupMode: true });
        return true;
      }

      if (this.hasLanCleanupConfiguration()) {
        logger.logReasoning("API_KEY_CHECK", { lanCleanup: true });
        return true;
      }

      if (settings.cleanupProvider === "custom" && settings.cleanupCloudBaseUrl?.trim()) {
        logger.logReasoning("API_KEY_CHECK", {
          customProvider: true,
          hasCustomEndpoint: true,
        });
        return true;
      }

      // Enterprise providers: detect credentials by provider, short-circuit.
      // Runtime auth errors (expired SSO, missing ADC) surface via
      // mapEnterpriseError with actionable remediation copy.
      if (settings.cleanupProvider === "bedrock") {
        const hasBedrockCreds =
          !!settings.bedrockProfile?.trim() ||
          (!!settings.bedrockAccessKeyId?.trim() && !!settings.bedrockSecretAccessKey?.trim());
        logger.logReasoning("API_KEY_CHECK", { bedrock: true, hasBedrockCreds });
        if (hasBedrockCreds) return true;
      }
      if (settings.cleanupProvider === "azure") {
        const hasAzureCreds = !!settings.azureApiKey?.trim() && !!settings.azureEndpoint?.trim();
        logger.logReasoning("API_KEY_CHECK", { azure: true, hasAzureCreds });
        if (hasAzureCreds) return true;
      }
      if (settings.cleanupProvider === "vertex") {
        const hasVertexCreds = !!settings.vertexApiKey?.trim() || !!settings.vertexProject?.trim();
        logger.logReasoning("API_KEY_CHECK", { vertex: true, hasVertexCreds });
        if (hasVertexCreds) return true;
      }

      await Promise.allSettled([
        waitForSecretPublication("openaiApiKey"),
        waitForSecretPublication("anthropicApiKey"),
        waitForSecretPublication("geminiApiKey"),
        waitForSecretPublication("groqApiKey"),
        waitForSecretPublication("openrouterApiKey"),
        waitForSecretPublication("tinfoilApiKey"),
        waitForSecretPublication("cortiApiKey"),
      ]);
      const openaiKey = await window.electronAPI?.getOpenAIKey?.();
      const anthropicKey = await window.electronAPI?.getAnthropicKey?.();
      const geminiKey = await window.electronAPI?.getGeminiKey?.();
      const groqKey = await window.electronAPI?.getGroqKey?.();
      const openrouterKey = await window.electronAPI?.getOpenrouterKey?.();
      const tinfoilKey = await window.electronAPI?.getTinfoilKey?.();
      const cortiKey = await window.electronAPI?.getCortiKey?.();
      const localAvailable = await window.electronAPI?.checkLocalReasoningAvailable?.();

      logger.logReasoning("API_KEY_CHECK", {
        hasOpenAI: !!openaiKey,
        hasAnthropic: !!anthropicKey,
        hasGemini: !!geminiKey,
        hasGroq: !!groqKey,
        hasOpenrouter: !!openrouterKey,
        hasTinfoil: !!tinfoilKey,
        hasCorti: !!cortiKey,
        hasLocal: !!localAvailable,
      });

      return !!(
        openaiKey ||
        anthropicKey ||
        geminiKey ||
        groqKey ||
        openrouterKey ||
        tinfoilKey ||
        cortiKey ||
        localAvailable
      );
    } catch (error) {
      logger.logReasoning("API_KEY_CHECK_ERROR", {
        error: (error as Error).message,
        stack: (error as Error).stack,
        name: (error as Error).name,
      });
      return false;
    }
  }

  clearApiKeyCache(): void {
    clearTinfoilClientCache();
    logger.logReasoning("API_KEY_CACHE_CLEARED", { provider: "tinfoil" });
  }

  destroy(): void {
    this.cancelAllRequests();
  }
}

export default new ReasoningService();
