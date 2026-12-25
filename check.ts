#!/usr/bin/env node
// One command that checks the order-phone example: encoding, secrets, phone length, version,
// BSL format, BSL lint and the OneScript test. This file is only the entry point:
// the code lives in check/<тема>.ts (core, install, format, lint, test, gates, self-test).
// Only the Node.js standard library is used. Human-readable output is in Russian on purpose.
// Usage: node check.ts [--dir <dump>] [--fix] [--self-test] [--install]
//                     [--fast] [--staged] [--message <file>]
// Every gate of the full run is reported: a failed one does not stop the next ones.
// --fast runs only the quick gates (encoding + secrets) for the pre-commit hook;
// --staged limits them to the staged content; --message validates a commit message file
// (commit-msg hook). Full run: encoding, secrets, phone length, version, XML, policy, format, lint and test.
// --self-test proves every gate falls on its own breakage and nothing else is needed.
// Environment overrides: JAVA, OSCRIPT, BSLLS_JAR, BSLLS_FORMAT_JAR, GITLEAKS, GATES_FILES.
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  EXAMPLE_DIR,
  REPO_ROOT,
  fail,
  listBsl,
  requireFile,
  resolveTools,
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

/** Anything but a known flag and the value of --dir or --message is refused, never ignored. */
function refuseExtra(argv: readonly string[], known: ReadonlySet<string>): void {
  const extra = argv.find((arg, index) => {
    const isValue = ["--dir", "--message"].includes(argv[index - 1] ?? "") && !arg.startsWith("--");
    return !isValue && !known.has(arg);
  });
  if (extra !== undefined) {
    fail(`Неизвестный или лишний аргумент «${extra}». Известные ключи: ${[...known].join(", ")}.`);
  }
}

/** `npm run check --self-test` (no «--») keeps the flag to npm: it arrives only as npm_config_*. */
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
  ]);
  refuseExtra(argv, known);
  refuseSwallowedByNpm(known);
  const dirIndex = argv.indexOf("--dir");
  const messageIndex = argv.indexOf("--message");
  const message =
    messageIndex < 0
      ? null
      : requireFile(valueAfter(argv, messageIndex, "--message"), "hook передаёт файл сообщения.");
  return {
    dir: dirIndex < 0 ? path.join(EXAMPLE_DIR, "src") : dirAfter(argv, dirIndex),
    fix: argv.includes("--fix"),
    selfTest: argv.includes("--self-test"),
    install: argv.includes("--install"),
    fast: argv.includes("--fast"),
    staged: argv.includes("--staged"),
    message,
  };
}

function runChecks(
  sourceDir: string,
  tools: Tools,
  fix: boolean,
  fast: boolean,
  staged: boolean,
): boolean {
  const encodingOk = checkEncoding(staged ? stagedSources() : diskSources(listBsl(sourceDir)));
  // The whole repository, and the dump as well when --dir points outside it.
  // Another Windows drive gives an absolute «relative» path.
  const relative = path.relative(REPO_ROOT, sourceDir);
  const outside = relative.startsWith("..") || path.isAbsolute(relative);
  const secrets = checkSecrets(staged, outside ? [REPO_ROOT, sourceDir] : [REPO_ROOT]);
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

async function main(): Promise<boolean> {
  const options = parseArgs(process.argv.slice(2));
  if (options.install) return install();
  if (options.message !== null) return checkMessage(options.message);
  const tools = resolveTools();
  if (options.selfTest) return runSelfTest(options.dir, tools);
  return runChecks(options.dir, tools, options.fix, options.fast, options.staged);
}

process.exitCode = (await main()) ? 0 : 1;
