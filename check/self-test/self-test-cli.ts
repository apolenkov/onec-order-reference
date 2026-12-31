// Часть самопроверки, которая запускает программы целиком и читает их вывод: отказ check.ts
// от чужих аргументов и от ключа --gate не по правилам, падение каждых --gate на своей
// поломке и причина падения, которую печатает test.os.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  COMMON_MODULE,
  copyTree,
  EXAMPLE_DIR,
  fail,
  FORMAT_VERSION,
  GATE_NAMES,
  type GateName,
  jarFile,
  run,
  tempDir,
  type Tools,
} from "../core.ts";
import { gitleaksAvailable } from "../gates.ts";
import { recordCoverageCopy } from "./coverage-manifest.ts";

const CHECK = path.join(EXAMPLE_DIR, "check.ts");
/** Начало имени временной копии выгрузки, которую портит самопроверка. */
const COPY_PREFIX = "order-phone-self-";

interface Expectation {
  readonly title: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  /** Текст, который обязан напечатать упавший прогон. */
  readonly says: string;
}

function refusesAndSays(expected: Expectation): boolean {
  console.log(`\n=== Поломка: ${expected.title} ===`);
  const result = spawnSync(expected.command, expected.args, {
    encoding: "utf8",
    env: expected.env,
  });
  const output = `${result.stdout}${result.stderr}`;
  const line = output.split("\n").find((text) => text.includes(expected.says));
  if (result.status !== 0 && line !== undefined) {
    console.log(`${line}\nСамопроверка: отказ с кодом ${String(result.status)} — как и задумано.`);
    return true;
  }
  console.error(
    `${output}\nСамопроверка: ждали отказ с текстом «${expected.says}», код ${String(result.status)}.`,
  );
  return false;
}

/** Окружение без npm_config_*: сама самопроверка может идти из-под npm. */
function cleanEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("npm_config_")),
  );
}

/** Запуск check.ts с ошибкой в аргументах: заголовок, сами аргументы и что должен сказать отказ. */
interface BadCall {
  readonly title: string;
  readonly args: readonly string[];
  readonly says: string;
  /** Переменные окружения сверх обычных. */
  readonly env?: NodeJS.ProcessEnv;
}

const SELF_TEST = "--self-test";
const UNKNOWN_GATE = "Неизвестное имя ворот";
const BAD_CALLS: readonly BadCall[] = [
  {
    title: "--install вместе с --self-test",
    args: ["--install", SELF_TEST],
    says: "--install не сочетается с --self-test",
  },
  {
    title: "--fast вместе с --fix",
    args: ["--fast", "--fix"],
    says: "--fast не сочетается с --fix",
  },
  { title: "--staged без --fast", args: ["--staged"], says: "--staged требует --fast" },
  {
    title: "полный прогон для отправки без gitleaks",
    args: ["--require-secrets"],
    says: "для отправки обязателен gitleaks",
    env: { GITLEAKS: path.join(EXAMPLE_DIR, "no-such-gitleaks") },
  },
  { title: "лишний аргумент check.ts", args: ["лишнее"], says: "лишний аргумент «лишнее»" },
  { title: "опечатка в ключе", args: ["--selftest"], says: "лишний аргумент «--selftest»" },
  {
    title: "npm run check --self-test без «--»",
    args: [],
    says: "забрал npm",
    env: { npm_config_self_test: "true" },
  },
  { title: "неизвестное имя ворот в --gate", args: ["--gate", "чтение"], says: UNKNOWN_GATE },
  {
    title: "--gate toString (ключ из прототипа)",
    args: ["--gate", "toString"],
    says: UNKNOWN_GATE,
  },
  { title: "--gate без имени", args: ["--gate"], says: "После --gate нужно имя ворот" },
  {
    title: "две папки выгрузки в --dir",
    args: ["--gate", "source", "--dir", path.join(EXAMPLE_DIR, "src"), "--dir", "missing-export"],
    says: "Ключ --dir передают один раз",
  },
  {
    title: "--gate вместе с --fast",
    args: ["--gate", "format", "--fast"],
    says: "не сочетается с --fast",
  },
  {
    title: "--install --gate вместе с --self-test",
    args: ["--install", "--gate", "source", SELF_TEST],
    says: "не сочетается с --self-test",
  },
  {
    title: "--gate secrets без gitleaks",
    args: ["--gate", "secrets"],
    says: "--gate secrets требует gitleaks",
    env: { GITLEAKS: path.join(EXAMPLE_DIR, "no-such-gitleaks") },
  },
];

export function checkArguments(): boolean[] {
  const message = path.join(tempDir("order-phone-message-"), "message.txt");
  writeFileSync(message, "fix: проверка\n");
  const messageConflict: BadCall = {
    title: "--self-test вместе с --message",
    args: [SELF_TEST, "--message", message],
    says: "--message не сочетается с --self-test",
  };
  return [...BAD_CALLS, messageConflict].map(({ title, args, says, env }) =>
    refusesAndSays({
      title,
      command: process.execPath,
      args: [CHECK, ...args],
      env: { ...cleanEnv(), ...env },
      says,
    }),
  );
}

/** Файлы выпуска отвергают три типичные ошибки запуска: нет аргумента, форма не та, тега нет. */
export function checkReleaseFiles(): boolean[] {
  const release = path.join(EXAMPLE_DIR, "check", "release.ts");
  const run = (title: string, args: string[], says: string): boolean =>
    refusesAndSays({
      title,
      command: process.execPath,
      args: [release, ...args],
      env: cleanEnv(),
      says,
    });
  return [
    run("release.ts вызвана без тега", [], "Нужен тег вида v1.2.3"),
    run("release.ts: тег не вида v1.2.3", ["1.1.1"], "не похож на v1.2.3"),
    run("release.ts: такого тега нет", ["v9.9.9"], "Тега v9.9.9 нет в репозитории"),
  ];
}

/** Одна CLI-проверка `--gate`: существующая поломка и ворота, которые обязаны на ней упасть. */
export interface GateCliCase {
  readonly gate: GateName;
  readonly title: string;
  /** Текст, который обязан напечатать упавший прогон `check.ts --gate <имя>`. */
  readonly says: string;
  readonly corrupt: (copy: string) => void;
}

function requireAllGates(cases: readonly GateCliCase[]): void {
  const missing = GATE_NAMES.filter((name) => !cases.some((testCase) => testCase.gate === name));
  if (missing.length > 0)
    fail(`Самопроверка: не у всех имён GATES есть случай «--gate»: ${missing.join(", ")}.`);
}

/** Пойман ли случай; null — не запускался, потому что gitleaks не подключён. */
function gateCliResult(sourceDir: string, testCase: GateCliCase): boolean | null {
  const { gate, title, says } = testCase;
  if (gate === "secrets" && !gitleaksAvailable()) {
    console.log(
      `\n=== Поломка: ${title} (ключ «--gate secrets») — пропуск: gitleaks не подключён ===`,
    );
    return null;
  }
  const copy = copyTree(sourceDir, COPY_PREFIX);
  testCase.corrupt(copy);
  return refusesAndSays({
    title: `${title} — ключ «--gate ${gate}»`,
    command: process.execPath,
    args: [CHECK, "--dir", copy, "--gate", gate],
    env: cleanEnv(),
    says,
  });
}

/** Каждый `--gate <имя>` обязан упасть на своей поломке — той же порче, что использует набор. */
export function checkGatesCli(
  sourceDir: string,
  cases: readonly GateCliCase[],
): { ok: boolean[]; skipped: number } {
  requireAllGates(cases);
  const results = cases.map((testCase) => gateCliResult(sourceDir, testCase));
  const ok = results.filter((result) => result !== null);
  return { ok, skipped: results.length - ok.length };
}

// Подменяем fetch только в дочернем процессе; запрос к сети не нужен.
const DOWNLOAD_STUB = `globalThis.fetch = async () => {
    console.log("fetch started");
    const body = "synthetic damaged download";
    const response = new Response(body, { headers: { "content-length": String(body.length) } });
    const read = response.arrayBuffer.bind(response);
    response.arrayBuffer = () => { console.log("body started"); return read(); };
    return response;
  };`;

function downloadProgress(output: string, file: string): boolean {
  const beforeFetch = output.indexOf(`Скачиваю ${file}`);
  const beforeBody = output.indexOf(`${file} — размер: 26 байт`);
  return (
    beforeFetch >= 0 &&
    beforeFetch < output.indexOf("fetch started") &&
    beforeBody >= 0 &&
    beforeBody < output.indexOf("body started")
  );
}

/** Плохая загрузка не должна затронуть уже лежащий в кеше файл. */
export function checkInstallCache(tools: Tools): boolean {
  const root = tempDir("order-phone-download-");
  const script = path.join(root, "check.ts");
  const cache = path.join(root, ".cache", "order-phone");
  cpSync(CHECK, script);
  cpSync(path.join(EXAMPLE_DIR, "check"), path.join(root, "check"), { recursive: true });
  recordCoverageCopy(root);
  mkdirSync(cache, { recursive: true });
  const file = jarFile(FORMAT_VERSION);
  const target = path.join(cache, file);
  const previous = "предыдущий файл в кеше";
  writeFileSync(target, previous);
  const preload = `data:text/javascript,${encodeURIComponent(DOWNLOAD_STUB)}`;
  const result = run(
    process.execPath,
    ["--import", preload, script, "--install", "--gate", "format"],
    {
      env: { ...cleanEnv(), JAVA: tools.java },
    },
  );
  const preserved = existsSync(target) && readFileSync(target, "utf8") === previous;
  const noOtherFiles = readdirSync(cache).length === 1;
  const refused = result.status === 1 && result.stderr.includes("не совпал с закрепленным");
  const ok = refused && preserved && noOtherFiles && downloadProgress(result.stdout, file);
  console.log("\n=== Поломка: повреждённая загрузка, в кеше есть прежний файл ===");
  if (ok) console.log("Самопроверка: отказ, прежний файл сохранён.");
  else console.error(`${result.stdout}${result.stderr}Самопроверка: неверное поведение установки.`);
  return ok;
}

export function checkTestReason(sourceDir: string, tools: Tools): boolean {
  const copy = copyTree(sourceDir, COPY_PREFIX);
  const file = path.join(copy, COMMON_MODULE);
  const text = readFileSync(file, "utf8");
  const broken = text.replace(
    /Возврат\s+Проведение\s+И\s+ПустаяСтрока\(\s*Телефон\s*\);/u,
    'ВызватьИсключение "сбой внутри функции";',
  );
  if (broken === text) fail("Самопроверка: в общем модуле не найдена строка функции о телефоне.");
  writeFileSync(file, broken);
  return refusesAndSays({
    title: "функция правила падает при вызове — test.os должен назвать причину",
    command: tools.oscript,
    args: [path.join(EXAMPLE_DIR, "test.os"), file],
    env: process.env,
    says: "сбой внутри функции",
  });
}
