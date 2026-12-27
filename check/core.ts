// Общие константы, типы и помощники для всего набора проверок.
// Только стандартная библиотека Node.js. Точка входа — ../check.ts.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

/** Дерево примера: родительская папка для check/, там же, где лежит check.ts. */
export const EXAMPLE_DIR = path.dirname(import.meta.dirname);
export const CACHE_DIR = path.join(EXAMPLE_DIR, ".cache", "order-phone");
export const LINT_VERSION = "1.0.7";
// Стабильная команда `format` версии 1.0.7 падает (issue 4575 в 1c-syntax/bsl-language-server),
// а rc.12 уже требует Java 25, поэтому форматер закреплён на rc.11.
export const FORMAT_VERSION = "1.1.0-rc.11";
export const ONESCRIPT_VERSION = "2.2.0";
export const COMMON_MODULE = path.join(
  "CommonModules",
  "ЗаказыПокупателейКлиентСервер",
  "Ext",
  "Module.bsl",
);
export const FORM_MODULE = path.join(
  "Documents",
  "ЗаказПокупателя",
  "Forms",
  "ФормаДокумента",
  "Ext",
  "Form",
  "Module.bsl",
);
export const EXEC_MODE = 0o755;

/** Имена `--gate` (по одному заданию CI на имя) → какие ворота полного прогона они выполняют. */
export const GATES = {
  format: ["Формат"],
  lint: ["Линтер"],
  test: ["Тест"],
  secrets: ["Секреты"],
  version: ["Версия"],
  source: ["Кодировка", "Длина телефона", "XML", "Политика"],
} as const;

/** Строгое имя ворот: только ключ GATES, а не произвольная строка. */
export type GateName = keyof typeof GATES;

/** Все имена с типом: для switch по GATES и для проверки полноты самопроверки. */
export const GATE_NAMES = Object.keys(GATES) as readonly GateName[];

/** Собственный ключ GATES или null: Object.hasOwn, поэтому ключ прототипа (toString) именем не считается. */
export function gateByName(value: string): GateName | null {
  return Object.hasOwn(GATES, value) ? (value as GateName) : null;
}

/** Все имена ворот через запятую — для справок и текстов отказа. */
export const GATE_LIST = Object.keys(GATES).join(", ");

export const INSTALL_HINT = "сначала выполните: npm run check -- --install";

export interface Tools {
  readonly java: string;
  readonly oscript: string;
  readonly lintJar: string;
  readonly formatJar: string;
}

export interface Run {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

export function firstLine(text: string): string {
  return text.split(/\r?\n/u)[0] ?? "";
}

export function printAll(lines: readonly string[]): void {
  for (const line of lines) console.error(line);
}

export function envOr(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

/** Значение после ключа с номером `index`; следующий ключ значением не считается. */
export function valueAfter(argv: readonly string[], index: number): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--"))
    return fail(`После ${argv[index] ?? "ключа"} нужен аргумент.`);
  return value;
}

export function requireFile(file: string, hint: string): string {
  if (!existsSync(file)) fail(`Нет файла ${file}: ${hint}`);
  return file;
}

/** Окружение без GIT_*, которые ставит хук, чтобы git смотрел на переданную ему папку. */
export function envWithoutGit(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
}

export function run(
  command: string,
  args: readonly string[],
  options: {
    readonly input?: Buffer;
    readonly cwd?: string;
    readonly env?: NodeJS.ProcessEnv;
  } = {},
): Run {
  const result = spawnSync(command, args, { ...options, encoding: "utf8" });
  if (result.error !== undefined) {
    return { status: 1, stdout: "", stderr: result.error.message };
  }
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
}

export function resolveTools(): Tools {
  const inner = process.platform === "win32" ? "oscript.exe" : path.join("bin", "oscript");
  return {
    java: envOr("JAVA", "java"),
    oscript: envOr("OSCRIPT", path.join(CACHE_DIR, "onescript", inner)),
    lintJar: envOr("BSLLS_JAR", path.join(CACHE_DIR, jarFile(LINT_VERSION))),
    formatJar: envOr("BSLLS_FORMAT_JAR", path.join(CACHE_DIR, jarFile(FORMAT_VERSION))),
  };
}

export function jarFile(version: string): string {
  return `bsl-language-server-${version}-exec.jar`;
}

/** Папка внутри примера — коротко, другая выгрузка — полным путём. */
export function sourceLabel(sourceDir: string): string {
  const absolute = path.resolve(sourceDir);
  const relative = path.relative(EXAMPLE_DIR, absolute);
  const outside =
    relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  return outside ? absolute : relative.split(path.sep).join("/") || ".";
}

export function listBsl(root: string): string[] {
  const entries = readdirSync(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".bsl"))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
}

/** Метка начала файла UTF-8: с ней Конфигуратор выгружает и читает .bsl. */
export const BOM: Buffer = Buffer.from("\uFEFF", "utf8");

export function hasBom(bytes: Buffer): boolean {
  return bytes.subarray(0, BOM.length).equals(BOM);
}

/** Вид BSL-файла для сравнения: без BOM, без CR, без финального перевода строки. */
export function normalizeBsl(text: string): string {
  return text
    .replace(/^\uFEFF/u, "")
    .replaceAll("\r", "")
    .replace(/\n$/u, "");
}

const temporary: string[] = [];

/** Временная папка, которая удаляется по завершении процесса, как бы он сам ни завершился. */
export function tempDir(prefix: string): string {
  if (temporary.length === 0) {
    process.on("exit", () => {
      for (const dir of temporary) rmSync(dir, { recursive: true, force: true });
    });
  }
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  temporary.push(dir);
  return dir;
}

export function copyTree(source: string, prefix: string): string {
  const copy = tempDir(prefix);
  cpSync(source, copy, { recursive: true });
  return copy;
}

/** Чем не устроил этот вывод `java -version`; null, когда это Java 21. */
export function javaProblem(output: string): string | null {
  const version = /version "(\d+)[^"]*"/u.exec(output);
  if (version?.[1] === "21") return null;
  return `Нужна Java 21, а найдена: ${version === null ? firstLine(output) : version[0]}. Укажите Java 21 в переменной JAVA и повторите команду.`;
}

export function requireJava(java: string): void {
  const result = run(java, ["-version"]);
  if (result.status !== 0) {
    fail(
      `Нужна Java 21 — она не найдена (${firstLine(result.stderr || result.stdout)}). Установите Java 21 сами и повторите команду.`,
    );
  }
  const problem = javaProblem(`${result.stderr}${result.stdout}`);
  if (problem !== null) fail(problem);
}
