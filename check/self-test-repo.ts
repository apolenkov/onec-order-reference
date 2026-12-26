// Часть самопроверки, которой нужен целый репозиторий: настоящий индекс git, теги, ворота
// сообщения, секрет вне src/, урезанные test.os и cases.json, версия Java.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { devNull } from "node:os";
import path from "node:path";
import process from "node:process";

import {
  BOM,
  COMMON_MODULE,
  envWithoutGit,
  EXAMPLE_DIR,
  fail,
  FORM_MODULE,
  javaProblem,
  tempDir,
  type Tools,
} from "./core.ts";
import { checkVersion, gitleaksAvailable, verdict } from "./gates.ts";
import { checkPushGuard } from "./self-test-push.ts";
import { refuses, xmlProblem } from "./source.ts";
import { checkTest } from "./test.ts";

/** Собирается во время работы: буквальный токен не должен лежать в репозитории. */
export const FAKE_TOKEN = ["ghp", "7xK2pQ9mZ4vR8nL3wY6tB1cE5hJ0aU2sD4fG"].join("_");

/** `control` отмечает обратную проверку: годный вход, который обязан пройти, не считается поломкой. */
export interface Result {
  readonly ok: boolean;
  readonly control: boolean;
  /** Не запускалось вовсе: не засчитывается ни как пойманное, ни как проверенное. */
  readonly skipped?: true;
}

function skip(title: string): Result {
  console.log(`\n=== Поломка: ${title} — пропуск: gitleaks не подключён ===`);
  return { ok: true, control: false, skipped: true };
}

function report(title: string, ok: boolean, detail = ""): Result {
  const control = title.startsWith("обратная проверка: ");
  console.log(`\n=== ${control ? "Проверка" : "Поломка"}: ${title} ===`);
  if (ok) console.log("Самопроверка: ворота ответили как задумано.");
  else console.error(`${detail}\nСамопроверка: ворота ответили не так.`);
  return { ok, control };
}

function git(root: string, ...args: string[]): void {
  // Подписи и глобальные хуки разработчика не должны попадать в одноразовый репозиторий.
  const settings = [
    "user.name=self-test",
    "user.email=self-test@example.invalid",
    "commit.gpgsign=false",
    "tag.gpgsign=false",
    `core.hooksPath=${devNull}`,
  ].flatMap((setting) => ["-c", setting]);
  const result = spawnSync("git", ["-C", root, ...settings, ...args], {
    encoding: "utf8",
    env: envWithoutGit(),
  });
  if (result.status !== 0) fail(`Самопроверка: git ${args.join(" ")} — ${result.stderr}`);
}

/** Одноразовый репозиторий с файлами этого репозитория: они в индексе, но не в коммите. */
function repositoryCopy(): string {
  const root = tempDir("order-phone-repo-");
  const skipped = new Set([".git", ".cache", "node_modules"]);
  cpSync(EXAMPLE_DIR, root, {
    recursive: true,
    filter: (source) => !skipped.has(path.basename(source)),
  });
  git(root, "init", "--quiet");
  git(root, "add", "--all");
  return root;
}

interface Expected {
  readonly title: string;
  readonly args: readonly string[];
  readonly passes: boolean;
  /** Текст, который обязан напечатать прогон. */
  readonly says: string;
  readonly env?: NodeJS.ProcessEnv;
}

/** Запускает check.ts копии так, как это сделал бы хук, и сравнивает код выхода и вывод. */
function runCopy(root: string, expected: Expected): Result {
  const env = Object.fromEntries(
    Object.entries(envWithoutGit()).filter(
      ([name]) => !name.startsWith("npm_config_") && name !== "GATES_FILES",
    ),
  );
  const result = spawnSync(process.execPath, [path.join(root, "check.ts"), ...expected.args], {
    cwd: root,
    encoding: "utf8",
    env: { ...env, ...expected.env },
  });
  const output = `${result.stdout}${result.stderr}`;
  const ok = (result.status === 0) === expected.passes && output.includes(expected.says);
  return report(expected.title, ok, `${output}код ${String(result.status)}`);
}

function checkStagedIndex(): Result[] {
  const root = repositoryCopy();
  const file = path.join(root, "src", COMMON_MODULE);
  const good = readFileSync(file);
  writeFileSync(file, good.subarray(BOM.length));
  git(root, "add", "--all");
  writeFileSync(file, good);
  const args = ["--fast", "--staged"];
  const broken = runCopy(root, {
    title: "в индексе модуль без BOM (кириллический путь), на диске уже исправлен",
    args,
    passes: false,
    says: "нет BOM UTF-8",
  });
  git(root, "add", "--all");
  const fixed = runCopy(root, {
    title: "обратная проверка: исправленный индекс проходит быстрые ворота",
    args,
    passes: true,
    says: "Быстрые ворота зелёные",
  });
  return [broken, fixed];
}

function checkMessages(): Result[] {
  const root = repositoryCopy();
  const message = path.join(root, "message.txt");
  const args = ["--message", message];
  writeFileSync(message, "поправил кое-что\n");
  const bad = runCopy(root, {
    title: "сообщение коммита не по Conventional Commits",
    args,
    passes: false,
    says: "не по Conventional Commits",
  });
  writeFileSync(message, "fix: телефон\n");
  const good = runCopy(root, {
    title: "обратная проверка: правильное сообщение проходит",
    args,
    passes: true,
    says: "по Conventional Commits",
  });
  return [bad, good];
}

const LEAK_FOUND = "gitleaks нашёл утечку";
const TOKEN_IN_DOCS = "токен вне src/ (в docs/)";
const TOKEN_IN_INDEX = "токен в индексе перед коммитом";

/** Кладёт выдуманный токен в папку копии репозитория. */
function plantToken(root: string, folder: string): void {
  writeFileSync(path.join(root, folder, "demo.env"), `GITHUB_TOKEN=${FAKE_TOKEN}\n`);
}

/** Где ищет gitleaks: в .cache не смотрит, в docs/ и в индексе — смотрит. */
function checkLeaks(root: string): Result[] {
  mkdirSync(path.join(root, ".cache"));
  plantToken(root, ".cache");
  const cached = runCopy(root, {
    title: "обратная проверка: .cache со скачанным не сканируется",
    args: ["--fast"],
    passes: true,
    says: "утечек нет",
  });
  plantToken(root, "docs");
  const outside = runCopy(root, {
    title: TOKEN_IN_DOCS,
    args: ["--fast"],
    passes: false,
    says: LEAK_FOUND,
  });
  git(root, "add", path.join("docs", "demo.env"));
  const staged = runCopy(root, {
    title: TOKEN_IN_INDEX,
    args: ["--fast", "--staged"],
    passes: false,
    says: LEAK_FOUND,
  });
  return [cached, outside, staged];
}

function checkSecretPlaces(): Result[] {
  const root = repositoryCopy();
  const without = runCopy(root, {
    title: "без gitleaks итог не обещает проверку секретов",
    args: ["--fast"],
    passes: true,
    says: "секреты не проверялись",
    env: { GITLEAKS: path.join(root, "no-gitleaks") },
  });
  const places = gitleaksAvailable()
    ? checkLeaks(root)
    : [skip(TOKEN_IN_DOCS), skip(TOKEN_IN_INDEX)];
  return [without, ...places];
}

/** Репозиторий с тегом v1.1.0, рабочая копия которого затем заявляет другую версию. */
function versionCopy(version: string): string {
  const root = repositoryCopy();
  git(root, "commit", "--quiet", "-m", "test: base");
  git(root, "tag", "v1.1.0");
  const config = path.join(root, "src", "Configuration.xml");
  const log = path.join(root, "CHANGELOG.md");
  const xml = readFileSync(config, "utf8");
  writeFileSync(config, xml.replace(/<Version>[^<]*</u, `<Version>${version}<`));
  writeFileSync(log, readFileSync(log, "utf8").replace(/^## \[/mu, `## [${version}]\n\n## [`));
  return root;
}

function versionPasses(root: string): boolean {
  return checkVersion(path.join(root, "src"), root);
}

/** Документы не должны называть существующий тег непоставленным. */
function checkTagClaims(): Result[] {
  const stale = versionCopy("1.1.1");
  const passesWith = (text: string): boolean => {
    writeFileSync(path.join(stale, "docs", "stale.md"), `${text}\n`);
    return versionPasses(stale);
  };
  const wrong = [
    "Тег `v1.1.0` ещё не поставлен.",
    "Тег v1.1.0 — ещё не поставлен",
    "Ещё не поставлен тег v1.1.0.",
    "**v1.1.0** пока не стоит.",
    "Тег «v1.1.0» ещё нет.",
  ];
  const right =
    "В v1.0.0 нет реквизита. В v1.1.0 ещё нет ворот. Тег v1.1.0 поставлен. " +
    "v1.1.0 не стоит путать с веткой. Тег v9.9.9 ещё не поставлен.";
  const claim = report(
    "документ говорит «не поставлен» о существующем теге",
    wrong.every((text) => !passesWith(text)),
  );
  const honest = report("обратная проверка: верные фразы о тегах проходят", passesWith(right));
  return [claim, honest];
}

function checkTags(): Result[] {
  const newer = versionCopy("1.1.1");
  const ahead = report(
    "обратная проверка: версия новее тега (выпуск готовится)",
    versionPasses(newer),
  );
  git(newer, "commit", "--quiet", "--all", "-m", "test: release");
  // Тег меньше версии: отказать здесь может только правило «помеченный коммит».
  git(newer, "tag", "v1.0.0");
  const onTag = report("на самом теге версия не равна тегу", !versionPasses(newer));
  const older = report("версия старше последнего тега", !versionPasses(versionCopy("1.0.9")));
  return [ahead, onTag, older, ...checkTagClaims()];
}

/** test.os читает cases.json рядом с собой, поэтому каждый случай получает свою временную папку. */
function checkTestFiles(sourceDir: string, tools: Tools): Result[] {
  const empty = tempDir("order-phone-notest-");
  const missing = report("нет test.os", !checkTest(sourceDir, tools, empty));
  const root = tempDir("order-phone-cases-");
  cpSync(path.join(EXAMPLE_DIR, "test.os"), path.join(root, "test.os"));
  const cases = JSON.parse(readFileSync(path.join(EXAMPLE_DIR, "cases.json"), "utf8")) as {
    address: { delivery: string }[];
  };
  cases.address = cases.address.filter((row) => row.delivery !== "Самовывоз");
  writeFileSync(path.join(root, "cases.json"), JSON.stringify(cases));
  const cut = report("из cases.json убран самовывоз", !checkTest(sourceDir, tools, root));
  return [missing, cut];
}

/** Сценарии с кодом 0, которые имитируют неполную или противоречивую проверку. */
function syntheticPassed(total: number): string {
  return Array.from(
    { length: total },
    (_, index) => `Сообщить("ok    случай ${String(index)}");\n`,
  ).join("");
}

function syntheticReceipt(total: number, skipped = 0): string {
  return `Сообщить("Проверено наборов входных данных функций: ${String(total)}; пропусков: ${String(skipped)}.");\n`;
}

const EXPECTED_CASES = 18;
const TOO_FEW_CASES = 17;
const WRONG_RECEIPT_COUNT = 19;

const INCOMPLETE_TEST_SCRIPTS = [
  { title: "пустой test.os с нулевым кодом выхода", text: "// Ни одной проверки\n" },
  { title: "квитанция без строк ok", text: syntheticReceipt(EXPECTED_CASES) },
  {
    title: "проверено меньше 18 наборов",
    text: syntheticPassed(TOO_FEW_CASES) + syntheticReceipt(TOO_FEW_CASES),
  },
  { title: "строки ok без квитанции", text: syntheticPassed(EXPECTED_CASES) },
  {
    title: "число строк ok не совпадает с квитанцией",
    text: syntheticPassed(EXPECTED_CASES) + syntheticReceipt(WRONG_RECEIPT_COUNT),
  },
  {
    title: "квитанция сообщает пропуск",
    text: syntheticPassed(EXPECTED_CASES) + syntheticReceipt(EXPECTED_CASES, 1),
  },
  {
    title: "две итоговые квитанции",
    text:
      syntheticPassed(EXPECTED_CASES) +
      syntheticReceipt(EXPECTED_CASES) +
      syntheticReceipt(EXPECTED_CASES),
  },
  {
    title: "есть FAIL при нулевом коде",
    text:
      syntheticPassed(EXPECTED_CASES) +
      'Сообщить("FAIL  случай");\n' +
      syntheticReceipt(EXPECTED_CASES),
  },
  {
    title: "квитанция раньше строк ok",
    text: syntheticReceipt(EXPECTED_CASES) + syntheticPassed(EXPECTED_CASES),
  },
];

function checkTestReceipts(sourceDir: string, tools: Tools): Result[] {
  const root = tempDir("order-phone-incomplete-test-");
  const test = path.join(root, "test.os");
  const incomplete = INCOMPLETE_TEST_SCRIPTS.map(({ title, text }) => {
    writeFileSync(test, text);
    return report(title, !checkTest(sourceDir, tools, root));
  });
  const complete = report(
    "обратная проверка: настоящий test.os исполняет 18 наборов и печатает квитанцию",
    checkTest(sourceDir, tools),
  );
  return [...incomplete, complete];
}

export const LEGACY_XML_BYTES = Buffer.from("<x>\xcf\xf0</x>", "latin1");
const SOURCE_GREEN = "Ворота «source» зелёные";
const BASE_REF = "refs/remotes/origin/main";

const XML_GATE_CASES = [
  {
    title: "XML с байтами не из UTF-8",
    text: LEGACY_XML_BYTES,
    says: "содержимое не является корректным UTF-8",
  },
  { title: "повторный атрибут XML", text: '<a x="1" x="2"/>', says: "повторный атрибут" },
  {
    title: "недопустимая символьная ссылка XML",
    text: "<a>&#0;</a>",
    says: "недопустимая символьная ссылка",
  },
  {
    title: "CDATA вне корня XML",
    text: "<a/><![CDATA[outside]]>",
    says: "CDATA вне корневого элемента",
  },
  {
    title: "двойной дефис внутри XML-комментария",
    text: "<a><!--a--b--></a>",
    says: "неверный XML-комментарий",
  },
  {
    title: "дефис в конце тела XML-комментария",
    text: "<a><!--a---></a>",
    says: "неверный XML-комментарий",
  },
  {
    title: "инструкция XML без имени обработчика",
    text: "<??><a/>",
    says: "неверная инструкция обработки XML",
  },
  {
    title: "инструкция XML без пробела между именем и данными",
    text: "<?task=value?><a/>",
    says: "неверная инструкция обработки XML",
  },
  {
    title: "обратная проверка: правильные XML-комментарий и инструкции",
    text: '<?xml version="1.0"?><?task?><a><!-- a-b & < --><?task data?><?xml-stylesheet type="text/xsl"?></a>',
    says: SOURCE_GREEN,
    passes: true,
  },
  {
    title: "обратная проверка: XML с BOM, кириллицей и настоящим U+FFFD",
    text: "\uFEFF<x>Пример \uFFFD</x>",
    says: SOURCE_GREEN,
    passes: true,
  },
];

function checkXmlGate(): Result[] {
  const root = sourceBaseline();
  const file = path.join(root, "src", "invalid.xml");
  return XML_GATE_CASES.map(({ title, text, says, passes = false }) => {
    writeFileSync(file, text);
    return runCopy(root, { title, args: ["--gate", "source"], passes, says });
  });
}

/** В самопроверке main — исходный коммит одноразового репозитория, не его изменённый HEAD. */
function pinSourceBaseline(root: string): void {
  git(root, "update-ref", BASE_REF, "HEAD");
}

function sourceBaseline(): string {
  const root = repositoryCopy();
  git(root, "commit", "--quiet", "-m", "test: исходная выгрузка");
  pinSourceBaseline(root);
  return root;
}

function checkObjectIdentities(): Result[] {
  const root = sourceBaseline();
  const file = path.join(root, "src", "Documents", "ЗаказПокупателя.xml");
  const original = readFileSync(file, "utf8");
  const mutated = original.replace(
    /<Document uuid="(.)/u,
    (_, c: string) => `<Document uuid="${c === "9" ? "8" : "9"}`,
  );
  writeFileSync(file, mutated);
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "-m", "test: подмена объекта");
  const broken = runCopy(root, {
    title: "подмена uuid в уже изменённом HEAD",
    args: ["--gate", "source"],
    passes: false,
    says: "uuid изменён",
  });
  writeFileSync(file, original);
  const good = runCopy(root, {
    title: "обратная проверка: исходный uuid",
    args: ["--gate", "source"],
    passes: true,
    says: SOURCE_GREEN,
  });
  return [broken, good];
}

const SAMPLE_FIRST =
  '<Attribute uuid="00000000-0000-0000-0000-000000000001"><Properties><Name>Первый</Name></Properties></Attribute>';
const SAMPLE_SECOND =
  '<Attribute uuid="00000000-0000-0000-0000-000000000002"><Properties><Name>Второй</Name></Properties></Attribute>';
const SAMPLE_THIRD =
  '<Attribute uuid="00000000-0000-0000-0000-000000000003"><Properties><Name>Третий</Name></Properties></Attribute>';

function sampleObjects(children: string, comment = "Учебный"): string {
  return `<MetaDataObject><Document uuid="00000000-0000-0000-0000-000000000004"><Properties><Name>Пример</Name><Comment>${comment}</Comment></Properties><ChildObjects>${children}</ChildObjects></Document></MetaDataObject>`;
}

function sampleBaseline(): { root: string; file: string } {
  const root = sourceBaseline();
  const file = path.join(root, "src", "sample.xml");
  writeFileSync(file, sampleObjects(SAMPLE_FIRST + SAMPLE_SECOND));
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "-m", "test: учебные объекты");
  pinSourceBaseline(root);
  return { root, file };
}

function sourceControl(root: string, title: string): Result {
  return runCopy(root, { title, args: ["--gate", "source"], passes: true, says: SOURCE_GREEN });
}

function checkReorderedIdentities(root: string, file: string): Result[] {
  const children = SAMPLE_FIRST + SAMPLE_SECOND;
  const cases = [
    { title: "обратная проверка: изменён комментарий", text: sampleObjects(children, "Другой") },
    { title: "обратная проверка: добавлен объект", text: sampleObjects(children + SAMPLE_THIRD) },
    {
      title: "обратная проверка: объекты переставлены",
      text: sampleObjects(SAMPLE_SECOND + SAMPLE_FIRST),
    },
  ];
  return cases.map(({ title, text }) => {
    writeFileSync(file, text);
    return sourceControl(root, title);
  });
}

function checkIdentityControls(): Result[] {
  const { root, file } = sampleBaseline();
  const good = checkReorderedIdentities(root, file);
  writeFileSync(
    file,
    sampleObjects(SAMPLE_FIRST.replace("000000000001", "000000000009") + SAMPLE_SECOND),
  );
  const nested = runCopy(root, {
    title: "подмена uuid вложенного реквизита",
    args: ["--gate", "source"],
    passes: false,
    says: "uuid изменён",
  });
  git(root, "update-ref", "-d", BASE_REF);
  const absent = runCopy(root, {
    title: "нет доверенной локальной основы",
    args: ["--gate", "source"],
    passes: false,
    says: "исходная основа origin/main недоступна",
  });
  return [...good, nested, absent];
}

const POSTING_CASES = [
  { title: "исключение в обработчике", statement: 'ВызватьИсключение "Стоп";', passes: false },
  {
    title: "исключение в смешанном регистре",
    statement: 'вЫзВаТьИсКлЮчЕнИе "Стоп";',
    passes: false,
  },
  {
    title: "обратная проверка: комментарий",
    statement: '// ВызватьИсключение "Стоп";',
    passes: true,
  },
  { title: "обратная проверка: строка", statement: 'Текст = "ВызватьИсключение";', passes: true },
  {
    title: "обратная проверка: сообщение",
    statement: "СообщениеОТелефоне.Сообщить();",
    passes: true,
  },
];

function checkPostingPolicy(): Result[] {
  const root = sourceBaseline();
  const file = path.join(root, "src", FORM_MODULE);
  const good = readFileSync(file, "utf8");
  const results = POSTING_CASES.map(({ title, statement, passes }) => {
    writeFileSync(file, good.replace("СообщениеОТелефоне.Сообщить();", `$&\n\t\t${statement}`));
    return runCopy(root, {
      title,
      args: ["--gate", "source"],
      passes,
      says: passes ? SOURCE_GREEN : "ВызватьИсключение",
    });
  });
  writeFileSync(
    file,
    `${good}\nПроцедура ДругойОбработчик()\n\tВызватьИсключение "Стоп";\nКонецПроцедуры\n`,
  );
  return [...results, sourceControl(root, "обратная проверка: исключение в другой процедуре")];
}

function checkXmlTexts(): Result[] {
  const xml = ["<a><b></a>", "<a/><a/>", "<a>x & y</a>", "<a b=1/>", "<a>"];
  const good =
    '<?xml version="1.0"?><a b="&amp; &#x20;"><!-- & --><c/><![CDATA[&]]>&#9;&#x1F600;</a>';
  const moreXml = [
    '<a x="1" x="2"/>',
    "<a>&#0;</a>",
    '<a b="&#xD800;"/>',
    "<a>&#x110000;</a>",
    "<a/><![CDATA[outside]]>",
    "<![CDATA[outside]]><a/>",
    "<?xml?><a/>",
    "<a>bad]]></a>",
  ];
  return [
    report(
      "неправильный XML пяти видов",
      xml.every((text) => xmlProblem(text) !== null),
    ),
    report(
      "недопустимые атрибуты, символы, CDATA и декларация XML",
      moreXml.every((text) => xmlProblem(text) !== null),
    ),
    report("обратная проверка: правильный XML", xmlProblem(good) === null),
  ];
}

function checkTexts(): Result[] {
  const refusals = [
    "Отказ = Истина;",
    "Если Х Тогда Отказ=Истина; КонецЕсли;",
    "А = 1;\n\tОтказ = Не Х;",
    "#КонецЕсли\n\tОтказ = Истина;",
    "#Область Проверка\n\tОтказ = Истина;",
    "~Метка: Отказ = Истина;",
  ];
  const allowed = [
    "Если Отказ = Истина Тогда",
    "// Отказ = Истина",
    'Т = "; Отказ = Истина";',
    "Отказ = Ложь;",
  ];
  return [
    report("отказ в тексте модуля шести видов", refusals.every(refuses)),
    report("обратная проверка: сравнение, комментарий, строка и Ложь", !allowed.some(refuses)),
    report("Java 17 вместо 21", javaProblem('openjdk version "17.0.1"') !== null),
    report("обратная проверка: Java 21", javaProblem('openjdk version "21.0.5"') === null),
    report("зелёный итог без gitleaks", verdict("skipped").includes("кроме секретов")),
  ];
}

export function checkRepository(sourceDir: string, tools: Tools): Result[] {
  return [
    ...checkStagedIndex(),
    ...checkMessages(),
    ...checkSecretPlaces(),
    ...checkTags(),
    ...checkTestFiles(sourceDir, tools),
    ...checkTestReceipts(sourceDir, tools),
    ...checkPushGuard(repositoryCopy(), git, report),
    ...checkXmlGate(),
    ...checkPostingPolicy(),
    ...checkObjectIdentities(),
    ...checkIdentityControls(),
    ...checkXmlTexts(),
    ...checkTexts(),
  ];
}
