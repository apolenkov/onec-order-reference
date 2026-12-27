// Часть самопроверки, которой нужен целый репозиторий: настоящий индекс git, теги, ворота
// сообщения, секрет вне src/, урезанные test.os и cases.json, версия Java.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { BOM, COMMON_MODULE, EXAMPLE_DIR, javaProblem, tempDir, type Tools } from "../core.ts";
import { checkVersion, gitleaksAvailable, verdict } from "../gates.ts";
import { refuses } from "../source.ts";
import { checkTest } from "../test.ts";
import { checkCommitHook } from "./self-test-commit.ts";
import { checkPushGuard } from "./self-test-push.ts";
import { git, report, repositoryCopy, type Result, runCopy, skip } from "./self-test-repo-tools.ts";
import { checkSourceRepository } from "./self-test-source.ts";
import { checkUnitModules } from "./self-test-unit.ts";

/** Собирается во время работы: буквальный токен не должен лежать в репозитории. */
export const FAKE_TOKEN = ["ghp", "7xK2pQ9mZ4vR8nL3wY6tB1cE5hJ0aU2sD4fG"].join("_");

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
  if (!gitleaksAvailable()) return [broken];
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
    title: "быстрые ворота без gitleaks",
    args: ["--fast"],
    passes: false,
    says: "для коммита обязателен gitleaks",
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
    ...checkCommitHook(FAKE_TOKEN),
    ...checkTags(),
    ...checkTestFiles(sourceDir, tools),
    ...checkTestReceipts(sourceDir, tools),
    ...checkUnitModules(tools),
    ...checkPushGuard(repositoryCopy(), git, report),
    ...checkSourceRepository(),
    ...checkTexts(),
  ];
}
