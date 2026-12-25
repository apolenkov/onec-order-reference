#!/usr/bin/env node
// Одна команда проверяет пример order-phone: кодировка, секреты, длина телефона, версия,
// формат BSL, линтер BSL и тест OneScript. Этот файл — только точка входа:
// код живёт в check/<тема>.ts (core, install, format, lint, test, gates, self-test).
// Используется только стандартная библиотека Node.js. Вывод для человека нарочно на русском.
// Использование: node check.ts [--dir <выгрузка>] [--fix] [--self-test] [--install]
//                     [--fast] [--staged] [--message <файл>] [--gate <имя>] [--require-secrets]
// Полный прогон отчитывается по всем воротам: упавшие не останавливают следующие.
// --fast запускает только быстрые ворота (кодировка + секреты) для хука pre-commit;
// --staged ограничивает их содержимым индекса; --message проверяет файл сообщения коммита
// (хук commit-msg). Полный набор: кодировка, секреты, длина телефона, версия, XML, политика, формат, линтер и тест.
// --gate <имя> для CI запускает одни названные ворота полного прогона: format, lint, test,
// secrets, version или source (кодировка + длина телефона + XML + политика); каждому имени нужны только свои
// инструменты; --install --gate <имя> скачивает только нужное этим воротам. --gate отвергает
// --fast, --staged, --fix, --self-test и --message; --gate secrets без gitleaks —
// это отказ с кодом 1, а не пропуск.
// --self-test доказывает, что каждые ворота падают на своей поломке и больше ничего не нужно.
// Переменные окружения: JAVA, OSCRIPT, BSLLS_JAR, BSLLS_FORMAT_JAR, GITLEAKS, GATES_FILES.
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  EXAMPLE_DIR,
  GATES,
  GATE_LIST,
  REPO_ROOT,
  fail,
  gateByName,
  listBsl,
  requireFile,
  resolveTools,
  type GateName,
  type Tools,
} from "./check/core.ts";
import { checkFormat } from "./check/format.ts";
import {
  checkEncoding,
  checkMessage,
  checkPhoneLength,
  checkSecrets,
  checkVersion,
  diskSources,
  gitleaksAvailable,
  stagedSources,
  verdict,
} from "./check/gates.ts";
import { install } from "./check/install.ts";
import { checkLint } from "./check/lint.ts";
import { runSelfTest } from "./check/self-test.ts";
import { checkPolicy, checkXml } from "./check/source.ts";
import { checkTest } from "./check/test.ts";

interface Options {
  readonly dir: string;
  readonly fix: boolean;
  readonly selfTest: boolean;
  readonly install: boolean;
  readonly fast: boolean;
  readonly staged: boolean;
  readonly message: string | null;
  readonly gate: GateName | null;
  readonly requireSecrets: boolean;
}

function dirAfter(argv: readonly string[], index: number): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    return fail("После --dir нужна папка выгрузки, например: --dir start");
  }
  const resolved = path.resolve(value);
  if (!existsSync(resolved)) fail(`Папка выгрузки не найдена: ${resolved}`);
  return resolved;
}

function valueAfter(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) return fail(`После ${flag} нужен аргумент.`);
  return value;
}

/** Всё, что не известный флаг и не значение --dir, --message или --gate, отвергается, а не игнорируется. */
function refuseExtra(argv: readonly string[], known: ReadonlySet<string>): void {
  const extra = argv.find((arg, index) => {
    const isValue = ["--dir", "--message", "--gate"].includes(argv[index - 1] ?? "") && !arg.startsWith("--");
    return !isValue && !known.has(arg);
  });
  if (extra !== undefined) {
    fail(`Неизвестный или лишний аргумент «${extra}». Известные ключи: ${[...known].join(", ")}.`);
  }
}

/** Одно имя после --gate; отсутствующее или неизвестное имя — отказ, а не значение по умолчанию. */
function gateName(argv: readonly string[]): GateName | null {
  const index = argv.indexOf("--gate");
  if (index < 0) return null;
  if (argv.lastIndexOf("--gate") !== index)
    fail(`Ключ --gate передают один раз — имя ворот тоже одно: ${GATE_LIST}.`);
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--"))
    return fail(`После --gate нужно имя ворот: ${GATE_LIST}. Пример: node check.ts --gate format`);
  const name = gateByName(value);
  if (name === null)
    return fail(`Неизвестное имя ворот «${value}». После --gate пишут одно из: ${GATE_LIST}.`);
  return name;
}

/** `npm run check --self-test` (без «--») оставляет флаг себе: до проверок доходит только npm_config_*. */
function refuseSwallowedByNpm(known: ReadonlySet<string>): void {
  const flag = [...known].find(
    (name) => process.env[`npm_config_${name.slice(2).replaceAll("-", "_")}`] !== undefined,
  );
  if (flag !== undefined) {
    fail(`Ключ ${flag} забрал npm, до проверок он не дошёл. Пишите так: npm run check -- ${flag}`);
  }
}

function parseArgs(argv: readonly string[]): Options {
  const known = new Set([
    "--dir",
    "--fix",
    "--self-test",
    "--install",
    "--fast",
    "--staged",
    "--message",
    "--gate",
    "--require-secrets",
  ]);
  refuseExtra(argv, known);
  refuseSwallowedByNpm(known);
  const fix = argv.includes("--fix");
  const selfTest = argv.includes("--self-test");
  const install = argv.includes("--install");
  const fast = argv.includes("--fast");
  const staged = argv.includes("--staged");
  const gate = gateName(argv);
  const requireSecrets = argv.includes("--require-secrets");
  const dirIndex = argv.indexOf("--dir");
  const messageIndex = argv.indexOf("--message");
  const message =
    messageIndex < 0
      ? null
      : requireFile(valueAfter(argv, messageIndex, "--message"), "hook передаёт файл сообщения.");
  if (gate !== null) {
    const conflict = [
      ["--fast", fast],
      ["--staged", staged],
      ["--fix", fix],
      ["--self-test", selfTest],
      ["--message", message !== null],
      ["--require-secrets", requireSecrets],
    ].find(([, on]) => on);
    if (conflict !== undefined)
      fail(
        `--gate не сочетается с ${conflict[0]}: --gate — это отдельные ворота для CI ` +
          `(${GATE_LIST}), остальные ключи ведут другие прогоны. Уберите ${conflict[0]}.`,
      );
  }
  const modes: readonly (readonly [string, boolean, readonly string[]])[] = [
    ["--message", message !== null, ["--install", "--self-test", "--fast", "--staged", "--fix", "--dir", "--require-secrets"]],
    ["--install", install, ["--self-test", "--fast", "--staged", "--fix", "--dir", "--require-secrets"]],
    ["--self-test", selfTest, ["--fast", "--staged", "--fix", "--require-secrets"]],
    ["--fast", fast, ["--fix", "--require-secrets"]],
    ["--staged", staged, ["--dir", "--fix", "--require-secrets"]],
    ["--require-secrets", requireSecrets, ["--fix"]],
  ];
  for (const [mode, enabled, incompatible] of modes) {
    const other = enabled ? incompatible.find((flag) => argv.includes(flag)) : undefined;
    if (other !== undefined) fail(`${mode} не сочетается с ${other}: один режим иначе оставит другой невыполненным.`);
  }
  if (staged && !fast) fail("--staged требует --fast: остальные ворота читают дерево, а не индекс.");
  return {
    dir: dirIndex < 0 ? path.join(EXAMPLE_DIR, "src") : dirAfter(argv, dirIndex),
    fix,
    selfTest,
    install,
    fast,
    staged,
    message,
    gate,
    requireSecrets,
  };
}

/** Что сканируют ворота секретов: весь репозиторий, а также выгрузку, когда --dir указывает
 * за его пределы. Другой диск Windows даёт абсолютный «относительный» путь. */
function secretsRoots(sourceDir: string): string[] {
  const relative = path.relative(REPO_ROOT, sourceDir);
  const outside = relative.startsWith("..") || path.isAbsolute(relative);
  return outside ? [REPO_ROOT, sourceDir] : [REPO_ROOT];
}

function runChecks(
  sourceDir: string,
  tools: Tools,
  fix: boolean,
  fast: boolean,
  staged: boolean,
  requireSecrets: boolean,
): boolean {
  const encodingOk = checkEncoding(staged ? stagedSources() : diskSources(listBsl(sourceDir)));
  const secrets = checkSecrets(staged, secretsRoots(sourceDir));
  if (requireSecrets && secrets === "skipped") {
    console.error("Секреты: для отправки обязателен gitleaks — проверки остановлены, отправка не разрешена.");
    return false;
  }
  if (fast) {
    const ok = encodingOk && secrets !== "leak";
    const passed = secrets === "skipped" ? "кодировка; секреты не проверялись" : "кодировка и секреты";
    if (ok) console.log(`Быстрые ворота зелёные: ${passed}.`);
    return ok;
  }
  const results = [
    encodingOk,
    secrets !== "leak",
    checkPhoneLength(sourceDir),
    checkVersion(sourceDir, REPO_ROOT),
    checkXml(sourceDir),
    checkPolicy(sourceDir),
    checkFormat(sourceDir, tools, fix),
    checkLint(sourceDir, tools),
    checkTest(sourceDir, tools),
  ];
  const ok = !results.includes(false);
  if (ok) console.log(verdict(secrets));
  return ok;
}

/**
 * `--gate <имя>`: одно задание CI выполняет ровно названные ворота полного прогона теми же
 * функциями и печатает те же строки. Нет инструментов — ворота падают: CI никогда не
 * сообщает о воротах, которые не запускал. Switch полон по GateName: ветки default нет,
 * поэтому новое имя ворот в core.ts заставляет принять решение и здесь.
 */
function runGate(gate: GateName, sourceDir: string, tools: Tools): boolean {
  let ok: boolean;
  switch (gate) {
    case "format":
      ok = checkFormat(sourceDir, tools, false);
      break;
    case "lint":
      ok = checkLint(sourceDir, tools);
      break;
    case "test":
      ok = checkTest(sourceDir, tools);
      break;
    case "secrets":
      if (!gitleaksAvailable()) {
        console.error(
          "Секреты: --gate secrets требует gitleaks, а он не найден — ворота не запускаются, " +
            "это отказ, а не «не подключены». Поставьте gitleaks " +
            "(https://github.com/gitleaks/gitleaks#installing) или задайте GITLEAKS=<путь>.",
        );
        return false;
      }
      ok = checkSecrets(false, secretsRoots(sourceDir)) === "clean";
      break;
    case "version":
      ok = checkVersion(sourceDir, REPO_ROOT);
      break;
    case "source":
      ok = !([
        checkEncoding(diskSources(listBsl(sourceDir))),
        checkPhoneLength(sourceDir),
        checkXml(sourceDir),
        checkPolicy(sourceDir),
      ].includes(false));
      break;
  }
  if (ok) console.log(`Ворота «${gate}» зелёные (${GATES[gate].join(", ")}).`);
  return ok;
}

async function main(): Promise<boolean> {
  const options = parseArgs(process.argv.slice(2));
  if (options.install) return install(options.gate);
  if (options.message !== null) return checkMessage(options.message);
  const tools = resolveTools();
  if (options.selfTest) return runSelfTest(options.dir, tools);
  if (options.gate !== null) return runGate(options.gate, options.dir, tools);
  return runChecks(options.dir, tools, options.fix, options.fast, options.staged, options.requireSecrets);
}

process.exitCode = (await main()) ? 0 : 1;
