/**
 * Which language a piece of text is written in. Deterministic and offline:
 * closed lists of common function words for the Latin-script languages, and
 * the writing system for the rest. Three answers:
 *
 * - a language that has a prompt set ("cs", "en", …), when the text settles it;
 * - "other", when the text is clearly in some other language (Polish,
 *   Croatian, Slovenian, Dutch …), which the caller must not name;
 * - null, when there is too little to go on, so the caller falls back to a setting.
 *
 * A wrong answer is worse than none. Names and other words on no list are
 * never evidence: a note listing Jiří Dvořák and Kateřina Šťastná is English
 * when its other words are English. Letters only count on lowercase words
 * (names are capitalised), and the letters that tell Czech from Slovak only
 * once function words have put the text in that pair.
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
  cs: "jsem jsi jsme jsou jste je byl byla bylo byli být budu budeš budeme bude budou není nejsou nebyl nebude máme mám máš má mají mít měl měla měli chci chceme chce můžu můžeme může můžou musím musíme musí potřebujeme potřebuju který která které kterou kterého kteří že protože když jestli aby abychom ale nebo anebo jak jako také taky též ještě už teď tady tu tam kde kdy proč co něco nic všechno všichni každý tento tato toto tyto ten ta to ty jeho její jejich náš naše váš vaše svůj své svoje mezi než jen jenom pouze hodně moc velmi docela trochu dnes zítra včera prosím děkuji díky ano ne dobře pro při před podle po od za nad pod bez kromě se si mi ti mu jí nám vám jim mě tě ho já on ona ono my vy oni ony pak potom také proto tedy však sice ani asi hned hlavně dokud až kdysi někdy nikdy vždycky často zase znovu pořád stále dneska letos nějaký nějaká nějaké takový taková takové jaký jaká jaké kolik tolik všech všem všechny sám sama mezitím totiž vlastně opravdu určitě možná prostě třeba pokud jinak kvůli během kolem okolo přes ke ve ze bych bys byste bychom mohl mohla mohli chtěl chtěla vím víme ví budeme na do tak by jo nás vás vše kdo zato tou tom tím tým ním nich něj jí ji",
  sk: "som si sme sú ste je bol bola bolo boli byť budem budeš budeme bude budú nie nebol nebude máme mám máš má majú mať mal mala mali chcem chceme chce môžem môžeme môže môžu musím musíme musí potrebujeme potrebujem ktorý ktorá ktoré ktorú ktorého ktorí že pretože keď či aby ale alebo ako tiež aj ešte už teraz tu tam kde kedy prečo čo niečo nič všetko všetci každý tento táto toto tieto ten tá to tie jeho jej ich náš naše váš vaše svoj svoje medzi než len iba veľa veľmi dosť trochu dnes zajtra včera prosím ďakujem vďaka áno dobre pre pri pred podľa po od za nad pod bez okrem sa mi ti mu nám vám im ma ťa ho ja on ona ono my vy oni ony potom preto teda však ani asi hneď hlavne kým až niekedy nikdy vždy často zase znova stále nejaký nejaká nejaké taký taká aký aká aké koľko toľko všetkých všetkým sám sama medzitým totiž vlastne naozaj určite možno proste treba ak keby inak kvôli počas okolo cez ku vo zo so mohol mohla mohli chcel chcela viem vieme na do tak by nás vás zato tou tom tej tým ním nich neho ju",
  de: "der die das und ist sind war waren nicht ein eine einen einem einer zu mit auf für von dem den des im es wir ich sie er aber auch wie noch so dass wird werden haben hat bei nach aus um oder wenn nur schon vor über kann können uns unser mehr sehr hier jetzt heute morgen ja nein danke in was wer wo warum weil doch mal dann denn sich sein seine ihre ihr wurde wurden muss müssen soll sollen gibt diese dieser dieses kein keine",
  es: "el la los las de que en un una es por con para no se lo del al como más pero sus su le ya este esta está están son ser fue hay muy también cuando porque nosotros tenemos vamos hoy mañana gracias sí todo eso esto donde hasta desde entre sin sobre ella ellos yo usted les nos fueron sido puede pueden tiene tienen hacer mucha mucho poco algo nada nunca siempre ahora aquí allí bien mismo otro otra cada tan tanto cómo qué estoy estamos soy somos tengo voy va van había",
  fr: "le la les de des du et est un une en que qui pour pas dans sur avec ce il elle nous vous ils on au aux mais ou sont été être avoir avons plus aussi très comme cette ces son sa ses je tout fait oui non merci demain parce quand leur leurs ont était sans chez encore peut faut votre notre",
  it: "il lo la gli le di del della che è un una per con non sono si ma come anche più molto questo questa nel nella al alla dei delle ho abbiamo hanno essere fare oggi domani grazie sì perché quando tutto dove ancora già sul sulla dalla dal loro suo sua noi voi era stato può",
  pt: "os as de do da dos das que em no na um uma para com não se por mais como mas ao ele ela nós eles isso este esta está são foi ser também muito já quando porque hoje amanhã obrigado sim tudo onde até então vamos temos pelo pela nos seu sua você vocês tem estão",
  pl: "nie się jest są był była było byli być jestem jesteśmy jesteś będzie będą będę mamy mam ma mają mieć miał miała chcę chcemy chce może można możemy musimy musi trzeba który która które których którego że żeby ale albo lub oraz jak jako też także tylko jeszcze już teraz tutaj tu tam gdzie kiedy dlaczego czy co coś nic wszystko wszyscy każdy ten ta to te tego tej tym jego jej ich nasz nasza nasze wasz wasza swój swoje między niż bardzo dzisiaj dziś jutro wczoraj proszę dziękuję dzięki tak dobrze dla przy przed przez po od za nad pod bez mnie mi ci cię go mu nam wam im ja ty on ona ono my wy oni one bo więc gdy jeśli",
  hbs: "je su sam si smo ste biti bio bila bilo bili će ću ćeš ćemo ćete da ne na za od do iz sa po kod ali ili ako jer kad kada kako što šta tko ko koji koja koje kojeg ovo ovaj ova ono taj ta to te ti mi vi oni one njegov njen njihov naš naša naše vaš još već samo sve svi nešto ništa nema ima imamo nemamo nije nisu treba mogu možemo moramo hvala danas sutra jučer juče sada tada gdje gde zašto ovdje ovde tamo dobro bolje vrlo jako zbog bez prema između nakon prije pre posle poslije li se ga mu joj im nas vas ih znam",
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
const SLOVAK_LETTERS = /[ľĺŕôä]/;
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
// Czech or Slovak words exactly as written: in a text typed with diacritics,
// "ano" is Czech and "áno" Slovak; only without diacritics are the two the same.
const CZECH_OR_SLOVAK_AS_WRITTEN = (() => {
  const cs = new Set(FUNCTION_WORDS.cs.split(" "));
  const sk = new Set(FUNCTION_WORDS.sk.split(" "));
  const map = new Map<string, "cs" | "sk">();
  for (const word of cs) if (!sk.has(word)) map.set(word, "cs");
  for (const word of sk) if (!cs.has(word)) map.set(word, "sk");
  return map;
})();
const ENGLISH_ONLY = new Set(ENGLISH_WORDS.split(" ").filter((word) => !WORD_LANGUAGES.has(word)));

// Enough counted words in sentences leaning to a group, enough points behind
// it, and a clear lead over every other group, before the text counts as
// written in it. Telling Czech from Slovak takes its own points and lead.
const MIN_WORDS = 4;
const MIN_POINTS = 3;
const MIN_LEAD = 2;
const MIN_MAJORITY_LEAD = 1.3;
const MIN_SPLIT_POINTS = 2;
const MIN_CLEAR_SPLIT_POINTS = 3;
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

function addPoints<T>(points: Map<T, number>, key: T, count = 1): void {
  points.set(key, (points.get(key) ?? 0) + count);
}

/** The key with the most, when it has at least `min` and `lead` times the runner-up. */
function leader<T>(points: Map<T, number>, min: number, lead: number): T | null {
  const [best, second] = [...points].sort((a, b) => b[1] - a[1]);
  if (!best || best[1] < min) return null;
  if (second && best[1] < second[1] * lead) return null;
  return best[0];
}

/** The language the text is written in; see the top of this file. */
export function detectTextLanguage(text: string | null | undefined): DetectedLanguage {
  const clean = (text ?? "").slice(0, MAX_CHARS).replace(SPEAKER_LABEL, "").replace(MARKUP, " ");
  const script = scriptOf(clean);
  if (script !== "latin") return script;

  const evidence = new Map<Group, number>();
  const wordsByGroup = new Map<Group, number>();
  // Czech against Slovak, counted twice: by words as written, for a text typed
  // with diacritics, and by words that differ even without them, for one typed
  // without, where "pred" may be Czech "před".
  const asWritten = new Map<"cs" | "sk", number>();
  const withoutDiacritics = new Map<"cs" | "sk", number>();
  let lowercaseWords = 0;
  let withDiacritics = 0;
  let current: Group | null = null;
  for (const sentence of clean.split(SENTENCE_END)) {
    const tokens = sentence.match(/\p{L}+/gu) ?? [];
    const points = new Map<Group, number>();
    let counted = 0;
    let notEnglish = 0;
    for (const [index, token] of tokens.entries()) {
      const word = token.toLowerCase();
      // Names are capitalised: a capitalised word counts only as a listed
      // word, and its letters never count. A sentence's first word is
      // capitalised too, and may be an everyday English word.
      const lowercase = token === word;
      const languages = WORD_LANGUAGES.get(word);
      const english = ENGLISH_ONLY.has(word) && (lowercase || index === 0);
      if (lowercase || languages || english) counted += 1;
      if (lowercase) lowercaseWords += 1;
      if (lowercase && NOT_ENGLISH_LETTER.test(word)) notEnglish += 1;
      if (lowercase && (OTHER_LETTERS.test(word) || OTHER_SPELLING.test(word))) {
        addPoints(points, "other");
      }
      if (lowercase && !languages && CZECH_SLOVAK_ENDING.test(word)) addPoints(points, "cs+sk");

      if (english) addPoints(points, "en");
      else if (languages && word.length > 1) {
        const groups = new Set([...languages].map(groupOf));
        if (groups.size === 1) addPoints(points, [...groups][0]);
        if (languages.has("cs") !== languages.has("sk")) {
          addPoints(withoutDiacritics, languages.has("cs") ? "cs" : "sk");
        }
        const written = CZECH_OR_SLOVAK_AS_WRITTEN.get(word);
        if (written) addPoints(asWritten, written);
      }
      if (lowercase && !languages) {
        for (const split of [asWritten, withoutDiacritics]) {
          if (CZECH_LETTERS.test(word) || CZECH_FORMS.test(word)) addPoints(split, "cs");
          if (SLOVAK_LETTERS.test(word) || SLOVAK_FORMS.test(word)) addPoints(split, "sk");
        }
      }
    }
    // Lowercase words in letters English doesn't write ("hotový", "zelená")
    // mean the sentence isn't English, whatever English terms it borrows,
    // unless they are a stray word or two in a long English run.
    withDiacritics += notEnglish;
    if (notEnglish > 0 && notEnglish * 4 >= (points.get("en") ?? 0)) points.delete("en");
    for (const [group, count] of points) addPoints(evidence, group, count);
    // A sentence counts for the group it clearly leans to; one with nothing
    // telling in it ("Jana opraví chybu.") goes with the sentence before it.
    const [best, second] = [...points].sort((a, b) => b[1] - a[1]);
    if (best && (!second || best[1] > second[1])) current = best[0];
    else if (best) current = null;
    if (current) addPoints(wordsByGroup, current, counted);
  }

  // A mixed transcript goes to the language most of its sentences are in.
  const group = leader(wordsByGroup, MIN_WORDS, MIN_MAJORITY_LEAD);
  if (!group) return null;
  const typedWithDiacritics = withDiacritics >= Math.max(2, lowercaseWords * 0.08);
  const czechOrSlovak = typedWithDiacritics ? asWritten : withoutDiacritics;
  const split = group === "cs+sk" ? leader(czechOrSlovak, MIN_SPLIT_POINTS, MIN_LEAD) : null;
  // Czech and Slovak share few function words with nobody else, so two are
  // enough when the pair's own letters and forms then say clearly which one.
  const clearSplit = split !== null && (czechOrSlovak.get(split) ?? 0) >= MIN_CLEAR_SPLIT_POINTS;
  const minPoints = clearSplit ? MIN_POINTS - 1 : MIN_POINTS;
  // Its own evidence must be enough, and well ahead of the other side of the
  // line between languages we name and languages we don't.
  const own = evidence.get(group) ?? 0;
  const across = Math.max(
    0,
    ...[...evidence].filter(([key]) => (key === "other") !== (group === "other")).map(([, n]) => n)
  );
  if (own < minPoints || own < across * MIN_LEAD) return null;
  if (group === "other") return "other";
  return group === "cs+sk" ? split : group;
}
