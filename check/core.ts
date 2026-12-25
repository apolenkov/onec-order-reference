// Shared constants, types and helpers for the whole check suite.
// Only the Node.js standard library is used. The entry point is ../check.ts.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

/** The example tree: the parent folder of this check/ folder, where check.ts lives. */
export const EXAMPLE_DIR = path.dirname(import.meta.dirname);
export const REPO_ROOT = EXAMPLE_DIR;
export const CACHE_DIR = path.join(REPO_ROOT, ".cache", "order-phone");
export const LINT_VERSION = "1.0.7";
// The stable 1.0.7 `format` command crashes (1c-syntax/bsl-language-server issue 4575),
// and rc.12 already requires Java 25, so the formatter is pinned to rc.11.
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

/** Names of `--gate` (one CI job per name) → the gates of the full run it executes. */
export const GATES = {
  format: ["Формат"],
  lint: ["Линтер"],
  test: ["Тест"],
  secrets: ["Секреты"],
  version: ["Версия"],
  source: ["Кодировка", "Длина телефона", "XML", "Политика"],
} as const;

/** The strict gate name: only a key of GATES, never an arbitrary string. */
export type GateName = keyof typeof GATES;

/** Every name, typed: for switches over GATES and for the self-test coverage check. */
export const GATE_NAMES = Object.keys(GATES) as readonly GateName[];

/** Own key of GATES or null: Object.hasOwn, so a prototype key (toString) is not a name. */
export function gateByName(value: string): GateName | null {
  return Object.hasOwn(GATES, value) ? (value as GateName) : null;
}

/** Every gate name joined for help and refusal texts. */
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

export function requireFile(file: string, hint: string): string {
  if (!existsSync(file)) fail(`Нет файла ${file}: ${hint}`);
  return file;
}

/** The environment without the GIT_* a hook sets, so that git looks at the folder it is given. */
export function envWithoutGit(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
}

export function run(
  command: string,
  args: readonly string[],
  options: { readonly cwd?: string; readonly env?: NodeJS.ProcessEnv } = {},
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

export function listBsl(root: string): string[] {
  const entries = readdirSync(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".bsl"))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
}

/** The comparison form of a BSL file: no BOM, no CR, no final newline. */
export function normalizeBsl(text: string): string {
  return text
    .replace(/^\uFEFF/u, "")
    .replaceAll("\r", "")
    .replace(/\n$/u, "");
}

const temporary: string[] = [];

/** A temporary folder that is removed when the process ends, however it ends by itself. */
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

/** Why this `java -version` output will not do; null when it is Java 21. */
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
