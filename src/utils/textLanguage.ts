/**
 * Which language a piece of text is written in, among the languages that have
 * a prompt set. Deterministic: common function words for the Latin-script
 * languages, letters that only Czech or only Slovak uses, and the writing
 * system for the rest. It answers null whenever the text doesn't settle it
 * (too short, an even mix, a language it can't tell apart from a neighbour),
 * so the caller can fall back to a setting.
 */

export type TextLanguage =
  "en" | "cs" | "sk" | "de" | "es" | "fr" | "it" | "pt" | "ru" | "ar" | "ja";

// Frequent words per language. A word listed for two languages is evidence for
// neither, so overlaps ("to", "na", "de", "no") are listed wherever they are
// common and cancel out. Single letters are never counted.
const FUNCTION_WORDS: Record<Exclude<TextLanguage, "ru" | "ar" | "ja">, string> = {
  en: "the and is are was were be been to of in that it for with on we will this have has had from by at not they you our but so as or an he she his her their there what which who would can could should about into than then also just all some if do up out my me your us them these those because after before when where how well yes no thanks its next",
  cs: "jsem jsme jsou jste je se si na do to ten ta ty že ale nebo jak jako když který která které kterou protože také taky ještě už bude budou bylo byl byla být není nejsou máme mám má mají tak pro při podle před po od za aby abychom co něco všechno tady teď dnes zítra my vy oni jeho její jejich náš naše můžeme musíme potřebujeme dobře ano ne děkuji díky své svůj mezi než jen jenom nový nové další příští by on ona no",
  sk: "som sme sú ste je sa si na do to ten tá tie že ale alebo ako keď ktorý ktorá ktoré ktorú pretože tiež aj ešte už bude budú bolo bol bola byť nie máme mám má majú tak pre pri podľa pred po od za aby čo niečo všetko tu teraz dnes zajtra my vy oni jeho jej ich náš naše môžeme musíme potrebujeme dobre áno ďakujem vďaka svoje svoj medzi než len iba nový nové ďalší ďalej budúci by on ona no so",
  de: "der die das und ist sind war nicht ein eine einen zu mit auf für von dem den des im es wir ich sie er aber auch wie noch so dass wird werden haben hat bei nach aus um oder wenn nur schon vor über kann können uns unser mehr sehr hier jetzt heute morgen ja nein danke in",
  es: "el la los las de que en un una es por con para no se lo del al como más pero sus su le ya este esta está son ser fue hay muy también cuando porque nosotros tenemos vamos hoy mañana gracias sí todo eso esto donde hasta desde",
  fr: "le la les de des du et est un une en que qui pour pas dans sur avec ce il elle nous vous ils on au aux mais ou sont été être avoir avons plus aussi très comme cette ces son sa ses je tout fait oui non merci demain parce quand",
  it: "il lo la gli le di del della che è un una per con non sono si ma come anche più molto questo questa nel nella al alla dei delle ho abbiamo hanno essere fare oggi domani grazie sì perché quando tutto dove ancora già",
  pt: "os as de do da dos das que em no na um uma para com não se por mais como mas ao ele ela nós eles isso este esta está são foi ser também muito já quando porque hoje amanhã obrigado sim tudo onde até então vamos temos",
};

// Czech and Slovak share most of their words, so the text is first matched
// against the pair as one (their function words, or a letter neither English
// nor the Romance languages write), then split by what only one of them has.
const CZECH_SLOVAK_LETTERS = /[čšžťďňěřůľĺŕôý]/;
// Letters only one of them writes, and the commonest endings that differ
// (napojení / napojenie, dokončit / dokončiť).
const OWN_FORMS: Record<"cs" | "sk", RegExp> = {
  cs: /[ěřů]|[ae]ní$/,
  sk: /[ľĺŕôä]|[ae]nie$|.{2}ť$/,
};

const RUSSIAN_WORDS = new Set(
  "что это как мы вы он она они не но для так уже был была было есть если только или очень".split(
    " "
  )
);
// Cyrillic and Arabic letters of the neighbours that share the script.
const NOT_RUSSIAN = /[іїєґўјљњћђџѓќѕ]/;
const NOT_ARABIC = /[پچژگکیٹڈڑںے]/;

const WORD_LANGUAGES = (() => {
  const map = new Map<string, TextLanguage[]>();
  for (const [language, words] of Object.entries(FUNCTION_WORDS)) {
    for (const word of words.split(" ")) {
      map.set(word, [...(map.get(word) ?? []), language as TextLanguage]);
    }
  }
  return map;
})();

// The fewest words in sentences leaning to a language, the fewest function
// words or telling letters behind it, and how far ahead of the next language
// it has to be, before the text counts as written in it.
const MIN_WORDS = 8;
const MIN_POINTS = 4;
const MIN_LEAD = 1.25;
const MIN_CZECH_SLOVAK_POINTS = 2;
const MAX_CHARS = 50_000;

// "Speaker 1: …", "You: …" and other labels open transcript lines; their words
// are the app's, not the speaker's.
const SPEAKER_LABEL = /^[^\S\n]*[^:\n]{1,40}:[^\S\n]+/gm;
const MARKUP = /`[^`]*`|https?:\/\/\S+|\[[^\]]*\]\([^)]*\)|[#*_>|]/g;

function scriptOf(text: string): TextLanguage | null | "latin" {
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0;
  const latin = count(/\p{Script=Latin}/gu);
  const cyrillic = count(/\p{Script=Cyrillic}/gu);
  const arabic = count(/\p{Script=Arabic}/gu);
  const kana = count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu);
  const han = count(/\p{Script=Han}/gu);
  const hangul = count(/\p{Script=Hangul}/gu);
  const total = latin + cyrillic + arabic + kana + han + hangul;
  if (total === 0) return null;
  if (latin / total > 0.5) return "latin";
  if (cyrillic / total > 0.5) {
    if (NOT_RUSSIAN.test(text)) return null;
    const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
    return words.filter((word) => RUSSIAN_WORDS.has(word)).length >= 2 ? "ru" : null;
  }
  if (arabic / total > 0.5) return NOT_ARABIC.test(text) ? null : "ar";
  // Japanese mixes kana into kanji; Chinese (two prompt sets) and Korean have none.
  if ((kana + han) / total > 0.5 && kana / (kana + han) >= 0.1) return "ja";
  return null;
}

type Group = Exclude<TextLanguage, "cs" | "sk"> | "cs+sk";
const groupOf = (language: TextLanguage): Group =>
  language === "cs" || language === "sk" ? "cs+sk" : language;

/** The entry with the most points, if it has enough and leads the next one clearly. */
function winner<T>(points: Map<T, number>, minPoints: number): T | null {
  const [best, second] = [...points].sort((a, b) => b[1] - a[1]);
  if (!best || best[1] < minPoints) return null;
  if (second && best[1] < second[1] * MIN_LEAD) return null;
  return best[0];
}

function addPoints<T>(points: Map<T, number>, key: T, count = 1): void {
  points.set(key, (points.get(key) ?? 0) + count);
}

// A speaker who switches languages usually does it between sentences, so each
// sentence votes for its language with its length in words.
const SENTENCE_END = /[.!?…;\n]+/;

/** The language the text is written in, or null when the text doesn't settle it. */
export function detectTextLanguage(text: string | null | undefined): TextLanguage | null {
  const clean = (text ?? "").slice(0, MAX_CHARS).replace(SPEAKER_LABEL, "").replace(MARKUP, " ");
  const script = scriptOf(clean);
  if (script !== "latin") return script;

  const evidence = new Map<Group, number>();
  const wordsByGroup = new Map<Group, number>();
  const czechOrSlovak = new Map<"cs" | "sk", number>();
  let current: Group | null = null;
  for (const sentence of clean.toLowerCase().split(SENTENCE_END)) {
    const words = sentence.match(/\p{L}+/gu) ?? [];
    const points = new Map<Group, number>();
    for (const word of words) {
      if (word.length < 2) continue;
      const languages = WORD_LANGUAGES.get(word) ?? [];
      const wordGroups = new Set(languages.map(groupOf));
      if (wordGroups.size === 1) addPoints(points, [...wordGroups][0]);
      else if (wordGroups.size === 0 && CZECH_SLOVAK_LETTERS.test(word)) addPoints(points, "cs+sk");

      if (languages.length === 1 && wordGroups.has("cs+sk")) {
        addPoints(czechOrSlovak, languages[0] as "cs" | "sk");
      }
      if (OWN_FORMS.cs.test(word)) addPoints(czechOrSlovak, "cs");
      if (OWN_FORMS.sk.test(word)) addPoints(czechOrSlovak, "sk");
    }
    for (const [group, count] of points) addPoints(evidence, group, count);
    // A sentence counts for a language it clearly leans to; one with nothing
    // telling in it ("Jana opraví chybu.") goes with the sentence before it.
    const [best, second] = [...points].sort((a, b) => b[1] - a[1]);
    if (best && (!second || best[1] > second[1])) current = best[0];
    else if (best) current = null;
    if (current) addPoints(wordsByGroup, current, words.length);
  }

  const group = winner(wordsByGroup, MIN_WORDS);
  if (!group || (evidence.get(group) ?? 0) < MIN_POINTS) return null;
  if (group !== "cs+sk") return group;
  return winner(czechOrSlovak, MIN_CZECH_SLOVAK_POINTS);
}
