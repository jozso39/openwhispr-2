// ESM, shared by the renderer (note attendees) and main (contact search,
// loaded through require(esm)): whether text is an e-mail address a person can
// be found and shown by, with nothing hidden or faked in it.

const RIGHT_TO_LEFT =
  /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

// Combining marks may follow a label's first character: Devanagari, Thai and
// Arabic with harakat spell words with them.
const EMAIL_ADDRESS_PATTERN =
  /^[^\s@<>()[\],;:"]+@(?:[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}-]*[\p{L}\p{N}\p{M}])?\.)+[\p{L}\p{N}-][\p{L}\p{N}\p{M}-]+$/u;

// The To field is the user's only look at the recipient, so nothing may hide
// or fake part of it: control, format, surrogate and default-ignorable
// characters are refused anywhere (a right-to-left override can make evil.io
// read as corp.com; a Hangul filler shows as nothing), and a domain label may
// not mix Latin, Cyrillic, Greek and Armenian, which share look-alike letters
// (cоrp with a Cyrillic о). A label written in one script (münchen, пример) is
// allowed; recipientLabel shows its punycode so a whole-script look-alike
// (аррӏе) stands out.
const IPV4_HOST = /^\d{1,3}(\.\d{1,3}){3}$/;
const HIDDEN_CHARACTER = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}\u{FFFC}]/u;
const COMBINING_MARK = /\p{M}/u;
// Right-to-left letters need no control character to reorder what's next to
// them (RIGHT_TO_LEFT).
const LOOKALIKE_SCRIPTS = [
  /\p{Script=Latin}/u,
  /\p{Script=Cyrillic}/u,
  /\p{Script=Greek}/u,
  /\p{Script=Armenian}/u,
];

function mixesLookalikeScripts(label) {
  return LOOKALIKE_SCRIPTS.filter((script) => script.test(label)).length > 1;
}

// Whether text is right-to-left throughout: with its right-to-left characters
// taken out, only ASCII digits and punctuation are left, which have no
// direction of their own, so it's laid out as one run.
function isRightToLeftThroughout(text) {
  return !/[A-Za-z]|[^\x21-\x7E]/.test(text.split(RIGHT_TO_LEFT).join(""));
}

// The ASCII (punycode) form a mail server routes to, or null when the domain
// has no valid one. The URL API applies the same IDNA mapping in main and in
// the renderer.
function asciiDomain(domain) {
  try {
    return new URL(`http://${domain}`).hostname;
  } catch {
    return null;
  }
}

// A contact lookup resolves a person, not an outgoing To/Cc header. Keep
// those people discoverable even if an email card cannot show their address.
export function isContactEmailAddress(value) {
  if (
    typeof value !== "string" ||
    value.length > 254 ||
    !EMAIL_ADDRESS_PATTERN.test(value) ||
    HIDDEN_CHARACTER.test(value)
  ) {
    return false;
  }
  const [local, domain] = value.split("@");
  // An unquoted local part is a dot-atom: dots only between characters, and
  // no backslash (which only a quoted local part may use). Mail servers
  // refuse anything else.
  if (/^\.|\.$|\.\.|\\/.test(local)) return false;
  // RFC 5321 caps a local part at 64 octets. "=?" in one would be decoded as
  // an encoded word in the To header, showing the recipient something else.
  if (new TextEncoder().encode(local).length > 64 || local.includes("=?")) return false;
  if (domain.split(".").some(mixesLookalikeScripts)) return false;
  const ascii = asciiDomain(domain);
  // The URL parser reads a numeric domain (0x7f.01) as an IPv4 address, so
  // the card would show one domain and the message go to another.
  return ascii !== null && !IPV4_HOST.test(ascii);
}

export function isValidEmailAddress(value) {
  if (!isContactEmailAddress(value)) return false;
  const local = value.slice(0, value.indexOf("@"));
  // A right-to-left character in the local part draws the "@" and what
  // follows it into its run: josh\u05F3@1acme.com is shown as
  // josh1@\u05F3acme.com, and a dir="auto" row reads
  // \u05F3acme.com\u05F3@billing.team from the right, as
  // billing.team@\u05F3acme.com\u05F3. So a local part may have one only in
  // an address that is right-to-left throughout. Even then, a digit or
  // punctuation mark at either end sits at the edge of a left-to-right row,
  // where it reads as part of the other end: 1\u05D3\u05E0\u05D9@x.\u05D9\u05DC
  // and \u05D3\u05E0\u05D9@x.\u05D9\u05DC1 look the same. So such an address
  // starts and ends with a right-to-left letter.
  if (!RIGHT_TO_LEFT.test(local)) return true;
  const characters = [...value];
  // Trailing combining marks (Arabic harakat, Hebrew niqqud) attach to the
  // base letter before them rather than adding an edge glyph of their own.
  let lastBase = characters.length - 1;
  while (lastBase > 0 && COMBINING_MARK.test(characters[lastBase])) lastBase--;
  return (
    isRightToLeftThroughout(value) &&
    isRightToLeftLetter(characters[0]) &&
    isRightToLeftLetter(characters[lastBase])
  );
}

function isRightToLeftLetter(character) {
  return RIGHT_TO_LEFT.test(character) && /\p{L}/u.test(character);
}

// A pasted "Name <address>" keeps only the address inside the brackets, so the
// name can't disguise it. NFC, so a decomposed ü is the same address as ü.
const DISPLAY_NAME_FORM = /^[^<>]*<([^<>]*)>$/;

export function bareEmailAddress(value) {
  const trimmed = value.trim();
  return (trimmed.match(DISPLAY_NAME_FORM)?.[1].trim() ?? trimmed).normalize("NFC");
}

const ADDRESS_SEPARATOR = /[,;،，、\n]/;

/** Addresses typed or pasted as a list: commas, semicolons or line breaks between them. */
export function parseAddressList(text) {
  const parts = text
    .split(ADDRESS_SEPARATOR)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const addresses = [];
  for (let index = 0; index < parts.length; index++) {
    let part = parts[index];
    // Outlook copies "Smith, Bob <bob@acme.com>": a part with no address of
    // its own is the start of the next part's display name.
    if (!/[@<]/.test(part) && parts[index + 1]?.includes("<")) {
      part = `${part} ${parts[++index]}`;
    }
    addresses.push(bareEmailAddress(part));
  }
  return addresses;
}
