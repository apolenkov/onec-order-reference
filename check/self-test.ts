// Самопроверка (--self-test): портит временную копию каждым способом по очереди
// и доказывает, что именно свои ворота на этой поломке падают.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  COMMON_MODULE,
  EXAMPLE_DIR,
  FORM_MODULE,
  copyTree,
  fail,
  listBsl,
  tempDir,
  type GateName,
  type Tools,
} from "./core.ts";
import { checkFormat } from "./format.ts";
import {
  PHONE_LENGTH,
  checkEncoding,
  checkPhoneLength,
  checkSecrets,
  checkVersion,
  diskSources,
  gitleaksAvailable,
} from "./gates.ts";
import { checkLint } from "./lint.ts";
import { checkArguments, checkGatesCli, checkReleaseFiles, checkTestReason } from "./self-test-cli.ts";
import { FAKE_TOKEN, checkRepository } from "./self-test-repo.ts";
import { checkPolicy, checkXml } from "./source.ts";
import { checkTest } from "./test.ts";

type ReportedGateName =
  | "Кодировка"
  | "Секреты"
  | "Длина телефона"
  | "Версия"
  | "XML"
  | "Политика"
  | "Формат"
  | "Линтер"
  | "Тест";

interface GateCase {
  readonly title: string;
  readonly expected: ReportedGateName;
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

/**
 * Каждый случай портит временную копию ровно одним способом. Самопроверка затем доказывает,
 * что названные ворота падают именно на этой поломке — так каждые ворота подтверждают своё место.
 */
const GATE_CASES: readonly GateCase[] = [
  {
    title: "отступ в 4 пробела вместо табуляции в модуле формы",
    expected: "Формат",
    touchesBsl: true,
    corrupt: (copy) =>
      replaceInFile(
        path.join(copy, FORM_MODULE),
        "\tПроведение = ПараметрыЗаписи",
        "    Проведение = ПараметрыЗаписи",
      ),
  },
  {
    title: "в правиле телефон И заменено на ИЛИ (логика сломана)",
    expected: "Тест",
    touchesBsl: true,
    corrupt: (copy) =>
      replaceInFile(path.join(copy, COMMON_MODULE), PHONE_AND, "$1ИЛИ$2"),
  },
  {
    title: "пропущена точка с запятой в конце выражения",
    expected: "Линтер",
    touchesBsl: true,
    corrupt: (copy) =>
      replaceInFile(path.join(copy, COMMON_MODULE), PHONE_RULE, "$1"),
  },
  {
    title: "в модуле формы вызов «Сообщить» вместо СообщениеПользователю",
    expected: "Линтер",
    diagnostic: "DeprecatedMessage",
    touchesBsl: true,
    corrupt: (copy) =>
      replaceInFile(path.join(copy, FORM_MODULE), SEND_MESSAGE, "Сообщить($1.Текст);"),
  },
  {
    title: "общий модуль пересохранён без BOM (Конфигуратор выгружает с BOM)",
    expected: "Кодировка",
    touchesBsl: true,
    corrupt: (copy) => {
      const file = path.join(copy, COMMON_MODULE);
      const bytes = readFileSync(file);
      if (!(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)) {
        fail("Самопроверка: в исходном файле нет BOM — нечего снимать.");
      }
      writeFileSync(file, bytes.subarray(3));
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
    title: "реквизит «Телефон» укорочен до 10 знаков",
    expected: "Длина телефона",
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
    title: "версия в Configuration.xml не совпадает с CHANGELOG.md",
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
    title: "в XML формы потерян закрывающий тег",
    expected: "XML",
    touchesBsl: false,
    corrupt: (copy) => replaceInFile(path.join(copy, FORM_XML), "</ChildItems>", ""),
  },
  {
    title: "модуль формы запрещает проведение (Отказ = Истина)",
    expected: "Политика",
    touchesBsl: true,
    corrupt: (copy) =>
      replaceInFile(path.join(copy, FORM_MODULE), SEND_MESSAGE, "$&\n\t\tОтказ = Истина;"),
  },
  {
    title: "в файл попал фейковый токен вида ghp_…",
    expected: "Секреты",
    touchesBsl: false,
    corrupt: (copy) => {
      mkdirSync(path.join(copy, "config"), { recursive: true });
      writeFileSync(
        path.join(copy, "config", "demo.env"),
        `GITHUB_TOKEN=${FAKE_TOKEN}\n`,
      );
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
    title: "отступ в 4 пробела вместо табуляции в модуле формы",
    says: "Формат: выполните",
  },
  {
    gate: "lint",
    title: "пропущена точка с запятой в конце выражения",
    says: "[SemicolonPresence]",
  },
  {
    gate: "test",
    title: "в правиле телефон И заменено на ИЛИ (логика сломана)",
    says: "Тест: oscript завершился",
  },
  {
    gate: "secrets",
    title: "в файл попал фейковый токен вида ghp_…",
    says: "gitleaks нашёл утечку",
  },
  {
    gate: "version",
    title: "версия в Configuration.xml не совпадает с CHANGELOG.md",
    says: "разнобой",
  },
  {
    gate: "source",
    title: "общий модуль пересохранён без BOM (Конфигуратор выгружает с BOM)",
    says: "нет BOM UTF-8",
  },
  {
    gate: "source",
    title: "реквизит «Телефон» укорочен до 10 знаков",
    says: "платформа молча обрежет номер",
  },
  {
    gate: "source",
    title: "в XML формы потерян закрывающий тег",
    says: "лишний или не тот закрывающий тег",
  },
  {
    gate: "source",
    title: "модуль формы запрещает проведение (Отказ = Истина)",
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

/** Ворота, которым не нужны инструменты для BSL. */
function textSuite(dir: string, root: string): ReportedGateName[] {
  const failed: ReportedGateName[] = [];
  if (!checkEncoding(diskSources(listBsl(dir)))) failed.push("Кодировка");
  if (!checkPhoneLength(dir)) failed.push("Длина телефона");
  if (!checkVersion(dir, root)) failed.push("Версия");
  if (checkSecrets(false, [dir]) === "leak") failed.push("Секреты");
  if (!checkXml(dir)) failed.push("XML");
  if (!checkPolicy(dir)) failed.push("Политика");
  return failed;
}

function gateSuite(dir: string, root: string, tools: Tools, seen?: Set<string>): ReportedGateName[] {
  const failed = textSuite(dir, root);
  if (!checkTest(dir, tools)) failed.push("Тест");
  if (!checkFormat(dir, tools, false)) failed.push("Формат");
  if (!checkLint(dir, tools, seen)) failed.push("Линтер");
  return failed;
}

export function runSelfTest(sourceDir: string, tools: Tools): boolean {
  const root = tempDir("order-phone-selfroot-");
  const changelog = path.join(EXAMPLE_DIR, "CHANGELOG.md");
  if (existsSync(changelog)) cpSync(changelog, path.join(root, "CHANGELOG.md"));
  const clean = copyTree(sourceDir, "order-phone-self-");
  // Копия, которая падает ещё до всякой порчи, ничего бы не доказала.
  const pre = gateSuite(clean, root, tools);
  if (pre.length > 0) {
    console.error(`Самопроверка не запускается: ворота падают ещё до порчи — ${pre.join(", ")}.`);
    return false;
  }
  let allOk = true;
  let caught = 0;
  let checked = 0;
  let skipped = 0;
  for (const testCase of GATE_CASES) {
    if (testCase.expected === "Секреты" && !gitleaksAvailable()) {
      console.log(`\n=== Поломка: ${testCase.title} — пропуск: gitleaks не подключён ===`);
      skipped += 1;
      continue;
    }
    console.log(`\n=== Поломка: ${testCase.title} (должны поймать «${testCase.expected}») ===`);
    const copy = copyTree(sourceDir, "order-phone-self-");
    testCase.corrupt(copy);
    let failed: ReportedGateName[];
    const seen = new Set<string>();
    if (testCase.touchesBsl) {
      failed = gateSuite(copy, root, tools, seen);
    } else {
      failed = textSuite(copy, root);
      console.log("Формат, линтер и тест не перезапускаем: поломка не трогает .bsl, на чистой копии они зелёные.");
    }
    checked += 1;
    if (!failed.includes(testCase.expected)) {
      console.error(
        `Самопроверка: «${testCase.expected}» не поймала свою поломку (упали: ${failed.join(", ") || "никто"}).`,
      );
      allOk = false;
    } else if (testCase.diagnostic !== undefined && !seen.has(testCase.diagnostic)) {
      console.error(`Самопроверка: линтер упал, но без замечания ${testCase.diagnostic}.`);
      allOk = false;
    } else if (failed.length === 1) {
      caught += 1;
      console.log(`Самопроверка: упали только «${testCase.expected}» — как и задумано.`);
    } else {
      caught += 1;
      console.log(
        `Самопроверка: «${testCase.expected}» поймала; кроме неё упали: ${failed.filter((gate) => gate !== testCase.expected).join(", ")}.`,
      );
    }
  }
  const gateCli = checkGatesCli(
    sourceDir,
    GATE_CLI_CASES.map((entry) => ({ ...entry, corrupt: corruptOf(entry.title) })),
  );
  skipped += gateCli.skipped;
  const repository = checkRepository(sourceDir, tools);
  const controls = repository.filter((result) => result.control);
  skipped += repository.filter((result) => result.skipped).length;
  const cli = [
    ...checkArguments(),
    ...checkReleaseFiles(),
    checkTestReason(sourceDir, tools),
    ...gateCli.ok,
    ...repository.filter((result) => !result.control && !result.skipped).map((result) => result.ok),
  ];
  checked += cli.length;
  caught += cli.filter(Boolean).length;
  const passed = controls.filter((result) => result.ok).length;
  console.log(`\nОбратные проверки: ${String(passed)} из ${String(controls.length)} исправных входов прошли.`);
  if (cli.includes(false) || passed !== controls.length) allOk = false;
  if (skipped > 0) {
    console.log(
      `\nСамопроверка: пропущено поломок — ${String(skipped)}: gitleaks не подключён, ворота «Секреты» не проверялись.`,
    );
  }
  const summary = `Самопроверка: ${String(caught)} из ${String(checked)} поломок поймано`;
  if (allOk) {
    console.log(`\n${summary}.`);
  } else {
    console.error(`\n${summary} — не каждая поломка поймана.`);
  }
  return allOk;
}
