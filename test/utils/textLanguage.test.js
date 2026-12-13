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
    "cs",
  ],
  [
    "German",
    "Guten Morgen, wir haben heute die Planung für den neuen Shop. Die Zahlung ist fertig und das Lager wird bis Mittwoch angebunden.",
    "de",
  ],
  [
    "Spanish",
    "Hola a todos, gracias por venir hoy. Vamos a revisar el estado del proyecto y después hablamos del presupuesto. Tenemos que terminar la integración antes del viernes.",
    "es",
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
    assert.equal(detectTextLanguage(text), expected);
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
// language of its other words.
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
    "cs",
  ],
  [
    "Slovak with plural participles ending in -ení",
    "Študenti boli prekvapení, keď dostali výsledky. Tí najlepší boli ocenení a pozvaní na večeru. Ostatní boli sklamaní, ale nie nahnevaní.",
    "sk",
  ],
]) {
  test(`detects ${label}`, async () => {
    const { detectTextLanguage } = await load();
    assert.equal(detectTextLanguage(text), expected);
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
