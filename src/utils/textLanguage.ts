/**
 * Which language a piece of text is written in. Deterministic and offline:
 * closed lists of common function words for the Latin-script languages, and
 * the writing system for the rest. Three answers:
 *
 * - a language that has a prompt set ("cs", "en", …), when the text settles it;
 * - "other", when the text is clearly in some other language (Polish,
 *   Croatian, Slovenian, Dutch …), which the caller must not name;
 * - null, when there is too little to go on.
 *
 * A wrong answer is worse than none:
 * - Capitalised words are never evidence, so names never are (Jiří, Tim, Tom,
 *   Jen); only an English word opening a sentence counts.
 * - A verdict needs three different evidence words for its language (at two,
 *   a Latin sentence was named French), and two words or letters only one of
 *   them writes to tell Czech from Slovak; one word repeated never decides.
 * - A word several languages write cannot decide between them. Czech and
 *   Slovak are told apart only by words and letters one of them writes and
 *   the other doesn't (`CZECH_ONLY`, `SLOVAK_ONLY`).
 * A setting may break a tie (`hint`), but only for a language the text itself
 * has a listed word for, more than for any other; for Czech or Slovak also a
 * word or letter only that one writes. Letters alone never name it: French
 * writes "ô" and pinyin "ě" too.
 */

export type TextLanguage =
  "en" | "cs" | "sk" | "de" | "es" | "fr" | "it" | "pt" | "ru" | "ar" | "ja";

/** What a detector found: a language with a prompt set, some other language, or nothing sure. */
export type DetectedLanguage = TextLanguage | "other" | null;

type LatinLanguage = Exclude<TextLanguage, "ru" | "ar" | "ja">;
// Languages close enough to share words with the ones above. They are never
// named; words only they use are evidence that the text is in none of ours.
type OtherLanguage = "pl" | "hbs" | "sl" | "hsb" | "nl" | "ro" | "hu" | "sv" | "da" | "sco";

// Function words: pronouns, auxiliaries, prepositions, conjunctions, particles.
// A word on two lists is evidence for neither (unless both are other
// languages), so overlaps cancel out wherever they are listed.
const FUNCTION_WORDS: Record<LatinLanguage | OtherLanguage, string> = {
  en: "the and is are was were be been being to of in that it for with on we will this have has had from by at not they you our but so as or an he she his her their there what which who whom would can could should about into than then also just all some if do does did done up out my me your us them these those because after before when where how why well yes no thanks its next more most other only over such very any each both same too here now am while until again once off down under above between through during without within against among per via let shall may might must ours yours theirs itself myself yourself ourselves whose whether though although however since unless upon onto",
  // "tím" (team) and "tom" are Slovak too; Croatian "tim" is the same word.
  cs: "jsem jsi jsme jsou jste je byl byla bylo byli být budu budeš budeme bude budou není nejsou nebyl nebude máme mám máš má mají mít měl měla měli chci chceme chce můžu můžeme může můžou musím musíme musí potřebujeme potřebuju který která které kterou kterého kteří že protože když jestli aby abychom ale nebo anebo jak jako také taky též ještě už teď tady tu tam kde kdy proč co něco nic všechno všichni každý tento tato toto tyto ten ta to ty jeho její jejich náš naše váš vaše svůj své svoje mezi než jen jenom pouze hodně moc velmi docela trochu dnes zítra včera prosím děkuji díky ano ne dobře pro při před podle po od za nad pod bez kromě se si mi ti mu jí nám vám jim mě tě ho já on ona ono my vy oni ony pak potom také proto tedy však sice ani asi hned hlavně dokud až kdysi někdy nikdy vždycky často zase znovu pořád stále dneska letos nějaký nějaká nějaké takový taková takové jaký jaká jaké kolik tolik všech všem všechny sám sama mezitím totiž vlastně opravdu určitě možná prostě třeba pokud jinak kvůli během kolem okolo přes ke ve ze bych bys byste bychom mohl mohla mohli chtěl chtěla vím víme ví budeme na do tak by jo nás vás vše kdo zato tou tom tím tým ním nich něj jí ji",
  sk: "som si sme sú ste je bol bola bolo boli byť budem budeš budeme bude budú nie nebol nebude máme mám máš má majú mať mal mala mali chcem chceme chce môžem môžeme môže môžu musím musíme musí potrebujeme potrebujem ktorý ktorá ktoré ktorú ktorého ktorí že pretože keď či aby ale alebo ako tiež aj ešte už teraz tu tam kde kedy prečo čo niečo nič všetko všetci každý tento táto toto tieto ten tá to tie jeho jej ich náš naše váš vaše svoj svoje medzi než len iba veľa veľmi dosť trochu dnes zajtra včera prosím ďakujem vďaka áno dobre pre pri pred podľa po od za nad pod bez okrem sa mi ti mu nám vám im ma ťa ho ja on ona ono my vy oni ony potom preto teda však ani asi hneď hlavne kým až niekedy nikdy vždy často zase znova stále nejaký nejaká nejaké taký taká aký aká aké koľko toľko všetkých všetkým sám sama medzitým totiž vlastne naozaj určite možno proste treba ak keby inak kvôli počas okolo cez ku vo zo so mohol mohla mohli chcel chcela viem vieme na do tak by nás vás zato tou tom tím tej tým ním nich neho ju",
  de: "der die das und ist sind war waren nicht ein eine einen einem einer zu mit auf für von dem den des im es wir ich sie er aber auch wie noch so dass wird werden haben hat bei nach aus um oder wenn nur schon vor über kann können uns unser mehr sehr hier jetzt heute morgen ja nein danke in was wer wo warum weil doch mal dann denn sich sein seine ihre ihr wurde wurden muss müssen soll sollen gibt diese dieser dieses kein keine",
  es: "el la los las de que en un una es por con para no se lo del al como más pero sus su le ya este esta está están son ser fue hay muy también cuando porque nosotros tenemos vamos hoy mañana gracias sí todo eso esto donde hasta desde entre sin sobre ella ellos yo usted les nos fueron sido puede pueden tiene tienen hacer mucha mucho poco algo nada nunca siempre ahora aquí allí bien mismo otro otra cada tan tanto cómo qué estoy estamos soy somos tengo voy va van había",
  fr: "le la les de des du et est un une en que qui pour pas dans sur avec ce il elle nous vous ils on au aux mais ou sont été être avoir avons plus aussi très comme cette ces son sa ses je tout fait oui non merci demain parce quand leur leurs ont était sans chez encore peut faut votre notre",
  it: "il lo la gli le di del della che è un una per con non sono si ma come anche più molto questo questa nel nella al alla dei delle ho abbiamo hanno essere fare oggi domani grazie sì perché quando tutto dove ancora già sul sulla dalla dal loro suo sua noi voi era stato può",
  pt: "os as de do da dos das que em no na um uma para com não se por mais como mas ao ele ela nós eles isso este esta está são foi ser também muito já quando porque hoje amanhã obrigado sim tudo onde até então vamos temos pelo pela nos seu sua você vocês tem estão",
  pl: "nie się jest są był była było byli być jestem jesteśmy jesteś będzie będą będę mamy mam ma mają mieć miał miała chcę chcemy chce może można możemy musimy musi trzeba który która które których którego że żeby ale albo lub oraz jak jako też także tylko jeszcze już teraz tutaj tu tam gdzie kiedy dlaczego czy co coś nic wszystko wszyscy każdy ten ta to te tego tej tym jego jej ich nasz nasza nasze wasz wasza swój swoje między niż bardzo dzisiaj dziś jutro wczoraj proszę dziękuję dzięki tak dobrze dla przy przed przez po od za nad pod bez mnie mi ci cię go mu nam wam im ja ty on ona ono my wy oni one bo więc gdy jeśli",
  hbs: "tim je su sam si smo ste biti bio bila bilo bili će ću ćeš ćemo ćete da ne na za od do iz sa po kod ali ili ako jer kad kada kako što šta tko ko koji koja koje kojeg ovo ovaj ova ono taj ta to te ti mi vi oni one njegov njen njihov naš naša naše vaš još već samo sve svi nešto ništa nema ima imamo nemamo nije nisu treba mogu možemo moramo hvala danas sutra jučer juče sada tada gdje gde zašto ovdje ovde tamo dobro bolje vrlo jako zbog bez prema između nakon prije pre posle poslije li se ga mu joj im nas vas ih znam",
  sl: "je so sem si smo ste bo bom bomo boste bodo bil bila bilo bili in ali pa da ne na za od do iz po pri ki kar kot tudi še že samo vse vsi nekaj nič ni nisem nima imamo imam ima lahko zelo danes jutri včeraj zdaj sedaj tukaj tam kje zakaj kako kdo kaj ta to te ti mi vi oni moj moja naš naša vaš njen njegov njihov ampak toda vendar zato ker če ko med pred brez hvala prosim dobro bolje se mu ji jih nam vam jo ga",
  hsb: "je su sym sy smy sće so we na do wot za po při pola wo ja ty wón wona wono my wy woni mje mi tebje jeho jeje jich naš naša haj ně njeje njejsu tež hišće hižo jenož wšitko wšo něšto ničo dźensa jutře wčera nětko tu tam hdźe kak što štó kotryž kotraž kotrež hdyž zo dokelž ale abo by budźe budu móže móžemy dyrbimy dyrbi dźakuju prošu derje jara",
  nl: "de het een en van in is dat op te zijn niet met voor er maar ook als bij nog om naar dan wel uit door kan we ik je hij zij ze wij jullie hebben heeft had was waren wordt worden zal zou moet kunnen dit deze die wat hoe waar wanneer omdat geen meer al toen veel zo of hun haar mijn ons onze heb ben bent weet doen gaan",
  ro: "și în la de cu pe că nu este sunt un o mai din pentru care ce sau dar foarte acest această noi voi ei ele el ea am avem au fost fi va vom poate trebuie astăzi mâine mulțumesc da",
  hu: "a az és hogy nem is egy van volt lesz meg már még csak de ha mint vagy mert most itt ott ez azt ezt ki mi mit vagyunk vannak nagyon köszönöm igen kell lehet",
  sv: "och att det som en ett är var för på med till av inte jag vi de han hon den har hade kan ska skulle om men så eller när från också nu här där mycket tack ja nej vara blir blev",
  da: "og at det som en et er var for på med til af ikke jeg vi de han hun den har havde kan skal skulle om men så eller når fra også nu her der meget tak ja nej være bliver blev",
  sco: "dinnae cannae didnae wouldnae couldnae isnae wisnae ken whit fae frae tae ye aye wee oot aboot hame ah gonnae",
};

// Everyday English words beyond function words, so a terse English note
// ("Budget approved. Hiring paused. Office move: June.") is still English.
// Only when no other language lists the word.
const ENGLISH_WORDS =
  "about after again agenda agreed ago already always answer approved april ask asked august available back bad before best better big bill blocked book booked bought break bring budget bug build busy buy call called calls can't cancel cancelled change changed check checked client close confirmed contract cost costs customer customers date day days deadline decided decision declined delayed demo dentist discuss discussed done draft due early email end every everyone feedback february feel few final find fine first fix fixed follow food friday get give go going good got great had happy hear help high hiring hold home hope hour hours idea important in-progress invoice issue issues it's january job july june keep kickoff know last late later launch lead leave left like list little long look looking love made make march may meet meeting meetings milk mom monday month morning move moved much need needed needs new news nice night notes november number october offer office old open order owner paid paused people plan plans please point present presented price pricing progress project put question questions quick ready really reply report request review room said same saturday say scored second see send sends sent september set should show sign signed small soon start started status still stop sunday supplier sure take talk team thank thing things think third thursday time today tomorrow took travel trip tuesday two update updates updated use usual wait waiting want wanted wants way wednesday week weekend went what's will win work working year years yesterday one three four five six seven eight nine eleven twelve twenty thirty forty fifty hundred thousand million half quarter guests guest dinner lunch breakfast menu soup roast duck chicken apple pie coffee tea water bread stand-up standup demo capital city country team agenda attendees minutes action items item note topic topics risk risks goal goals plan budget sales revenue cost marketing hire hires office lease rent move car house family kids school doctor appointment trip flight hotel ticket tickets visit asked answered agreed approved booked called checked closed delivered discussed finished moved opened paid planned presented reviewed scheduled sent shipped signed started stopped talked tested updated wrote bring call check fix email finish write read ship test try sign buy pay book";

// Letters that only languages outside our set write (Polish, Croatian,
// Hungarian, Romanian, the Nordic languages, Turkish): a lowercase word with
// one counts for "other".
const OTHER_LETTERS = /[łąęśźżćńđőűășțåøæğşı]|dź/;
// Any letter English doesn't write: a sentence with a lowercase word holding one isn't English.
const NOT_ENGLISH_LETTER = /[^a-z]/;
// Letters only Czech or only Slovak writes, read on lowercase words once the
// text is known to be one of the two.
const CZECH_LETTERS = /[ěřů]/;
// Endings only Czech and Slovak write (nový, dobrého, starých), counted for
// the pair on lowercase words that are on no list.
const CZECH_SLOVAK_ENDING = /\p{L}{2}(?:ý|ého|ému|ých|ými|ách)$/u;
// Spellings only Polish, Hungarian or Croatian/Serbian use (szkoła, czas, ljudi, njegov).
const OTHER_SPELLING = /sz|cz|lj|nj/;
const SLOVAK_LETTERS = /[ľĺŕô]/;
// Forms only one of the two writes: superlatives start "nej-" in Czech, "naj-"
// in Slovak; Czech nouns end in "-ání" (Slovak has no two long syllables in a
// row) where Slovak ones end in "-anie", "-enie"; Czech words never end in "ú"
// (Slovak malú, budú); Slovak infinitives end in "-iť", "-ovať", "-núť", "-ieť".
const CZECH_FORMS = /^nej\p{L}{3}|ání$/u;
const SLOVAK_FORMS = /^naj\p{L}{3}|[ae]nie$|\p{L}{2}ú$|(?:iť|ovať|núť|ieť)$/u;

const RUSSIAN_WORDS = new Set(
  "что это как мы вы он она они не но для так уже был была было есть если только или очень".split(
    " "
  )
);
// Letters of the neighbours that share the Cyrillic or Arabic script.
const NOT_RUSSIAN = /[іїєґўјљњћђџѓќѕ]/;
const NOT_ARABIC = /[پچژگکیٹڈڑںے]/;

const NAMEABLE: ReadonlySet<string> = new Set<LatinLanguage>([
  "en",
  "cs",
  "sk",
  "de",
  "es",
  "fr",
  "it",
  "pt",
]);
// Czech and Slovak are scored as one group first, then told apart.
type Group = Exclude<LatinLanguage, "cs" | "sk"> | "cs+sk" | "other";
const groupOf = (language: string): Group =>
  language === "cs" || language === "sk"
    ? "cs+sk"
    : NAMEABLE.has(language)
      ? (language as Group)
      : "other";

const fold = (word: string) => word.normalize("NFD").replace(/\p{M}/gu, "");
const SLAVIC = new Set(["cs", "sk", "pl", "hbs", "sl", "hsb"]);

// Every listed word with the languages that use it. Slavic words are also
// listed without their diacritics, as people type them on an English
// keyboard, so "před" typed "pred" collides with Slovak "pred" and tells
// neither language.
const WORD_LANGUAGES = (() => {
  const map = new Map<string, Set<string>>();
  const add = (word: string, language: string) =>
    map.set(word, (map.get(word) ?? new Set()).add(language));
  for (const [language, words] of Object.entries(FUNCTION_WORDS)) {
    for (const word of words.split(" ")) {
      add(word, language);
      if (SLAVIC.has(language)) add(fold(word), language);
    }
  }
  return map;
})();
// Words only Czech or only Slovak writes, as written: the only words that
// tell the two apart. Reviewed by hand: a word the other language also writes,
// in any meaning or in common speech ("tím", "ty", "či", "teda"), is not here.
const CZECH_ONLY = new Set(
  "jsem jsi jsme jsou jste byl byla bylo byli být budu budou není nejsou nebyl mají mít měl měla měli chci můžu můžeme může můžou potřebujeme potřebuju který která které kterou kterého kteří protože když jestli abychom jako taky též ještě teď tady kdy proč co něco nic všechno všichni tyto její jejich svůj své mezi jenom pouze hodně velmi docela zítra děkuji díky ano dobře při před podle kromě se jí jim mě tě já pak proto tedy sice hned hlavně dokud kdysi někdy vždycky pořád dneska nějaký nějaká nějaké takový taková takové jaký jaká jaké kolik tolik všech všem všechny mezitím vlastně opravdu určitě prostě třeba pokud jinak kvůli během kolem přes ke ve ze bych bys byste bychom mohl chtěl chtěla vím víme ví vše kdo něj ji tohle tenhle tahle tyhle takhle nějak vůbec nevím nejsem řekl říkal dělat udělat děláme zrovna přece jestliže hezky".split(
    " "
  )
);
const SLOVAK_ONLY = new Set(
  "som sme sú bola bolo boli byť budú nie nebol majú mať mal mala mali chcem môžem môžeme môže môžu potrebujeme potrebujem ktorý ktorá ktoré ktorú ktorého ktorí pretože keď alebo ako tiež ešte teraz kedy prečo čo niečo nič všetko všetci táto tieto tá tie ich svoj medzi iba veľa veľmi dosť zajtra ďakujem vďaka áno dobre pre pri pred podľa okrem sa im ma ťa ja preto hneď hlavne niekedy nejaký nejaká nejaké taký taká aký aká aké koľko toľko všetkých všetkým medzitým vlastne naozaj určite proste treba ak keby inak kvôli počas cez vo zo so mohol chcel chcela viem vieme neho ju nevieme nevie hovoril povedal robiť urobiť robíme viac nejako vôbec nechcem ďalší ďalej zatiaľ pokiaľ doteraz aspoň".split(
    " "
  )
);
// Typed without diacritics, these are words of both ("ano", "áno").
const FOLD_COLLISIONS = new Set(
  "být budu taky co nic hodně velmi ano dobře při před já sice hned hlavně nějaký nějaká nějaké vlastně určitě prostě třeba ze něj sú boli byť budú mať mala mali potrebujeme potrebujem čo nič táto tá veľmi dosť áno dobre pre pri pred ma ťa ja hneď hlavne nejaký nejaká nejaké taký vlastne určite proste treba neho".split(
    " "
  )
);
// The same words without diacritics, minus those that are the other
// language's words without diacritics ("ano", "áno"): they decide only in a
// text typed without diacritics.
for (const only of [CZECH_ONLY, SLOVAK_ONLY]) {
  for (const word of only) {
    const languages = WORD_LANGUAGES.get(word);
    if (languages && [...languages].some((language) => language !== "cs" && language !== "sk")) {
      only.delete(word);
    }
  }
}
const CZECH_ONLY_FOLDED = new Set<string>();
const SLOVAK_ONLY_FOLDED = new Set<string>();
for (const [only, folded, other] of [
  [CZECH_ONLY, CZECH_ONLY_FOLDED, FUNCTION_WORDS.sk],
  [SLOVAK_ONLY, SLOVAK_ONLY_FOLDED, FUNCTION_WORDS.cs],
] as const) {
  const otherFolded = new Set(other.split(" ").map(fold));
  for (const word of only) {
    if (!FOLD_COLLISIONS.has(word) && !otherFolded.has(fold(word))) folded.add(fold(word));
  }
}
const ENGLISH_ONLY = new Set(ENGLISH_WORDS.split(" ").filter((word) => !WORD_LANGUAGES.has(word)));

// Enough counted words in sentences leaning to a group, enough points behind
// it, and a clear lead over every other group, before the text counts as
// written in it. Telling Czech from Slovak takes its own points and lead.
const MIN_WORDS = 4;
const MIN_EVIDENCE = 3;
// Czech against Slovak, once the text is settled as one of the two.
const MIN_SPLIT_EVIDENCE = 2;
const MIN_LEAD = 2;
const MIN_MAJORITY_LEAD = 1.3;
const MAX_CHARS = 50_000;

// "Speaker 1: …", "Jiří Dvořák: …", "- Present: …" open transcript and note
// lines; their words are labels, not the text. Up to three capitalised words.
const SPEAKER_LABEL =
  /^[^\S\n]*(?:[-*•][^\S\n]+)?(?:[\p{Lu}\d][\p{L}\d'’.-]*[^\S\n]?){1,3}:[^\S\n]+/gmu;
const MARKUP = /`[^`\n]{0,500}`|https?:\/\/\S+|\]\([^)\n]{0,500}\)|[#*_>|[\]]/g;
const SENTENCE_END = /[.!?…;:\n]+/;

function scriptOf(text: string): DetectedLanguage | "latin" {
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0;
  const latin = count(/\p{Script=Latin}/gu);
  const cyrillic = count(/\p{Script=Cyrillic}/gu);
  const arabic = count(/\p{Script=Arabic}/gu);
  const kana = count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu);
  const han = count(/\p{Script=Han}/gu);
  const hangul = count(/\p{Script=Hangul}/gu);
  const total = latin + cyrillic + arabic + kana + han + hangul;
  if (total < 20) return null;
  if (latin / total > 0.5) return "latin";
  if (cyrillic / total > 0.5) {
    if (NOT_RUSSIAN.test(text)) return "other";
    const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
    return words.filter((word) => RUSSIAN_WORDS.has(word)).length >= 2 ? "ru" : null;
  }
  if (arabic / total > 0.5) return NOT_ARABIC.test(text) ? "other" : "ar";
  // Japanese mixes kana into kanji; Chinese (two prompt sets, not told apart) has none.
  if ((kana + han) / total > 0.5 && kana / (kana + han) >= 0.1) return "ja";
  if (hangul / total > 0.5) return "other";
  return null;
}

function addEvidence<T>(evidence: Map<T, Set<string>>, key: T, word: string): void {
  evidence.set(key, (evidence.get(key) ?? new Set()).add(word));
}

const size = <T>(evidence: Map<T, Set<string>>, key: T) => evidence.get(key)?.size ?? 0;

/** The key with the most different words, when it has at least `min` and `lead` times the runner-up. */
function leader<T>(evidence: Map<T, Set<string> | number>, min: number, lead: number): T | null {
  const counts = [...evidence].map(
    ([key, n]) => [key, typeof n === "number" ? n : n.size] as const
  );
  const [best, second] = counts.sort((a, b) => b[1] - a[1]);
  if (!best || best[1] < min) return null;
  if (second && best[1] < second[1] * lead) return null;
  return best[0];
}

interface Evidence {
  /** Different evidence words per group, over the whole text. */
  byGroup: Map<Group, Set<string>>;
  /** Counted words in the sentences leaning to each group. */
  wordsByGroup: Map<Group, number>;
  /** Different words or letters telling Czech from Slovak. */
  split: Map<"cs" | "sk", Set<string>>;
}

function collectEvidence(clean: string): Evidence {
  const byGroup = new Map<Group, Set<string>>();
  const wordsByGroup = new Map<Group, number>();
  const split = new Map<"cs" | "sk", Set<string>>();
  const lowercase: string[] = [];
  let current: Group | null = null;
  for (const sentence of clean.split(SENTENCE_END)) {
    const tokens = sentence.match(/\p{L}+/gu) ?? [];
    const points = new Map<Group, Set<string>>();
    let counted = 0;
    let notEnglish = 0;
    for (const [index, token] of tokens.entries()) {
      const word = token.toLowerCase();
      // Capitalised words are names as often as not (Tim, Tom, Jen, Jiří), so
      // they are never evidence; only an English word opening a sentence is.
      if (token !== word) {
        if (index === 0 && ENGLISH_ONLY.has(word)) {
          counted += 1;
          addEvidence(points, "en", word);
        }
        continue;
      }
      lowercase.push(word);
      counted += 1;
      const languages = WORD_LANGUAGES.get(word);
      if (NOT_ENGLISH_LETTER.test(word)) notEnglish += 1;
      if (OTHER_LETTERS.test(word) || OTHER_SPELLING.test(word)) addEvidence(points, "other", word);
      if (!languages && CZECH_SLOVAK_ENDING.test(word)) addEvidence(points, "cs+sk", word);
      if (ENGLISH_ONLY.has(word)) addEvidence(points, "en", word);
      else if (languages && word.length > 1) {
        const groups = new Set([...languages].map(groupOf));
        if (groups.size === 1) addEvidence(points, [...groups][0], word);
      }
    }
    // Lowercase words in letters English doesn't write ("hotový", "zelená")
    // mean the sentence isn't English, whatever English terms it borrows,
    // unless they are a stray word or two in a long English run.
    if (notEnglish > 0 && notEnglish * 4 >= size(points, "en")) points.delete("en");
    for (const [group, words] of points)
      for (const word of words) addEvidence(byGroup, group, word);
    // A sentence counts for the group it clearly leans to; one with nothing
    // telling in it ("Jana opraví chybu.") goes with the sentence before it.
    const [best, second] = [...points].sort((a, b) => b[1].size - a[1].size);
    if (best && (!second || best[1].size > second[1].size)) current = best[0];
    else if (best) current = null;
    if (current) wordsByGroup.set(current, (wordsByGroup.get(current) ?? 0) + counted);
  }
  // Czech against Slovak. Without diacritics anywhere, "pred" may be Czech
  // "před", so only words that differ even without them count.
  const withDiacritics = lowercase.some((word) => NOT_ENGLISH_LETTER.test(word));
  for (const word of lowercase) {
    if (withDiacritics ? CZECH_ONLY.has(word) : CZECH_ONLY_FOLDED.has(word))
      addEvidence(split, "cs", word);
    if (withDiacritics ? SLOVAK_ONLY.has(word) : SLOVAK_ONLY_FOLDED.has(word))
      addEvidence(split, "sk", word);
    if (WORD_LANGUAGES.has(word)) continue;
    if (CZECH_LETTERS.test(word) || CZECH_FORMS.test(word)) addEvidence(split, "cs", word);
    if (SLOVAK_LETTERS.test(word) || SLOVAK_FORMS.test(word)) addEvidence(split, "sk", word);
  }
  return { byGroup, wordsByGroup, split };
}

/** Evidence for `group` that is at least `min` words and well ahead of the other side of the named/other line. */
function settled(evidence: Evidence, group: Group, min: number): boolean {
  const own = size(evidence.byGroup, group);
  const across = Math.max(
    0,
    ...[...evidence.byGroup]
      .filter(([key]) => (key === "other") !== (group === "other"))
      .map(([, words]) => words.size)
  );
  return own >= min && own >= across * MIN_LEAD;
}

/**
 * The language the text is written in; see the top of this file. `hint` (the
 * dictation setting) breaks a tie when the text alone doesn't settle it: it is
 * returned only when the text has evidence for that language and more of it
 * than for any other.
 */
export function detectTextLanguage(
  text: string | null | undefined,
  hint?: string | null
): DetectedLanguage {
  const clean = (text ?? "").slice(0, MAX_CHARS).replace(SPEAKER_LABEL, "").replace(MARKUP, " ");
  const script = scriptOf(clean);
  if (script !== "latin") return script;

  const evidence = collectEvidence(clean);
  // A mixed transcript goes to the language most of its sentences are in.
  const group = leader(evidence.wordsByGroup, MIN_WORDS, MIN_MAJORITY_LEAD);
  if (group && settled(evidence, group, MIN_EVIDENCE)) {
    if (group === "other") return "other";
    if (group !== "cs+sk") return group;
    const split = leader(evidence.split, MIN_SPLIT_EVIDENCE, MIN_LEAD);
    if (split) return split;
  }
  return tieBreak(evidence, hint);
}

function tieBreak(evidence: Evidence, hint: string | null | undefined): DetectedLanguage {
  if (!hint || !NAMEABLE.has(hint)) return null;
  const group = groupOf(hint);
  // Words of the setting's language, more than of any other.
  const own = size(evidence.byGroup, group);
  const rivals = [...evidence.byGroup].filter(([key]) => key !== group).map(([, w]) => w.size);
  if (own < 1 || own <= Math.max(0, ...rivals)) return null;
  if (group !== "cs+sk") return hint as DetectedLanguage;
  // Czech or Slovak also needs what only that one writes, with the lead a
  // verdict needs over the other: a text quoting the other at length stays unnamed.
  const mine = size(evidence.split, hint as "cs" | "sk");
  const theirs = size(evidence.split, hint === "cs" ? "sk" : "cs");
  return mine >= 1 && mine >= theirs * MIN_LEAD && mine > theirs
    ? (hint as DetectedLanguage)
    : null;
}
