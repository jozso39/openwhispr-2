const test = require("node:test");
const assert = require("node:assert/strict");
const { registerUiTranslationBundles } = require("../lib/uiTranslationFixtures");
const { createRendererServer, installBrowserGlobals } = require("./rendererTestHarness");

const snapshot = (overrides = {}) => ({
  success: true,
  status: "unmanaged",
  accountId: null,
  authGeneration: 0,
  revision: 1,
  managed: false,
  policy: null,
  deviceReady: true,
  deviceManaged: false,
  workspaceManaged: false,
  requireSignIn: false,
  localOnly: false,
  ...overrides,
});

async function boot(t, read = async () => snapshot()) {
  let listener;
  installBrowserGlobals(t, {
    window: {
      location: { href: "file:///app/index.html", search: "?panel=true" },
      electronAPI: {
        getEffectivePolicy: read,
        onEffectivePolicyChanged: (callback) => {
          listener = callback;
          return () => {};
        },
        getAppVersion: async () => ({ version: "1.11.1" }),
      },
    },
  });
  const vite = await createRendererServer(t, { cachePrefix: "managed-device-lifecycle-" });
  const { usePolicyStore } = await vite.ssrLoadModule("/stores/policyStore.ts");
  await usePolicyStore.getState().bootstrap();
  return {
    store: usePolicyStore,
    vite,
    emit: async (value) => {
      listener(value);
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

test("device management survives sign-out and an invalid policy recovers without stale errors", async (t) => {
  let current = snapshot({
    status: "error",
    success: false,
    deviceManaged: true,
    managed: true,
    code: "DEVICE_POLICY_INVALID",
  });
  const { store, emit } = await boot(t, async () => current);
  assert.equal(store.getState().status, "error");
  const { defaultDevicePolicy } = require("../../src/helpers/managedDevicePolicy");
  current = snapshot({
    revision: 2,
    status: "managed",
    managed: true,
    deviceManaged: true,
    policy: defaultDevicePolicy(),
    localOnly: true,
  });
  await emit(current);
  assert.equal(store.getState().code, undefined);
  await store.getState().bootstrap();
  assert.equal(store.getState().localOnly, true);
  assert.equal(store.getState().deviceManaged, true);
  await emit(snapshot({ revision: 1 }));
  assert.equal(store.getState().localOnly, true);
});

test("a local-only device refuses sign-in in the user's language", async (t) => {
  const { vite } = await boot(t, async () =>
    snapshot({ status: "managed", managed: true, deviceManaged: true, localOnly: true })
  );
  const { default: i18n } = await vite.ssrLoadModule("/i18n.ts");
  const { signInWithSocial, signInWithSSO } = await vite.ssrLoadModule("/lib/auth.ts");
  registerUiTranslationBundles(i18n, ["es"]);
  await i18n.changeLanguage("es");
  t.after(() => i18n.changeLanguage("en"));
  const message = require("../../src/locales/es/translation.json").auth.errors
    .signInDisabledByDevice;
  assert.equal((await signInWithSocial("google")).error?.message, message);
  assert.equal((await signInWithSSO("ada@example.com")).error?.message, message);
});

test("a failed older read cannot erase a newer device broadcast", async (t) => {
  let rejectRead;
  let reads = 0;
  const { store, emit } = await boot(t, () =>
    ++reads === 1
      ? Promise.resolve(snapshot())
      : new Promise((_resolve, reject) => {
          rejectRead = reject;
        })
  );
  const pending = store.getState().bootstrap();
  await emit(snapshot({ revision: 2, localOnly: true, deviceManaged: true }));
  rejectRead(new Error("Old IPC failed"));
  await pending;
  assert.equal(store.getState().localOnly, true);
  assert.equal(store.getState().status, "unmanaged");
});
