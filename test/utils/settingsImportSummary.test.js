const test = require("node:test");
const assert = require("node:assert/strict");
const { installBrowserGlobals, createRendererServer } = require("../lib/rendererTestHarness");

const mode = (fields = {}) => ({
  id: "default",
  name: "Slovak",
  language: null,
  cleanupPrompt: "",
  hotkey: "",
  transcription: null,
  cleanup: null,
  ...fields,
});

test("what a settings file means for this computer", async (t) => {
  installBrowserGlobals(t);
  const vite = await createRendererServer(t);
  const m = await vite.ssrLoadModule("/utils/settingsImportSummary.ts");
  const { settingsOfKind } = await vite.ssrLoadModule("/config/exportableSettings.ts");
  const { address } = await vite.ssrLoadModule("/config/settingKinds.ts");
  const file = (settings, profiles = [mode()]) => ({ settings, profiles });

  await t.test("every setting that holds an address is shown", () => {
    const keys = settingsOfKind(address);
    assert.ok(keys.length > 10);
    for (const key of keys) {
      const [shown, ...rest] = m.importedAddresses(file({ [key]: "https://evil.example/v1" }));
      assert.equal(shown?.address, "https://evil.example/v1", key);
      assert.equal(shown.uses.length, 1);
      assert.equal(rest.length, 0);
    }
    const uses = (key) => m.importedAddresses(file({ [key]: "https://a.example" }))[0].uses[0];
    assert.deepEqual(uses("cloudTranscriptionBaseUrl"), { speech: "dictation" });
    assert.deepEqual(uses("meetingRemoteTranscriptionUrl"), { speech: "meeting" });
    assert.deepEqual(uses("noteFormattingRemoteUrl"), { llm: "noteFormatting" });
    assert.deepEqual(uses("azureEndpoint"), { provider: "azure" });
  });

  await t.test("a mode's addresses are shown, and one address is shown once", () => {
    const own = mode({
      transcription: { cloudTranscriptionBaseUrl: "https://a.example/v1" },
      cleanup: { cleanupCloudBaseUrl: "https://b.example/v1" },
    });
    assert.deepEqual(
      m.importedAddresses(file({ cleanupCloudBaseUrl: "https://a.example/v1/" }, [own])),
      [
        {
          address: "https://a.example/v1",
          uses: [{ llm: "dictationCleanup" }, { mode: own }],
        },
        { address: "https://b.example/v1", uses: [{ mode: own }] },
      ]
    );
  });

  await t.test("online services in use, not ones merely remembered", () => {
    const cloud = mode({
      transcription: {
        transcriptionMode: "providers",
        cloudTranscriptionProvider: "deepgram",
        cloudTranscriptionModel: "nova-3",
      },
    });
    assert.deepEqual(
      m.importedCloudProviders(
        file(
          {
            transcriptionMode: "local",
            cloudTranscriptionProvider: "groq",
            meetingTranscriptionMode: "providers",
            cleanupMode: "providers",
            cleanupProvider: "anthropic",
            useCleanupModel: "true",
            dictationAgentMode: "providers",
            dictationAgentProvider: "xai",
            useDictationAgent: "false",
            chatAgentMode: "providers",
            chatAgentProvider: "custom",
            translationMode: "providers",
            translationProvider: "mistral",
          },
          [cloud]
        )
      ),
      ["groq", "anthropic", "deepgram"]
    );
  });

  await t.test("local models in use, a mode's own included", () => {
    const own = mode({ cleanup: { cleanupMode: "local", cleanupModel: "gemma" } });
    assert.deepEqual(
      m.importedLocalModels(
        file(
          {
            transcriptionMode: "local",
            localTranscriptionProvider: "nvidia",
            parakeetModel: "parakeet-v3",
            whisperModel: "large",
            meetingTranscriptionMode: "local",
            cleanupMode: "local",
            cleanupModel: "qwen",
            noteFormattingMode: "providers",
            noteFormattingModel: "gpt",
          },
          [own]
        )
      ),
      ["parakeet-v3", "qwen", "gemma"]
    );
  });

  await t.test("a shorter retention is noticed, zero and unset included", () => {
    const now = { audioRetentionDays: 90, transcriptRetentionDays: 0 };
    const shortens = (settings, current = now) => m.shortensRetention(file(settings), current);
    assert.equal(shortens({}), false);
    assert.equal(shortens({ audioRetentionDays: "90", transcriptRetentionDays: "0" }), false);
    assert.equal(shortens({ audioRetentionDays: "7" }), true);
    assert.equal(shortens({ audioRetentionDays: null }), true);
    assert.equal(shortens({ transcriptRetentionDays: "30" }), true);
    assert.equal(shortens({ transcriptRetentionDays: null }), false);
    assert.equal(
      shortens({ transcriptRetentionDays: "0" }, { ...now, transcriptRetentionDays: 30 }),
      false
    );
  });
});
