#!/usr/bin/env node
// One command that checks the order-phone example: encoding, secrets, phone length, version,
// BSL format, BSL lint and the OneScript test. This file is only the entry point:
// the code lives in check/<тема>.ts (core, install, format, lint, test, gates, self-test).
// Only the Node.js standard library is used. Human-readable output is in Russian on purpose.
// Usage: node check.ts [--dir <dump>] [--fix] [--self-test] [--install]
//                     [--fast] [--staged] [--message <file>] [--gate <name>]
// Every gate of the full run is reported: a failed one does not stop the next ones.
// --fast runs only the quick gates (encoding + secrets) for the pre-commit hook;
// --staged limits them to the staged content; --message validates a commit message file
// (commit-msg hook). Full run: encoding, secrets, phone length, version, XML, policy, format, lint and test.
// --gate <name> runs one named gate of the full run for CI: format, lint, test, secrets,
// version or source (encoding + phone length + XML + policy); each name needs only its own
// tools; --install --gate <name> fetches only what that gate asks for. --gate refuses
// --fast, --staged, --fix, --self-test and --message; --gate secrets without gitleaks is
// a refusal with code 1, not a skip.
// --self-test proves every gate falls on its own breakage and nothing else is needed.
// Environment overrides: JAVA, OSCRIPT, BSLLS_JAR, BSLLS_FORMAT_JAR, GITLEAKS, GATES_FILES.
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

/** Anything but a known flag and the value of --dir, --message or --gate is refused, never ignored. */
function refuseExtra(argv: readonly string[], known: ReadonlySet<string>): void {
  const extra = argv.find((arg, index) => {
    const isValue = ["--dir", "--message", "--gate"].includes(argv[index - 1] ?? "") && !arg.startsWith("--");
    return !isValue && !known.has(arg);
  });
  if (extra !== undefined) {
    fail(`Неизвестный или лишний аргумент «${extra}». Известные ключи: ${[...known].join(", ")}.`);
  }
}

/** The single name after --gate; a missing or unknown name is a refusal, never a default. */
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
    "--gate",
  ]);
  refuseExtra(argv, known);
  refuseSwallowedByNpm(known);
  const fix = argv.includes("--fix");
  const selfTest = argv.includes("--self-test");
  const install = argv.includes("--install");
  const fast = argv.includes("--fast");
  const staged = argv.includes("--staged");
  const gate = gateName(argv);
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
    ].find(([, on]) => on);
    if (conflict !== undefined)
      fail(
        `--gate не сочетается с ${conflict[0]}: --gate — это отдельные ворота для CI ` +
          `(${GATE_LIST}), остальные ключи ведут другие прогоны. Уберите ${conflict[0]}.`,
      );
  }
  return {
    dir: dirIndex < 0 ? path.join(EXAMPLE_DIR, "src") : dirAfter(argv, dirIndex),
    fix,
    selfTest,
    install,
    fast,
    staged,
    message,
    gate,
  };
}

/** What the secrets gate scans: the whole repository, and the dump as well when --dir points
 * outside it. Another Windows drive gives an absolute «relative» path. */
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
): boolean {
  const encodingOk = checkEncoding(staged ? stagedSources() : diskSources(listBsl(sourceDir)));
  const secrets = checkSecrets(staged, secretsRoots(sourceDir));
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
 * `--gate <name>`: one CI job runs exactly the named gates of the full run, by the same
 * functions and printing the same lines. Missing tools fail the gate — CI never reports
 * a gate it did not run. The switch is exhaustive over GateName: no default branch, so a
 * new gate name in core.ts forces a decision here.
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
  return runChecks(options.dir, tools, options.fix, options.fast, options.staged);
}

process.exitCode = (await main()) ? 0 : 1;
