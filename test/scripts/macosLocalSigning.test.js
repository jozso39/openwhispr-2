const test = require("node:test");
const assert = require("node:assert/strict");

const { IDENTITY_NAME, parseIdentityHash } = require("../../scripts/lib/macos-local-signing");

const OURS = "D38307992FBE20EBD62565A38CA103BC2520ACF8";
const OTHER = "0123456789ABCDEF0123456789ABCDEF01234567";

test("finds the local certificate although macOS doesn't trust it", () => {
  const output = `
Policy: Code Signing
  Matching identities
  1) ${OTHER} "Apple Development: someone@example.com (ABCDE12345)"
  2) ${OURS} "${IDENTITY_NAME}" (CSSMERR_TP_NOT_TRUSTED)
     2 identities found

  Valid identities only
     0 valid identities found
`;
  assert.equal(parseIdentityHash(output), OURS);
});

test("doesn't take a certificate with a similar name", () => {
  assert.equal(parseIdentityHash(`  1) ${OTHER} "${IDENTITY_NAME} 2"`), null);
  assert.equal(parseIdentityHash("     0 identities found\n"), null);
});
