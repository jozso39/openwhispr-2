import { type DictationTone, type DictationToneStyle, type ToneAppCategory } from "../toneStyle";

// What each tone does. Cleanup wraps it into the exact TONE_INSTRUCTIONS
// sentences of openwhispr-api's lib/prompts.ts (with APP_CATEGORY_INSTRUCTIONS
// and TONE_PRIORITY_INSTRUCTION copied verbatim below), which Cloud cleanup
// appends for the same `tone` and `appCategory`; change both together. The
// chat's writing-style block lists the rules as they are. English in every
// locale, as on the server.
const TONE_RULES: Record<DictationTone, string> = {
  formal:
    "formal and polished. Use complete sentences with standard capitalization and full punctuation, spell out informal contractions where the result still reads as natural written language (in English: I will, do not), but keep a contraction in a question or fixed phrase where spelling it out would be ungrammatical or stilted (in English: Don't you think?, Let's go), and keep any the language's grammar requires, and leave out slang, filler, texting shorthand, emoji and em dashes.",
  casual:
    "casual and friendly, like a quick note to a colleague. Use the language's everyday contractions (in English: I'll, it's, don't) and everyday wording, standard capitalization and light punctuation with no semicolons or em dashes; a final period can be dropped.",
  very_casual:
    'very casual, like texting a friend. Write in all lowercase and keep punctuation light: a question still ends with a question mark, but drop the final period and never use em dashes. Use texting shorthand common in the output language only where it stands for the exact words (in English: "u" for you, "lmk" for let me know).',
  excited:
    "upbeat and enthusiastic. Use standard capitalization and warm, energetic wording, and end positive or friendly sentences with an exclamation mark, without overdoing it. Use commas or periods, never semicolons or em dashes, and no emoji.",
};

const toneInstruction = (tone: DictationTone) =>
  `Apply this tone: ${TONE_RULES[tone]} Restyle only; do not add or remove information.`;

const APP_CATEGORY_INSTRUCTIONS: Partial<Record<ToneAppCategory, string>> = {
  personal: "The text is a personal chat message.",
  work: "The text is a work chat message.",
  email:
    "The text is an email. Keep a dictated greeting, paragraphs and sign-off on their own lines, and never add a greeting or sign-off that was not dictated.",
};

const TONE_PRIORITY_INSTRUCTION =
  "This tone overrides any instruction to keep the speaker's tone, voice, style, wording or formality, and it sets capitalization and punctuation; names, acronyms and dictionary terms keep their exact spelling and capitalization. It never changes meaning or intent. Every other cleanup rule still applies.";

// Appended last, after the language and dictionary suffixes, as the server does.
export function appendToneStyleSuffix(prompt: string, toneStyle?: DictationToneStyle | null) {
  if (!toneStyle) return prompt;
  const instruction = [
    APP_CATEGORY_INSTRUCTIONS[toneStyle.appCategory],
    toneInstruction(toneStyle.tone),
    TONE_PRIORITY_INSTRUCTION,
  ]
    .filter(Boolean)
    .join(" ");
  return `${prompt}\n\n${instruction}`;
}

const WRITING_KINDS: Record<ToneAppCategory, { style: string }> = {
  personal: {
    style: "personal message",
  },
  work: {
    style: "work message",
  },
  email: {
    style: "email",
  },
  other: {
    style: "general writing",
  },
};

// Cleanup's priority sentence keeps these exact under any tone; selection edits
// use the rules without it, so they say it themselves.
const KEEP_NAMES =
  "Names, acronyms and dictionary terms keep their exact spelling and capitalization.";

// IDEs and terminals count as "other", so a rewrite there is often code.
const KEEP_CODE =
  "A tone applies to prose only: code and commands, with their strings and comments, are never restyled.";

// For an in-place edit of selected text: only a rewrite the user asked for
// without a tone takes the style of the app the selection is in.
export function selectionEditToneSentence(toneStyle: DictationToneStyle): string {
  return `If the instruction asks you to rewrite, reword or draft the text and names no tone, write it in the user's ${WRITING_KINDS[toneStyle.appCategory].style} style: ${TONE_RULES[toneStyle.tone]} ${KEEP_NAMES} ${KEEP_CODE}`;
}
