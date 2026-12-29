const { spawnSync } = require("child_process");

const IDENTITY_NAME = "OpenWhispr+ Local Signing";

/** SHA-1 of the named identity in `security find-identity` output, or null. */
function parseIdentityHash(output, name = IDENTITY_NAME) {
  for (const line of output.split("\n")) {
    const match = line.match(/^\s*\d+\) ([0-9A-F]{40}) "(.*)"/);
    if (match && match[2] === name) return match[1];
  }
  return null;
}

/** The local signing identity in this Mac's keychain, or null when it isn't set up. */
function findLocalIdentity() {
  // Without -v: a self-signed certificate is never "valid" here, but codesign accepts it.
  const result = spawnSync("security", ["find-identity", "-p", "codesigning"], {
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`security find-identity failed: ${result.stderr}`);
  return parseIdentityHash(result.stdout);
}

module.exports = { IDENTITY_NAME, findLocalIdentity, parseIdentityHash };
