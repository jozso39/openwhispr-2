const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/utils/textLanguage.ts");

// Transcripts of synthetic test meetings, as the app's speech model wrote them
// (errors included): Czech, Slovak, English, Czech with English sentences
// (58 Czech words, 43 English), and a Czech microphone check.
const CZECH =
  "Dobrý den, vítám vás na poradě k projektu nového eShopu. Nejdřív stav vývoje. Košík a platby kartou jsou hotové, zbývá dodělat registraci zákazníků a napojení na sklad. Petr říká, že napojení na sklad bude hotové do příští středy. Jana upozornila, že testování platek odhalilo chybu při platbě s mobilu a opraví ji do pátku. Dál jsme řešili rozpočet. Na marketing máme 150 000 Kč a shodli jsme se, že polovinu dáme do reklamy na sociálních sítích. Rozhodli jsme, že spuštění e-shopu posuneme z 1. března na 15. 1. března, abychom stihli testování. Úkoly, Petr dokončí napojení na sklad, Jana opraví chybu v plakbách a Tomáš připraví návrh reklamní kampaně do konce týdne. Další porada bude v pondělí v 9 hodin.";
const SLOVAK =
  "Dobrý deň, vítam vás na porade k projektu nového e-shopu. Najprv stál vývoja. Košík a platby karto sú hotové, zostáva dokončiť registráciu zákazníkov a napojenie na sklad. Peter hovorí. Že napojenie na sklad bude hotové do budúcej stredy, Jana upozornila, že testovanie platieb odhalilo chybu pri plat bez mobilu a opraví ju do piatku. Ďalej sme riešili rozpočet. Na marketing máme 6 000 eur a zhodli sme sa, že polovicu dáme do reklamy na sociálnych sieťach. Rozhodli sme sa, že spustenie e-shopu posanieme z 1. marca na 15. marca. Aby sme stihli testovanie, úlohy, Peter dokončí napojenie na sklad, Jana opraví chybu v platbách a Tomáš pripraví návrh reklamnej kampane do konca týždňa. Ďalšia porada bude v pondelok o 9.00.";
const ENGLISH =
  "Good morning, welcome to the planning meeting for the new online store. First, development status: The card and card payments are done, customer registration and the warehouse integration are still open. Peter says the warehouse integration will be finished by next. Wednesday, Jana pointed out that payment testing found a bug when paying from a phone, and she will fix it by Friday. Next, the budget. We have 6,000 euros for marketing and agreed to put half of it into social media ads. We decided to move the launch. From March 1st to March 15th so that testing can finish. Action items: Peter finishes the warehouse integration. Jana fixes the payment bug, and Tomas prepares a draft of the ad campaign by the end of the week. The next meeting is on Monday at 9.";
const MIXED =
  "Dobrý den, vítám vás na poradě k projektu nového e-shopu. Košík a platby kartou jsou hotové, zbývá dodělat registraci zákazníků a napojení na sklad. Petr říká Že napojení na sklad bude hotové do příští středy. Thanks, from the marketing side, we have 6,000 Euros and we agreed to put half of it into social media ads, Tomas prepares a draft of the ad campaign by the end of the week. Dobře, rozhodli jsme, že spuštění e-shopu posuneme z 1. března na 15. března, abychom stihli testování. Jana opraví chybu v platbách do pátku. Sounds good. The next meeting is on Monday at 9.";
const GREETINGS =
  "Ahoj, slyšíme se, jo, slyším tě, dobře, tak zkouška mikrofonu 1, 2, 3. Tak jo, díky, ahoj.";

for (const [label, text, expected] of [
  ["a Czech meeting", CZECH, "cs"],
  ["a Slovak meeting", SLOVAK, "sk"],
  ["an English meeting", ENGLISH, "en"],
  ["a mostly Czech meeting with English sentences", MIXED, "cs"],
  ["a Czech microphone check", GREETINGS, "cs"],
  [
    "a transcript with English speaker labels",
    "Speaker 1: Dobrý den, vítám vás. Dnes probereme rozpočet a termíny.\nYou: Ano, souhlasím, napojení na sklad bude hotové do středy.",
    ["cs", null],
  ],
  [
    "German",
    "Guten Morgen, wir haben heute die Planung für den neuen Shop. Die Zahlung ist fertig und das Lager wird bis Mittwoch angebunden.",
    "de",
  ],
  [
    "Spanish",
    "Hola a todos, gracias por venir hoy. Vamos a revisar el estado del proyecto y después hablamos del presupuesto. Tenemos que terminar la integración antes del viernes.",
    ["es", null],
  ],
  [
    "French",
    "Bonjour, nous avons une réunion demain et ce sera très bien. Le budget est prêt et nous allons lancer la campagne avec les clients.",
    "fr",
  ],
  [
    "Italian",
    "Buongiorno a tutti, grazie di essere qui oggi. Abbiamo ancora molto lavoro da fare e domani vediamo il budget perché il lancio è previsto per marzo.",
    "it",
  ],
  [
    "Portuguese",
    "Bom dia a todos, obrigado por virem hoje. Ainda temos muito trabalho e amanhã vamos ver o orçamento porque o lançamento está previsto para março.",
    "pt",
  ],
  [
    "Russian",
    "Добрый день, это наша встреча. Мы уже готовы, и это очень хорошо для проекта.",
    "ru",
  ],
  ["Japanese", "今日は会議があります。よろしくお願いします。", "ja"],
]) {
  test(`detects ${label}`, async () => {
    const { detectTextLanguage } = await load();
    // A pair [language, null] allows no answer, never another language.
    if (Array.isArray(expected)) assert.ok(expected.includes(detectTextLanguage(text)));
    else assert.equal(detectTextLanguage(text), expected);
  });
}

for (const [label, text] of [
  ["empty text", ""],
  ["nothing", undefined],
  ["two words", "Koupit mléko"],
  ["Chinese, which has two prompt sets", "这是一个测试，我们明天开会。"],
  [
    "an even mix of Czech and English",
    "Dobrý den, vítám vás na poradě k projektu nového e-shopu. Good morning and welcome to the planning meeting for the new store.",
  ],
]) {
  test(`gives no answer for ${label}`, async () => {
    const { detectTextLanguage } = await load();
    assert.equal(detectTextLanguage(text), null);
  });
}

// Names are never evidence: a note listing Czech or Slovak people is in the
// language of its other words. Short or term-heavy texts may get no answer
// ([language, null]), never another language.
for (const [label, text, expected] of [
  [
    "an English attendee list of Czech names",
    "Attendees: Jiří Dvořák, Kateřina Šťastná, Ondřej Kůrka. Agenda: budget, hiring, office move.",
    "en",
  ],
  [
    "an English stand-up with Czech names as speakers",
    "Stand-up, Tuesday\nJiří: fixed the login bug. Next: Kateřina's review.\nOndřej: blocked by Zdeněk's change.\nVěra: done.",
    "en",
  ],
  [
    "an English guest list of Czech names",
    "Guest list\nŘehoř Čtvrtečka - confirmed\nŠárka Žďárská - confirmed\nOndřej Kůrka - declined\nZdeněk Hřebíček - no reply\nSeating plan and menu to follow.",
    "en",
  ],
  [
    "an English note with Slovak, Polish and Turkish names",
    "Call with Ľubomír Ďurčanský and Łukasz Wiśniewski about the Košice plant. Ömer Yıldız wants the offer by Friday.",
    "en",
  ],
  [
    "a Slovak meeting naming Czech colleagues",
    "Dobré ráno, ďakujem, že ste prišli. Jiří Dvořák začne s číslami dodávok. Minulý týždeň sme odoslali štyristo kusov a Kateřina Šťastná potvrdila faktúry. Ondřej Kůrka hovorí, že sklad je plný do konca mesiaca.",
    "sk",
  ],
  [
    "a Czech meeting naming Slovak colleagues",
    "Dobré ráno, děkuji, že jste přišli. Ľubomír Ďurčanský začne s čísly dodávek. Minulý týden jsme odeslali čtyři sta kusů a Ľudmila Kôstková potvrdila faktury. Ján Ľupták říká, že sklad je plný do konce měsíce.",
    "cs",
  ],
  [
    "Czech full of English technical terms",
    "Mergni prosím ten pull request, až projde code review a pipeline bude zelená. Potom udělej rebase feature branche na main a pushni to. Deploy na staging spustím já.",
    ["cs", null],
  ],
  [
    "Slovak with plural participles ending in -ení",
    "Študenti boli prekvapení, keď dostali výsledky. Tí najlepší boli ocenení a pozvaní na večeru. Ostatní boli sklamaní, ale nie nahnevaní.",
    ["sk", null],
  ],
]) {
  test(`detects ${label}`, async () => {
    const { detectTextLanguage } = await load();
    // A pair [language, null] allows no answer, never another language.
    if (Array.isArray(expected)) assert.ok(expected.includes(detectTextLanguage(text)));
    else assert.equal(detectTextLanguage(text), expected);
  });
}

// Languages without a prompt set are "other", never Czech, Slovak or English.
for (const [label, text] of [
  [
    "Polish",
    "To nie jest tak, że my nie chcemy. Ale on nie ma na to czasu, a ona już pracuje nad czymś innym. Co by nie było, do piątku to zrobimy.",
  ],
  [
    "Croatian",
    "To je za nas dobro, ali ne znam što će na to reći šef. On je još na putu i vraća se u petak. Do tada ne možemo ništa potpisati.",
  ],
  [
    "Serbian",
    "Šta ti kažeš na to? Ja nemam ništa protiv, ali on još ne zna. Kad mu to kažeš, sigurno će pristati. Ne brini, za to ima vremena.",
  ],
  [
    "Bosnian",
    "Ne znam šta da ti kažem. Za mene je to dobro, ali on to ne želi. Po meni je bolje da čekamo do petka.",
  ],
  [
    "Slovenian",
    "Ne, to ne gre tako. Za to ni denarja in tudi časa ne. Po mojem je bolje počakati do jeseni, ampak to je na tebi.",
  ],
  [
    "Upper Sorbian",
    "Wčera wječor smy z Hanu rěčeli, kak dźěło na přichodny kwartal rozdźělimy. Wona přihotuje dokumenty za banku a ja so wo zrěčenja z dodawarjemi staram.",
  ],
  [
    "Dutch",
    "We hebben dit in de vergadering besproken. Het is niet zo dat we het niet willen, maar er is te weinig tijd. Wat we nu doen is wachten op de klant.",
  ],
  [
    "Ukrainian, which shares Cyrillic with Russian",
    "Добрий день, це наша зустріч, і ми вже готові до роботи.",
  ],
]) {
  test(`answers "other" for ${label}`, async () => {
    const { detectTextLanguage } = await load();
    assert.equal(detectTextLanguage(text), "other");
  });
}

// Typed without diacritics, Czech and Slovak share most words; the detector
// may give no answer but never the other language.
for (const [label, text, notExpected] of [
  [
    "Czech third-person narration",
    "Petr dobre vi, ze pred domem stoji cizi auto. Pri ceste do prace si toho vsiml a tu znacku si zapsal. Svoje veci nechal doma a sel to nahlasit.",
    "sk",
  ],
  [
    "a Czech meeting note",
    "Schuzka zacala presne v devet. Reditel tu poradu vedl sam a pred koncem shrnul hlavni body. Pri odchodu vsem podekoval. Kazdy dostal svoje ukoly.",
    "sk",
  ],
  [
    "a Slovak meeting note",
    "Stretnutie sa zacalo presne o deviatej. Riaditel viedol poradu sam a pred koncom zhrnul hlavne body. Pri odchode vsetkym podakoval a kazdy dostal svoje ulohy.",
    "cs",
  ],
]) {
  test(`never reads ${label} without diacritics as the other language`, async () => {
    const { detectTextLanguage } = await load();
    const answer = detectTextLanguage(text);
    assert.notEqual(answer, notExpected);
    assert.ok([null, notExpected === "sk" ? "cs" : "sk"].includes(answer), `got ${answer}`);
  });
}

test("tells Czech from Slovak by their own letters and endings", async () => {
  const { detectTextLanguage } = await load();
  assert.equal(
    detectTextLanguage(
      "Napojení na sklad bude hotové do příští středy. Jana říká, že chybu v platbách opraví ještě dnes, protože to zákazníci potřebují."
    ),
    "cs"
  );
  assert.equal(
    detectTextLanguage(
      "Napojenie na sklad bude hotové do budúcej stredy. Jana hovorí, že chybu v platbách opraví ešte dnes, pretože to zákazníci potrebujú."
    ),
    "sk"
  );
});

// Round-3 tester texts that were named wrongly: the answer may be no answer,
// never one of the languages listed.
for (const [label, text, never] of [
  [
    "an English owners list of Tim, Jim, Jen, Tom",
    "Owners: Tim (API), Jim (UI), Jen (QA), Tom (docs).",
    ["cs", "sk"],
  ],
  [
    "an English attendee list of Tim, Tom, Jim, Jen",
    "Attendees: Tim, Tom, Jim, Jen, Sam. Agenda: budget.",
    ["cs", "sk"],
  ],
  [
    "an English stand-up of Tim, Tom, Jim, Jen",
    "Tim: done. Tom: blocked. Jim: review. Jen: testing.",
    ["cs", "sk"],
  ],
  [
    "an English attendee list of five von names",
    "Attendees: Heike von Thun, Lothar von Stein, Ute von Arnim, Karl von Bülow, Eva von Hagen. Budget approved.",
    ["de", "cs", "sk"],
  ],
  [
    "a Slovak attendee list of Tim, Jen, Tom, Jim",
    "Prítomní: Tim Baker, Jen Miller, Tom Clarke / Ospravedlnení: Jim Price / Program: rozpočet, nábor, sťahovanie kancelárie",
    ["cs"],
  ],
  ["a short Slovak note about Tim, Tom and Jen", "Tim a Tom súhlasia. Jen je proti.", ["cs"]],
  [
    "a Croatian note about a team",
    "Tim je jutros imao kratki sastanak. Novi tim preuzima projekt u srijedu. U tom timu radi i Ana.",
    ["cs", "sk"],
  ],
  [
    "a terse Croatian note about teams",
    "Tim A gotov. Tim B kasni. Novi tim od srijede.",
    ["cs", "sk"],
  ],
  [
    "Croatian, Serbian or Bosnian about teams",
    "Sastanak tima: tim A, tim B, tim C. Sve u redu.",
    ["cs", "sk"],
  ],
  ...[
    "Obchodný tím splnil plán. Tím podpory má meškanie. Nový tím začne v januári.",
    "Tím A je hotový. Tím B mešká. Nový tím od stredy.",
    "Náš tím má nový plán. Tím predaja súhlasí, tím podpory nie.",
    "Porada tímu: obchodný tím, tím podpory, tím vývoja. Všetko v poriadku.",
    "Tím vývoja dokončil release. Tím testerov našiel tri chyby. Tím podpory pripraví návod pre zákazníkov do piatka.",
    "Marketingový tím pripraví kampaň, obchodný tím osloví zákazníkov a tím podpory vyškolí nových ľudí.",
  ].map((text, i) => [`Slovak note ${i + 1} about a "tím"`, text, ["cs"]]),
]) {
  test(`never names ${never.join(" or ")} for ${label}, under any setting`, async () => {
    const { detectTextLanguage } = await load();
    for (const hint of [undefined, "cs", "sk", "en", "de"]) {
      const answer = detectTextLanguage(text, hint);
      assert.ok(!never.includes(answer), `${hint ?? "no setting"}: ${answer}`);
    }
  });
}

test("a capitalised word is never evidence, whatever list it is on", async () => {
  const { detectTextLanguage } = await load();
  // Function words of every language, capitalised as names are.
  const names = "Tim Tom Jim Jen Ten Ta Ty Je Na Do Von Du Di Da Van Del Le La El Il".split(" ");
  const list = `Attendees: ${names.join(", ")}.`;
  for (const hint of [undefined, "cs", "sk", "de", "fr", "it", "es"]) {
    assert.equal(detectTextLanguage(list, hint), null, hint);
  }
});

test("one word repeated never decides", async () => {
  const { detectTextLanguage } = await load();
  for (const word of ["tím", "tom", "jen", "von", "di", "du", "que"]) {
    const text = Array.from({ length: 8 }, () => `${word} alpha ${word} beta`).join(". ");
    assert.equal(detectTextLanguage(text), null, word);
  }
});

test("the setting breaks a tie only for a language the text shows", async () => {
  const { detectTextLanguage } = await load();
  // A short Czech note: Czech-only words and letters, too few for a verdict.
  const czech = "Koupit mléko a chleba na večeři, děkuji.";
  assert.equal(detectTextLanguage(czech), null);
  // Letters alone are not enough: "večeři" is Czech, but no Czech word says so.
  assert.equal(detectTextLanguage("Koupit mléko a chleba na večeři.", "cs"), null);
  assert.equal(detectTextLanguage(czech, "cs"), "cs");
  assert.equal(detectTextLanguage(czech, "sk"), null);
  const slovak = "Zajtra ráno prídem neskôr, ďakujem.";
  assert.equal(detectTextLanguage(slovak, "sk"), "sk");
  assert.equal(detectTextLanguage(slovak, "cs"), null);
  // English notes the text alone can't place never take a Czech or Slovak setting.
  for (const english of [
    "Talked to Khalid bin Salman, Omar al Farouk and Layla el Amin. Shipment leaves Sunday.",
    "Spoke to María de la Cruz, José de los Ríos and Iñaki del Olmo. Next visit in June.",
    "Call with Heike von Thun, Jürgen von der Heide and Lothar zu Dohna. Budget approved.",
    "Attendees: Bořivoj Řehák, Štěpánka Nováčková, Vítězslav Hrůza, Růžena Křížová, Čeněk Šafář\nAgenda: budget, hiring",
    "jiří fixed the login bug, kateřina reviews it tomorrow, ondřej is blocked by věra",
    "Meeting moved to 10:00.",
  ]) {
    for (const hint of ["cs", "sk"]) {
      assert.ok(["en", null].includes(detectTextLanguage(english, hint)), english);
    }
  }
  // A Finnish "ä" is not Slovak.
  assert.equal(
    detectTextLanguage(
      "Hyvää huomenta, tänään käymme läpi budjetin ja päätämme aikataulusta.",
      "sk"
    ),
    null
  );
});

// Letters and word forms Czech or Slovak write but other languages do too:
// alone they never name Czech or Slovak, whatever the setting.
for (const [label, text] of [
  ["French with ô", "Bientôt à l'hôtel, rendez-vous côté gare vers midi."],
  ["a short French note with ô", "Rendez-vous bientôt à l'hôtel."],
  ["Portuguese with ô", "O avô vai pôr a mesa amanhã cedo."],
  ["Chinese pinyin with ě", "nǐ hǎo, wǒ hěn hǎo, xiè xiè nǐ, míngtiān jiàn."],
  ["Polish with -anie and naj-", "Zadanie na jutro: pytanie do klienta i najlepsze rozwiązanie."],
  ["Slovenian with naj-", "Najboljši rezultat je bil včeraj, najslabši pa danes."],
  ["Hungarian with -ú", "A szomorú hosszú nap után jó volt hazaérni."],
  ["Icelandic", "Ég er að fara heim á morgun, það er gott veður núna."],
  ["lowercase Czech names", "jiří, kateřina, ondřej: ok"],
  ["lowercase Czech names in English", "@jiří done, @věra review pls, @ondřej blocked"],
  ["lowercase Slovak names in English", "ok ľuboš, thanks, ping ľudmila and ondrej tomorrow"],
  [
    "English with a Czech word",
    "Got the nejlepší offer from the vendor and the plánování doc for Friday.",
  ],
]) {
  test(`never names Czech or Slovak for ${label}`, async () => {
    const { detectTextLanguage } = await load();
    for (const hint of [undefined, "cs", "sk"]) {
      assert.ok(!["cs", "sk"].includes(detectTextLanguage(text, hint)), `${hint ?? "no setting"}`);
    }
  });
}
