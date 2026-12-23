const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const test = require("node:test");

const load = () => import("../../src/components/onboarding/flow.ts");

test("every new user takes the same three steps, with no account step", async () => {
  const { ONBOARDING_ROUTE, getNextOnboardingStep, getPreviousOnboardingStep } = await load();

  assert.deepEqual(ONBOARDING_ROUTE, ["permissions", "dictation-hotkey", "local-setup"]);
  assert.equal(getNextOnboardingStep("permissions"), "dictation-hotkey");
  assert.equal(getNextOnboardingStep("dictation-hotkey"), "local-setup");
  assert.equal(getNextOnboardingStep("local-setup"), null);
  assert.equal(getPreviousOnboardingStep("permissions"), null);
  assert.equal(getPreviousOnboardingStep("dictation-hotkey"), "permissions");
  assert.equal(getPreviousOnboardingStep("local-setup"), "dictation-hotkey");
});

test("each step asks for its window size, local setup a taller one", async () => {
  const { getOnboardingWindowMode } = await load();
  assert.equal(getOnboardingWindowMode("permissions"), "compact");
  assert.equal(getOnboardingWindowMode("dictation-hotkey"), "expanded");
  assert.equal(getOnboardingWindowMode("local-setup"), "local-setup");
});

test("onboarding sizes the window from the current step", () => {
  const source = readFileSync("src/components/OnboardingFlow.tsx", "utf8");
  // The plan placeholder renders on local-setup too, so it gets the same size.
  assert.match(source, /const windowMode = getOnboardingWindowMode\(currentStepId\);/);
  assert.match(source, /setOnboardingWindowMode\?\.\(windowMode\);\s*\}, \[windowMode\]\);/);
});

test("progress counts the steps that draw a footer, once each", async () => {
  const { getOnboardingProgress } = await load();
  // The permissions step renders in a frame with no footer, so it carries no row
  // and must not inflate the total.
  assert.equal(getOnboardingProgress("permissions"), null);
  assert.deepEqual(getOnboardingProgress("dictation-hotkey"), { index: 0, total: 2 });
  assert.deepEqual(getOnboardingProgress("local-setup"), { index: 1, total: 2 });
});

test("a saved session resumes; a malformed or old one starts over", async () => {
  const { createOnboardingSession, parseOnboardingSession } = await load();
  const session = createOnboardingSession();
  assert.equal(session.currentStepId, "permissions");
  assert.deepEqual(parseOnboardingSession(JSON.stringify(session)), session);

  const resumed = {
    ...session,
    currentStepId: "local-setup",
    permissionGuide: "screen-context",
    resume: { dictationHotkeyConfirmed: true },
  };
  assert.deepEqual(parseOnboardingSession(JSON.stringify(resumed)), resumed);

  assert.equal(parseOnboardingSession(null), null);
  assert.equal(parseOnboardingSession("not json"), null);
  assert.equal(parseOnboardingSession('{"version":1,"currentStepId":"permissions"}'), null);
});

test("a session saved on a step that no longer exists starts over", async () => {
  const { createOnboardingSession, parseOnboardingSession } = await load();
  for (const currentStepId of ["auth", "languages", "notes", "setup-choice", "byok-dictation"]) {
    assert.equal(
      parseOnboardingSession(JSON.stringify({ ...createOnboardingSession(), currentStepId })),
      null,
      currentStepId
    );
  }
});

test("a session keeps only the fields this route uses", async () => {
  const { createOnboardingSession, parseOnboardingSession } = await load();
  const session = createOnboardingSession();
  const old = {
    ...session,
    authPath: "account",
    setupMode: "cloud",
    screenContextRequested: "yes",
    permissionGuide: "calendar",
    resume: { dictationHotkeyConfirmed: "yes", auth: { email: "person@example.com" } },
  };
  assert.deepEqual(parseOnboardingSession(JSON.stringify(old)), session);

  const { resume, ...withoutResume } = session;
  assert.deepEqual(parseOnboardingSession(JSON.stringify(withoutResume)).resume, resume);
});

// The permissions step's Enable click must survive the quit-and-reopen macOS
// asks for after granting Screen Recording, or the OS permission lands with
// the Voice Assistant setting still off.
test("a session keeps the screen-context request latch across a relaunch", async () => {
  const { createOnboardingSession, parseOnboardingSession } = await load();
  const session = { ...createOnboardingSession(), screenContextRequested: true };
  assert.equal(parseOnboardingSession(JSON.stringify(session)).screenContextRequested, true);
});

test("the download tray stays quiet only while local setup owns its downloads", async () => {
  const { createOnboardingSession, isDownloadOwningOnboardingStepActive } = await load();
  const on = (currentStepId) =>
    isDownloadOwningOnboardingStepActive(
      JSON.stringify({ ...createOnboardingSession(), currentStepId })
    );

  assert.equal(isDownloadOwningOnboardingStepActive(null), false);
  assert.equal(isDownloadOwningOnboardingStepActive("not json"), false);
  assert.equal(on("local-setup"), true);
  // A completed/cleared session (the post-onboarding state) never suppresses.
  assert.equal(on("permissions"), false);
  assert.equal(on("dictation-hotkey"), false);
});

test("a rotated token keeps a step that owns downloads up through the policy refetch", async () => {
  const { createOnboardingSession, keepsOnboardingStepThroughPolicyRefetch } = await load();
  const session = (currentStepId) =>
    JSON.stringify({ ...createOnboardingSession(), currentStepId });
  const keeps = (overrides) =>
    keepsOnboardingStepThroughPolicyRefetch({
      showOnboarding: true,
      sessionValue: session("local-setup"),
      policyAccountId: "account",
      lastResolvedAccountId: "account",
      ...overrides,
    });

  assert.equal(keeps({}), true);
  assert.equal(
    keeps({ sessionValue: session("dictation-hotkey") }),
    false,
    "nothing to lose elsewhere"
  );
  assert.equal(keeps({ showOnboarding: false }), false);
  assert.equal(keeps({ lastResolvedAccountId: "someone-else" }), false, "another account reloads");
  assert.equal(keeps({ policyAccountId: null, lastResolvedAccountId: null }), false, "suspended");
});
