const assert = require("node:assert/strict");
const test = require("node:test");

const load = () => import("../../src/lib/support.ts");

test("the OS reads the way a person would write it", async () => {
  const { describeOs } = await load();

  assert.equal(
    describeOs({ platform: "darwin", arch: "arm64", osVersion: "26.1" }),
    "macOS 26.1 (arm64)"
  );
  assert.equal(
    describeOs({ platform: "win32", arch: "x64", osVersion: "10.0.26100" }),
    "Windows 10.0.26100 (x64)"
  );
  assert.equal(
    describeOs({ platform: "freebsd", arch: "x64", osVersion: "14" }),
    "freebsd 14 (x64)"
  );
});

test("the fork's bug report form opens with version and OS filled in", async () => {
  const { bugReportUrl } = await load();

  const url = new URL(bugReportUrl({ appVersion: "1.12.3", os: "macOS 26.1 (arm64)" }));
  assert.equal(url.origin + url.pathname, "https://github.com/jozso39/openwhispr-2/issues/new");
  assert.equal(url.searchParams.get("template"), "bug_report.yml");
  assert.equal(url.searchParams.get("version"), "1.12.3");
  assert.equal(url.searchParams.get("os"), "macOS 26.1 (arm64)");
  assert.equal(new URL(bugReportUrl({})).searchParams.has("version"), false);
});

test("the bug report details come from the app and the system", async (t) => {
  const { collectBugReportDetails } = await load();
  const previous = globalThis.window;
  t.after(() => {
    globalThis.window = previous;
  });
  globalThis.window = {
    electronAPI: {
      getAppVersion: async () => ({ version: "1.12.3" }),
      getSystemInfo: () => ({ platform: "darwin", arch: "arm64", osVersion: "26.1" }),
    },
  };
  assert.deepEqual(await collectBugReportDetails(), {
    appVersion: "1.12.3",
    os: "macOS 26.1 (arm64)",
  });
});
