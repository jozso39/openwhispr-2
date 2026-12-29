#!/usr/bin/env node
// Signs the app `npm run pack` just built: with this Mac's own certificate when
// `npm run setup:mac-signing` has made one, otherwise ad hoc (Apple silicon refuses to
// start an app with a broken signature).

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { productName } = require("../electron-builder.json");
const { IDENTITY_NAME, findLocalIdentity } = require("./lib/macos-local-signing");

const OUTPUT_DIRS = ["mac-arm64", "mac", "mac-universal"];

if (process.platform !== "darwin") process.exit(0);

const dist = path.join(__dirname, "..", "dist");
const builtAt = (app) => fs.statSync(path.join(app, "Contents", "Resources", "app.asar")).mtimeMs;
// Only the newest: another architecture's folder can hold an older build, even a release.
const [app] = OUTPUT_DIRS.map((name) => path.join(dist, name, `${productName}.app`))
  .filter(fs.existsSync)
  .sort((a, b) => builtAt(b) - builtAt(a));
if (!app) throw new Error(`sign-macos-app: no ${productName}.app in ${dist}`);

const identity = findLocalIdentity();
for (const args of [
  ["--force", "--deep", "--sign", identity ?? "-", app],
  ["--verify", "--deep", "--strict", app],
]) {
  const { status } = spawnSync("codesign", args, { stdio: "inherit" });
  // Never falls back to ad hoc here: that would quietly cost the app its permissions.
  if (status !== 0) throw new Error(`sign-macos-app: codesign ${args[0]} failed for ${app}`);
}
console.log(
  identity
    ? `Signed with "${IDENTITY_NAME}".`
    : "Signed ad hoc: macOS will ask for Accessibility again after every build. " +
        "Run `npm run setup:mac-signing` once to avoid that."
);
