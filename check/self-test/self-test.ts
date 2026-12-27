// Самопроверка (--self-test): портит временную копию каждым способом по очереди
// и доказывает, что именно свои ворота на этой поломке падают.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  BOM,
  COMMON_MODULE,
  copyTree,
  EXAMPLE_DIR,
  fail,
  FORM_MODULE,
  type GateName,
  type GATES,
  hasBom,
  listBsl,
  tempDir,
  type Tools,
} from "../core.ts";
import { checkFormat } from "../format.ts";
import {
  checkEncoding,
  checkPhoneLength,
  checkSecrets,
  checkVersion,
  diskSources,
  gitleaksAvailable,
  PHONE_LENGTH,
} from "../gates.ts";
import { checkSourceXml } from "../identity.ts";
import { checkLint } from "../lint.ts";
import { checkPolicy } from "../source.ts";
import { checkTest } from "../test.ts";
import {
  checkArguments,
  checkGatesCli,
  checkInstallCache,
  checkReleaseFiles,
  checkTestReason,
} from "./self-test-cli.ts";
import { checkRepository, FAKE_TOKEN } from "./self-test-repo.ts";
import type { Result } from "./self-test-repo-tools.ts";
import { LEGACY_XML_BYTES } from "./self-test-source.ts";
import { checkFullCommand, type FullBreakage } from "./self-test-unit.ts";

/** Название ворот так, как его печатает полный прогон. */
type GateTitle = (typeof GATES)[GateName][number];

interface GateCase {
  readonly title: string;
  readonly expected: GateTitle;
  /** Правило линтера, которое обязано быть среди замечаний, когда случай про одно правило. */
  readonly diagnostic?: string;
  /** Порча затрагивает .bsl? Если нет, медленный BSL-набор не может изменить свой вердикт. */
  readonly touchesBsl: boolean;
  readonly corrupt: (copy: string) => void;
}

/** Шаблон, а не буквальный текст: то же правило может быть записано в одну строку или в несколько. */
const PHONE_RULE = /(Проведение\s+И\s+ПустаяСтрока\(\s*Телефон\s*\));/u;
const PHONE_AND = /(Проведение\s+)И(\s+ПустаяСтрока\(\s*Телефон)/u;
/** Первое сообщение модуля формы, как бы ни называлась его переменная. */
const SEND_MESSAGE = /([\p{L}_][\p{L}\p{N}_]*)\.Сообщить\(\);/u;

function replaceInFile(file: string, original: string | RegExp, broken: string): void {
  const text = readFileSync(file, "utf8");
  const corrupted = text.replace(original, broken);
  if (corrupted === text)
    fail(`Самопроверка: в ${path.basename(file)} не найден ожидаемый текст «${String(original)}».`);
  writeFileSync(file, corrupted);
}

const FORM_XML = path.join(path.dirname(path.dirname(FORM_MODULE)), "Form.xml");

const FORMAT_CASE = "отступ в 4 пробела вместо табуляции в модуле формы";
const TEST_CASE = "в правиле телефон И заменено на ИЛИ (логика сломана)";
const ENCODING_CASE = "общий модуль пересохранён без BOM (Конфигуратор выгружает с BOM)";
const PHONE_CASE = "реквизит «Телефон» укорочен до 10 знаков";
const VERSION_CASE = "версия в Configuration.xml не совпадает с CHANGELOG.md";
const XML_CASE = "в XML формы потерян закрывающий тег";
const XML_BYTES_CASE = "XML с неверными байтами UTF-8";
const POLICY_CASE = "модуль формы запрещает проведение (Отказ = Истина)";
const SECRETS_CASE = "в файл попал фейковый токен вида ghp_…";
const PHONE_GATE = "Длина телефона";

/**
 * Каждый случай портит временную копию ровно одним способом. Самопроверка затем доказывает,
 * что названные ворота падают именно на этой поломке — так каждые ворота подтверждают своё место.
 */
const GATE_CASES: readonly GateCase[] = [
  {
    title: FORMAT_CASE,
    expected: "Формат",
    touchesBsl: true,
    corrupt: (copy) => {
      replaceInFile(
        path.join(copy, FORM_MODULE),
        "\tПроведение = ПараметрыЗаписи",
        "    Проведение = ПараметрыЗаписи",
      );
    },
  },
  {
    title: TEST_CASE,
    expected: "Тест",
    touchesBsl: true,
    corrupt: (copy) => {
      replaceInFile(path.join(copy, COMMON_MODULE), PHONE_AND, "$1ИЛИ$2");
    },
  },
  {
    title: "пропущена точка с запятой в конце выражения",
    expected: "Линтер",
    touchesBsl: true,
    corrupt: (copy) => {
      replaceInFile(path.join(copy, COMMON_MODULE), PHONE_RULE, "$1");
    },
  },
  {
    title: "в модуле формы вызов «Сообщить» вместо СообщениеПользователю",
    expected: "Линтер",
    diagnostic: "DeprecatedMessage",
    touchesBsl: true,
    corrupt: (copy) => {
      replaceInFile(path.join(copy, FORM_MODULE), SEND_MESSAGE, "Сообщить($1.Текст);");
    },
  },
  {
    title: ENCODING_CASE,
    expected: "Кодировка",
    touchesBsl: true,
    corrupt: (copy) => {
      const file = path.join(copy, COMMON_MODULE);
      const bytes = readFileSync(file);
      if (!hasBom(bytes)) {
        fail("Самопроверка: в исходном файле нет BOM — нечего снимать.");
      }
      writeFileSync(file, bytes.subarray(BOM.length));
    },
  },
  {
    title: "общий модуль пересохранён с оконными концами строк CRLF",
    expected: "Кодировка",
    touchesBsl: true,
    corrupt: (copy) => {
      const file = path.join(copy, COMMON_MODULE);
      const text = readFileSync(file, "utf8");
      writeFileSync(file, text.replace(/\n/g, "\r\n"));
    },
  },
  {
    title: PHONE_CASE,
    expected: PHONE_GATE,
    touchesBsl: false,
    corrupt: (copy) => {
      const file = path.join(copy, "Documents", "ЗаказПокупателя.xml");
      const text = readFileSync(file, "utf8");
      const corrupted = text.replace(PHONE_LENGTH, (_match, prefix: string) => `${prefix}10`);
      if (corrupted === text) fail("Самопроверка: не удалось укоротить реквизит «Телефон».");
      writeFileSync(file, corrupted);
    },
  },
  {
    title: VERSION_CASE,
    expected: "Версия",
    touchesBsl: false,
    corrupt: (copy) => {
      const file = path.join(copy, "Configuration.xml");
      const text = readFileSync(file, "utf8");
      const corrupted = text.replace(/<Version>[^<]*<\/Version>/u, "<Version>9.9.9</Version>");
      if (corrupted === text) fail("Самопроверка: в Configuration.xml нет тега <Version>.");
      writeFileSync(file, corrupted);
    },
  },
  {
    title: XML_CASE,
    expected: "XML",
    touchesBsl: false,
    corrupt: (copy) => {
      replaceInFile(path.join(copy, FORM_XML), "</ChildItems>", "");
    },
  },
  {
    title: XML_BYTES_CASE,
    expected: "XML",
    touchesBsl: false,
    corrupt: (copy) => {
      writeFileSync(path.join(copy, "legacy.xml"), LEGACY_XML_BYTES);
    },
  },
  {
    title: "исключение непосредственно в ПередЗаписью",
    expected: "Политика",
    touchesBsl: true,
    corrupt: (copy) => {
      replaceInFile(
        path.join(copy, FORM_MODULE),
        SEND_MESSAGE,
        '$&\n\t\tВызватьИсключение "Стоп";',
      );
    },
  },
  {
    title: POLICY_CASE,
    expected: "Политика",
    touchesBsl: true,
    corrupt: (copy) => {
      replaceInFile(path.join(copy, FORM_MODULE), SEND_MESSAGE, "$&\n\t\tОтказ = Истина;");
    },
  },
  {
    title: SECRETS_CASE,
    expected: "Секреты",
    touchesBsl: false,
    corrupt: (copy) => {
      mkdirSync(path.join(copy, "config"), { recursive: true });
      writeFileSync(path.join(copy, "config", "demo.env"), `GITHUB_TOKEN=${FAKE_TOKEN}\n`);
    },
  },
];

/**
 * Каждый `--gate <имя>` проверяется поломкой, которая уже есть в наборе: CLI обязан упасть
 * на своих воротах и отказать с кодом 1. `source` получает поломку на каждые из входящих
 * в него ворот; полнота по всем именам GATES проверяется в checkGatesCli.
 */
const GATE_CLI_CASES: readonly { gate: GateName; title: string; says: string }[] = [
  {
    gate: "format",
    title: FORMAT_CASE,
    says: "Формат: выполните",
  },
  {
    gate: "lint",
    title: "пропущена точка с запятой в конце выражения",
    says: "[SemicolonPresence]",
  },
  {
    gate: "test",
    title: TEST_CASE,
    says: "Тест: oscript завершился",
  },
  {
    gate: "secrets",
    title: SECRETS_CASE,
    says: "gitleaks нашёл утечку",
  },
  {
    gate: "version",
    title: VERSION_CASE,
    says: "разнобой",
  },
  {
    gate: "source",
    title: ENCODING_CASE,
    says: "нет BOM UTF-8",
  },
  {
    gate: "source",
    title: PHONE_CASE,
    says: "платформа молча обрежет номер",
  },
  {
    gate: "source",
    title: XML_CASE,
    says: "лишний или не тот закрывающий тег",
  },
  {
    gate: "source",
    title: XML_BYTES_CASE,
    says: "legacy.xml — содержимое не является корректным UTF-8",
  },
  {
    gate: "source",
    title: "исключение непосредственно в ПередЗаписью",
    says: "ВызватьИсключение",
  },
  {
    gate: "source",
    title: POLICY_CASE,
    says: "модуль устанавливает «Отказ»",
  },
];

/** Порча существующего случая, выбранная по его заголовку, чтобы ничего не писать дважды. */
function corruptOf(title: string): (copy: string) => void {
  const found = GATE_CASES.find((testCase) => testCase.title === title);
  if (found === undefined)
    fail(`Самопроверка: для ключа --gate нет существующей поломки «${title}».`);
  return found.corrupt;
}

function fullCase(title: string, gate: string, says: string): FullBreakage {
  return { title: gate, says, corrupt: corruptOf(title) };
}

const FULL_PLAN = {
  encoding: fullCase(ENCODING_CASE, "Кодировка", "нет BOM UTF-8"),
  secrets: fullCase(SECRETS_CASE, "Секреты", "gitleaks нашёл утечку"),
  combined: [
    fullCase(PHONE_CASE, PHONE_GATE, "платформа молча обрежет номер"),
    fullCase(VERSION_CASE, "Версия", "разнобой"),
    fullCase(XML_CASE, "XML формы", "лишний или не тот закрывающий тег"),
    fullCase(
      XML_BYTES_CASE,
      "XML legacy.xml",
      "legacy.xml — содержимое не является корректным UTF-8",
    ),
    fullCase(FORMAT_CASE, "Формат", "Формат: выполните"),
    fullCase(POLICY_CASE, "Политика", "модуль устанавливает «Отказ»"),
    fullCase(
      "в модуле формы вызов «Сообщить» вместо СообщениеПользователю",
      "Линтер",
      "[DeprecatedMessage]",
    ),
    fullCase(TEST_CASE, "Тест", "Тест: oscript завершился"),
  ],
};

type NamedCheck = readonly [GateTitle, () => boolean];

/** Прогоняет ворота по очереди и возвращает названия упавших. */
function failedOf(checks: readonly NamedCheck[]): GateTitle[] {
  return checks.filter(([, passes]) => !passes()).map(([title]) => title);
}

/** Что проверяют: папка выгрузки и папка, где лежит CHANGELOG.md. */
interface Place {
  readonly dir: string;
  readonly root: string;
}

/** Ворота, которым не нужны инструменты для BSL. */
function textSuite({ dir, root }: Place): GateTitle[] {
  return failedOf([
    ["Кодировка", () => checkEncoding(diskSources(listBsl(dir)))],
    [PHONE_GATE, () => checkPhoneLength(dir)],
    ["Версия", () => checkVersion(dir, root)],
    ["Секреты", () => checkSecrets(false, [dir]) !== "leak"],
    ["XML", () => checkSourceXml(dir)],
    ["Политика", () => checkPolicy(dir)],
  ]);
}

function gateSuite(place: Place, tools: Tools, seen?: Set<string>): GateTitle[] {
  const { dir } = place;
  const bslSuite: readonly NamedCheck[] = [
    ["Тест", () => checkTest(dir, tools)],
    ["Формат", () => checkFormat(dir, tools, false)],
    ["Линтер", () => checkLint(dir, tools, seen)],
  ];
  return [...textSuite(place), ...failedOf(bslSuite)];
}

/** Папка с одним CHANGELOG.md: у неё нет .git, поэтому тег здесь не проверяется. */
function changelogRoot(): string {
  const root = tempDir("order-phone-selfroot-");
  const changelog = path.join(EXAMPLE_DIR, "CHANGELOG.md");
  if (existsSync(changelog)) cpSync(changelog, path.join(root, "CHANGELOG.md"));
  return root;
}

/** Какие ворота упали на испорченной копии; `seen` собирает замечания линтера. */
function failedOnCopy(testCase: GateCase, place: Place, run: SelfTest): GateTitle[] {
  if (testCase.touchesBsl) return gateSuite(place, run.tools, run.seen);
  const failed = textSuite(place);
  console.log(
    "Формат, линтер и тест не перезапускаем: поломка не трогает .bsl, на чистой копии они зелёные.",
  );
  return failed;
}

interface SelfTest {
  readonly tools: Tools;
  readonly seen: Set<string>;
}

/** Почему поломка не засчитана; null, когда её поймали нужные ворота нужным правилом. */
function missedBy(
  { expected, diagnostic }: GateCase,
  failed: readonly GateTitle[],
  seen: ReadonlySet<string>,
): string | null {
  if (!failed.includes(expected))
    return `«${expected}» не поймала свою поломку (упали: ${failed.join(", ") || "никто"}).`;
  if (diagnostic !== undefined && !seen.has(diagnostic))
    return `линтер упал, но без замечания ${diagnostic}.`;
  return null;
}

function caughtBy(expected: GateTitle, failed: readonly GateTitle[]): string {
  const others = failed.filter((gate) => gate !== expected);
  return others.length === 0
    ? `упали только «${expected}» — как и задумано.`
    : `«${expected}» поймала; кроме неё упали: ${others.join(", ")}.`;
}

/** Портит копию одним способом. true — поломка поймана, null — gitleaks не подключён, случай пропущен. */
function runCase(testCase: GateCase, place: Place, tools: Tools): boolean | null {
  const { title, expected } = testCase;
  if (expected === "Секреты" && !gitleaksAvailable()) {
    console.log(`\n=== Поломка: ${title} — пропуск: gitleaks не подключён ===`);
    return null;
  }
  console.log(`\n=== Поломка: ${title} (должны поймать «${expected}») ===`);
  const copy = copyTree(place.dir, "order-phone-self-");
  testCase.corrupt(copy);
  const seen = new Set<string>();
  const failed = failedOnCopy(testCase, { dir: copy, root: place.root }, { tools, seen });
  const missed = missedBy(testCase, failed, seen);
  if (missed === null) console.log(`Самопроверка: ${caughtBy(expected, failed)}`);
  else console.error(`Самопроверка: ${missed}`);
  return missed === null;
}

/** Обратные проверки: исправный вход обязан пройти. */
function controlsPassed(repository: readonly Result[]): boolean {
  const controls = repository.filter((result) => result.control);
  const passed = controls.filter((result) => result.ok).length;
  console.log(
    `\nОбратные проверки: ${String(passed)} из ${String(controls.length)} исправных входов прошли.`,
  );
  return passed === controls.length;
}

function printSummary(broken: readonly boolean[], skipped: number, allOk: boolean): void {
  if (skipped > 0) {
    console.log(
      `\nСамопроверка: пропущено поломок — ${String(skipped)}: gitleaks не подключён, ворота «Секреты» не проверялись.`,
    );
  }
  const caught = broken.filter(Boolean).length;
  const summary = `Самопроверка: ${String(caught)} из ${String(broken.length)} поломок поймано`;
  if (allOk) console.log(`\n${summary}.`);
  else console.error(`\n${summary} — не каждая поломка поймана.`);
}

/** Все поломки по очереди; примеры вывода в docs/gates-examples.md. */
function runBreakages(place: Place, tools: Tools): boolean {
  const cases = GATE_CASES.map((testCase) => runCase(testCase, place, tools));
  const gateCli = checkGatesCli(
    place.dir,
    GATE_CLI_CASES.map((entry) => ({ ...entry, corrupt: corruptOf(entry.title) })),
  );
  const repository = [...checkFullCommand(FULL_PLAN, tools), ...checkRepository(place.dir, tools)];
  const ran = cases.filter((result) => result !== null);
  const broken = [
    ...ran,
    ...checkArguments(),
    ...checkReleaseFiles(),
    checkInstallCache(tools),
    checkTestReason(place.dir, tools),
    ...gateCli.ok,
    ...repository.filter(({ control, skipped }) => !control && !skipped).map(({ ok }) => ok),
  ];
  const skipped =
    cases.length -
    ran.length +
    gateCli.skipped +
    repository.filter((result) => result.skipped).length;
  const allOk = controlsPassed(repository) && !broken.includes(false);
  printSummary(broken, skipped, allOk);
  return allOk;
}

export function runSelfTest(sourceDir: string, tools: Tools): boolean {
  const root = changelogRoot();
  // Копия, которая падает ещё до всякой порчи, ничего бы не доказала.
  const pre = gateSuite({ dir: copyTree(sourceDir, "order-phone-self-"), root }, tools);
  if (pre.length === 0) return runBreakages({ dir: sourceDir, root }, tools);
  console.error(`Самопроверка не запускается: ворота падают ещё до порчи — ${pre.join(", ")}.`);
  return false;
}
