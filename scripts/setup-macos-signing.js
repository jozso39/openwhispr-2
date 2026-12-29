#!/usr/bin/env node
// Creates this Mac's own code signing certificate in the login keychain, once.
//
// macOS ties permissions such as Accessibility to an app's signature. An ad-hoc signature
// is different for every build, so each rebuild lost them. Builds signed with the same
// certificate count as the same app. The key can't be exported and stays on this Mac.

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { IDENTITY_NAME, findLocalIdentity } = require("./lib/macos-local-signing");

// macOS's own: the keychain can't read what a newer OpenSSL from Homebrew exports.
const OPENSSL = "/usr/bin/openssl";
const VALID_DAYS = "7300";

const CERTIFICATE_CONFIG = `[req]
distinguished_name = subject
x509_extensions = extensions
prompt = no
[subject]
CN = ${IDENTITY_NAME}
[extensions]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
`;

function createIdentity() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-signing-")); // 0700
  const file = (name) => path.join(directory, name);
  // Known to this process only, so files an interrupted run leaves behind are of no use.
  const password = crypto.randomBytes(16).toString("hex");
  const run = (command, args) => {
    const env = { ...process.env, SIGNING_PASSWORD: password };
    const { status, stderr } = spawnSync(command, args, { env, encoding: "utf8" });
    // Names the step only: the arguments can hold the password.
    if (status !== 0) throw new Error(`${path.basename(command)} ${args[0]} failed: ${stderr}`);
  };
  try {
    fs.writeFileSync(file("config"), CERTIFICATE_CONFIG);
    // prettier-ignore
    run(OPENSSL, [
      "req", "-x509", "-newkey", "rsa:2048", "-sha256", "-days", VALID_DAYS,
      "-config", file("config"), "-keyout", file("key.pem"), "-out", file("cert.pem"),
      "-passout", "env:SIGNING_PASSWORD",
    ]);
    // prettier-ignore
    run(OPENSSL, [
      "pkcs12", "-export", "-inkey", file("key.pem"), "-in", file("cert.pem"),
      "-out", file("identity.p12"),
      "-passin", "env:SIGNING_PASSWORD", "-passout", "env:SIGNING_PASSWORD",
    ]);
    // Only codesign may use the key, and it can't be exported again (-x).
    // prettier-ignore
    run("security", [
      "import", file("identity.p12"), "-P", password, "-T", "/usr/bin/codesign", "-x",
    ]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

if (process.platform !== "darwin") {
  console.log("setup-macos-signing: not macOS, nothing to do");
  process.exit(0);
}

// A second certificate would make macOS see a different app again.
if (findLocalIdentity()) {
  console.log(`"${IDENTITY_NAME}" is already in your keychain; nothing to do.`);
  process.exit(0);
}

createIdentity();
if (!findLocalIdentity()) throw new Error(`"${IDENTITY_NAME}" didn't reach the keychain`);
console.log(`Created "${IDENTITY_NAME}" in your login keychain.
Run \`npm run pack\`. When macOS asks whether codesign may use the key, enter your Mac
password and choose Always Allow.`);
