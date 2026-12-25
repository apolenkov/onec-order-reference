#!/usr/bin/env node
// One command that checks the order-phone example: BSL format, BSL lint and the OneScript test.
// Only the Node.js standard library is used. Human-readable output is in Russian on purpose.
// Usage: node check.ts [--dir <dump>] [--fix] [--self-test] [--install]
// Environment overrides: JAVA, OSCRIPT, BSLLS_JAR, BSLLS_FORMAT_JAR.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const EXAMPLE_DIR = import.meta.dirname;
const REPO_ROOT = EXAMPLE_DIR;
const CACHE_DIR = path.join(REPO_ROOT, ".cache", "order-phone");
const LINT_VERSION = "1.0.7";
// The stable 1.0.7 `format` command crashes (1c-syntax/bsl-language-server issue 4575),
// and rc.12 already requires Java 25, so the formatter is pinned to rc.11.
const FORMAT_VERSION = "1.1.0-rc.11";
const ONESCRIPT_VERSION = "2.2.0";
const BSLLS_BASE = "https://github.com/1c-syntax/bsl-language-server/releases/download";
const ONESCRIPT_BASE = `https://github.com/EvilBeaver/OneScript/releases/download/v${ONESCRIPT_VERSION}`;
const COMMON_MODULE = path.join(
  "CommonModules",
  "ЗаказыПокупателейКлиентСервер",
  "Ext",
  "Module.bsl",
);
const FORM_MODULE = path.join(
  "Documents",
  "ЗаказПокупателя",
  "Forms",
  "ФормаДокумента",
  "Ext",
  "Form",
  "Module.bsl",
);
const EXEC_MODE = 0o755;

/** Files of the pinned releases with their pinned SHA-256; --install verifies a download against these. */
const DIGESTS: Readonly<Record<string, string>> = {
  [`bsl-language-server-${LINT_VERSION}-exec.jar`]:
    "9f62765edd344d66456da24c906eaf623a03c56e90e5aafee466200100909f64",
  [`bsl-language-server-${FORMAT_VERSION}-exec.jar`]:
    "fb5e02dc158f2312e01642184cebad7fb7c85215a96604058ad464fa94920280",
  [`OneScript-${ONESCRIPT_VERSION}-linux-x64.zip`]:
    "3b3b0a96e141d6758b74cbf492d5e5c11823bfd92318caff1aaa19bd500f1df7",
  [`OneScript-${ONESCRIPT_VERSION}-osx-arm64.zip`]:
    "c1869194b2fd1935b9ca190dc0604426f6b1f4a43729b287b38133a16dc3b744",
  [`OneScript-${ONESCRIPT_VERSION}-osx-x64.zip`]:
    "2d1b0dc8b3693cbb531d8d60ef2f60a90b8c0785d569360f132b5dcc256e5b4f",
  [`OneScript-${ONESCRIPT_VERSION}-win-x64.zip`]:
    "b12f2c44445e19d5c627f63af5cefd3eb7ad4e36b939bbd49c073e0956928267",
};

interface Asset {
  readonly file: string;
  readonly url: string;
}

interface Tools {
  readonly java: string;
  readonly oscript: string;
  readonly lintJar: string;
  readonly formatJar: string;
}

interface Options {
  readonly dir: string;
  readonly fix: boolean;
  readonly selfTest: boolean;
  readonly install: boolean;
}

interface Run {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

interface Diagnostic {
  readonly code?: string;
  readonly message?: string;
  readonly range?: { readonly start?: { readonly line?: number } };
}

interface FileReport {
  readonly path?: string;
  readonly diagnostics?: Diagnostic[];
}

interface BslReport {
  readonly fileinfos?: FileReport[];
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function firstLine(text: string): string {
  return text.split(/\r?\n/u)[0] ?? "";
}

function printAll(lines: readonly string[]): void {
  for (const line of lines) console.error(line);
}

function envOr(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

function requireFile(file: string, hint: string): string {
  if (!existsSync(file)) fail(`Нет файла ${file}: ${hint}`);
  return file;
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

function parseArgs(argv: readonly string[]): Options {
  const known = new Set(["--dir", "--fix", "--self-test", "--install"]);
  const unknown = argv.find((arg) => arg.startsWith("--") && !known.has(arg));
  if (unknown !== undefined) {
    return fail(`Неизвестный ключ ${unknown}. Известные: --dir, --fix, --self-test, --install.`);
  }
  const dirIndex = argv.indexOf("--dir");
  return {
    dir: dirIndex < 0 ? path.join(EXAMPLE_DIR, "src") : dirAfter(argv, dirIndex),
    fix: argv.includes("--fix"),
    selfTest: argv.includes("--self-test"),
    install: argv.includes("--install"),
  };
}

function run(command: string, args: readonly string[]): Run {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.error !== undefined) {
    return { status: 1, stdout: "", stderr: result.error.message };
  }
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
}

function resolveTools(): Tools {
  const inner = process.platform === "win32" ? "oscript.exe" : path.join("bin", "oscript");
  return {
    java: envOr("JAVA", "java"),
    oscript: envOr("OSCRIPT", path.join(CACHE_DIR, "onescript", inner)),
    lintJar: envOr("BSLLS_JAR", path.join(CACHE_DIR, jarFile(LINT_VERSION))),
    formatJar: envOr("BSLLS_FORMAT_JAR", path.join(CACHE_DIR, jarFile(FORMAT_VERSION))),
  };
}

function jarFile(version: string): string {
  return `bsl-language-server-${version}-exec.jar`;
}

function listBsl(root: string): string[] {
  const entries = readdirSync(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".bsl"))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
}

/** The comparison form of a BSL file: no BOM, no CR, no final newline. */
function normalizeBsl(text: string): string {
  return text
    .replace(/^\uFEFF/u, "")
    .replaceAll("\r", "")
    .replace(/\n$/u, "");
}

function copyTree(source: string, prefix: string): string {
  const copy = mkdtempSync(path.join(os.tmpdir(), prefix));
  cpSync(source, copy, { recursive: true });
  return copy;
}

const INSTALL_HINT = "сначала выполните: npm run check -- --install";

function formatCopy(sourceDir: string, tools: Tools): string {
  const jar = requireFile(tools.formatJar, INSTALL_HINT);
  const copy = copyTree(sourceDir, "order-phone-format-");
  const result = run(tools.java, ["-jar", jar, "format", "--srcDir", copy]);
  if (result.status !== 0) {
    fail(
      `Форматер BSL LS ${FORMAT_VERSION} завершился с кодом ${result.status}: ` +
        firstLine(result.stderr || result.stdout),
    );
  }
  return copy;
}

function firstDifferenceLine(a: readonly string[], b: readonly string[]): number {
  const shared = Math.min(a.length, b.length);
  for (let index = 0; index < shared; index += 1) {
    if (a[index] !== b[index]) return index + 1;
  }
  return shared + 1;
}

function compareFile(original: string, formattedFile: string): string | null {
  const before = normalizeBsl(readFileSync(original, "utf8"));
  const after = normalizeBsl(readFileSync(formattedFile, "utf8"));
  if (before === after) return null;
  return `${original}:${String(firstDifferenceLine(before.split("\n"), after.split("\n")))} — файл отличается от результата форматера, помогает --fix`;
}

function formattedFileOf(sourceDir: string, copy: string, file: string): string {
  return path.join(copy, path.relative(sourceDir, file));
}

function fileFormatProblem(sourceDir: string, copy: string, file: string): string | null {
  const formattedFile = formattedFileOf(sourceDir, copy, file);
  if (!existsSync(formattedFile)) return `${file} — форматер не вернул этот файл`;
  return compareFile(file, formattedFile);
}

function formatProblems(sourceDir: string, copy: string): string[] {
  return listBsl(sourceDir)
    .map((file) => fileFormatProblem(sourceDir, copy, file))
    .filter((problem): problem is string => problem !== null);
}

/** Formatted text with the BOM, the line endings and the final newline of the original file. */
function renderLike(original: string, formatted: string): string {
  const bom = original.startsWith("\uFEFF") ? "\uFEFF" : "";
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const finalNewline = original.endsWith("\n") ? eol : "";
  return bom + normalizeBsl(formatted).replaceAll("\n", eol) + finalNewline;
}

function applyFormat(copy: string, sourceDir: string): void {
  for (const file of listBsl(sourceDir)) {
    const formattedFile = formattedFileOf(sourceDir, copy, file);
    if (existsSync(formattedFile)) {
      const text = renderLike(readFileSync(file, "utf8"), readFileSync(formattedFile, "utf8"));
      writeFileSync(file, text);
    }
  }
}

function checkFormat(sourceDir: string, tools: Tools, fix: boolean): boolean {
  requireJava(tools.java);
  const copy = formatCopy(sourceDir, tools);
  if (fix) {
    applyFormat(copy, sourceDir);
    console.log("Формат: результат форматера перенесён в оригиналы.");
    return true;
  }
  const problems = formatProblems(sourceDir, copy);
  printAll(problems);
  if (problems.length > 0) {
    console.error("Формат: выполните npm run check -- --fix и закоммитьте результат.");
    return false;
  }
  console.log("Формат: все .bsl совпадают с результатом форматера.");
  return true;
}

function readReport(outDir: string): BslReport {
  const reportFile = requireFile(
    path.join(outDir, "bsl-json.json"),
    "линтер не вернул отчёт (bsl-json.json).",
  );
  const text = readFileSync(reportFile, "utf8").trim();
  if (text === "") fail("Линтер вернул пустой отчёт.");
  return JSON.parse(text) as BslReport;
}

function diagnosticLines(report: BslReport): string[] {
  return (report.fileinfos ?? []).flatMap((info) =>
    (info.diagnostics ?? []).map(
      (diagnostic) =>
        `${info.path ?? "?"}:${String((diagnostic.range?.start?.line ?? 0) + 1)} [${diagnostic.code ?? "?"}] ${diagnostic.message ?? ""}`,
    ),
  );
}

function lintProblems(report: BslReport, expectedFiles: number): string[] {
  const infos = report.fileinfos ?? [];
  if (infos.length === 0) return ["Линтер вернул пустой отчёт: ни один файл не обработан."];
  const problems: string[] = [];
  if (infos.length !== expectedFiles) {
    problems.push(
      `Отчёт содержит ${String(infos.length)} файлов, ожидалось ${String(expectedFiles)}.`,
    );
  }
  problems.push(...diagnosticLines(report));
  return problems;
}

function checkLint(sourceDir: string, tools: Tools): boolean {
  const jar = requireFile(tools.lintJar, INSTALL_HINT);
  const outDir = mkdtempSync(path.join(os.tmpdir(), "order-phone-lint-"));
  const args = [
    "-jar",
    jar,
    "analyze",
    "--silent",
    "--srcDir",
    sourceDir,
    "--outputDir",
    outDir,
    "--reporter",
    "json",
  ];
  const result = run(tools.java, args);
  if (result.status !== 0) {
    console.error(`Линтер завершился с кодом ${result.status}: ${firstLine(result.stderr)}`);
    return false;
  }
  const problems = lintProblems(readReport(outDir), listBsl(sourceDir).length);
  printAll(problems);
  if (problems.length > 0) return false;
  console.log("Линтер: замечаний нет.");
  return true;
}

function checkTest(sourceDir: string, tools: Tools): boolean {
  if (!existsSync(path.join(EXAMPLE_DIR, "test.os"))) {
    console.log("Тест: в этой версии тестов ещё нет.");
    return true;
  }
  const oscript = requireFile(tools.oscript, INSTALL_HINT);
  const modulePath = path.join(sourceDir, COMMON_MODULE);
  if (!existsSync(modulePath)) {
    console.error(`Общий модуль не найден: ${modulePath}`);
    return false;
  }
  const result = spawnSync(oscript, [path.join(EXAMPLE_DIR, "test.os"), modulePath], {
    stdio: "inherit",
  });
  if ((result.status ?? 1) !== 0) {
    console.error("Тест: oscript завершился с кодом 1, смотри вывод выше.");
    return false;
  }
  console.log("Тест: все случаи cases.json совпали с решением функций.");
  return true;
}

function runChecks(sourceDir: string, tools: Tools, fix: boolean): boolean {
  if (!checkFormat(sourceDir, tools, fix)) return false;
  const lintOk = checkLint(sourceDir, tools);
  const testOk = checkTest(sourceDir, tools);
  return lintOk && testOk;
}

type Corruption = readonly [readonly [string, string], string];

/** Strings that --self-test corrupts in a temporary copy; they must exist in the solution. */
const FORMAT_CORRUPTIONS: readonly Corruption[] = [
  [["\tПроведение = ПараметрыЗаписи", "    Проведение = ПараметрыЗаписи"], FORM_MODULE],
];
/** Corruptions of the rule itself: only a test can catch them, so they need test.os. */
const TEST_CORRUPTIONS: readonly Corruption[] = [
  [["Проведение И ПустаяСтрока(Телефон)", "Проведение Или ПустаяСтрока(Телефон)"], COMMON_MODULE],
];

function corruptExample(source: string, corruptions: readonly Corruption[]): void {
  for (const [[original, broken], relative] of corruptions) {
    const file = path.join(source, relative);
    const text = readFileSync(file, "utf8");
    const corrupted = text.replace(original, broken);
    if (corrupted === text)
      fail(`Самопроверка: в ${path.basename(file)} не найден ожидаемый текст правила.`);
    writeFileSync(file, corrupted);
  }
}

function runSelfTest(sourceDir: string, tools: Tools): boolean {
  const copy = copyTree(sourceDir, "order-phone-self-");
  // A copy that fails before the corruption would prove nothing.
  if (!checkFormat(copy, tools, false) || !checkTest(copy, tools)) {
    console.error("Самопроверка не запускается: проверки падают ещё до порчи копии.");
    return false;
  }
  // Without tests there is no phone rule yet: only the format can be broken.
  const hasTests = existsSync(path.join(EXAMPLE_DIR, "test.os"));
  corruptExample(copy, hasTests ? [...TEST_CORRUPTIONS, ...FORMAT_CORRUPTIONS] : FORMAT_CORRUPTIONS);
  const formatOk = checkFormat(copy, tools, false);
  const testOk = hasTests && checkTest(copy, tools);
  if (formatOk || testOk) {
    console.error(
      `Самопроверка не прошла: испорченная копия не сломала проверки ` +
        `(формат упал: ${String(!formatOk)}, тест упал: ${String(!testOk)}).`,
    );
    return false;
  }
  console.log(
    hasTests
      ? "Самопроверка: формат и тест упали на испорченной копии, как и задумано."
      : "Самопроверка: формат упал на испорченной копии; тестов в этой версии ещё нет.",
  );
  return true;
}

function sha256Of(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function digestFor(file: string): string {
  const digest = DIGESTS[file];
  if (digest === undefined) return fail(`Для ${file} нет закрепленного значения sha256.`);
  return digest;
}

function requireJava(java: string): void {
  const result = run(java, ["-version"]);
  if (result.status !== 0) {
    fail(
      `Нужна Java 21 — она не найдена (${firstLine(result.stderr || result.stdout)}). Установите Java 21 сами и повторите команду.`,
    );
  }
}

async function downloadVerified(asset: Asset, destDir: string): Promise<string> {
  const response = await fetch(asset.url);
  if (!response.ok) {
    return fail(`Не удалось скачать ${asset.url}: HTTP ${response.status} ${response.statusText}`);
  }
  const dest = path.join(destDir, asset.file);
  writeFileSync(dest, Buffer.from(await response.arrayBuffer()));
  if (sha256Of(dest) !== digestFor(asset.file)) {
    rmSync(dest, { force: true });
    return fail(`sha256 файла ${asset.file} не совпал с закрепленным: скачанное удалено.`);
  }
  return dest;
}

function platformKey(): string {
  const names: Readonly<Record<string, string>> = { darwin: "osx", linux: "linux", win32: "win" };
  const osName = names[process.platform] ?? process.platform;
  return `${osName}-${process.arch}`;
}

function makeExecutable(file: string): void {
  if (process.platform !== "win32" && existsSync(file)) chmodSync(file, EXEC_MODE);
}

function unpack(archive: string, target: string): void {
  // The tar of macOS and Windows reads zip and keeps the Cyrillic names; unzip of macOS cannot write them.
  const tarReadsZip = process.platform !== "linux";
  const result = run(
    tarReadsZip ? "tar" : "unzip",
    tarReadsZip ? ["-xf", archive, "-C", target] : ["-q", archive, "-d", target],
  );
  // Exit code 1 of unzip means warnings only, such as a file name in another encoding.
  const warningOnly = !tarReadsZip && result.status === 1;
  if (result.status !== 0 && !warningOnly) {
    fail(`Не удалось распаковать ${path.basename(archive)}: ${firstLine(result.stderr)}`);
  }
  const oscript = path.join(target, "bin", "oscript");
  makeExecutable(oscript);
  signForAppleSilicon(oscript);
}

/** macOS kills an unsigned arm64 binary; the OneScript release is unsigned, so it gets a local ad-hoc signature. */
function signForAppleSilicon(binary: string): void {
  if (process.platform !== "darwin" || process.arch !== "arm64") return;
  const result = run("codesign", ["--sign", "-", "--force", binary]);
  if (result.status !== 0) fail(`Не удалось подписать oscript: ${firstLine(result.stderr)}`);
}

async function unpackOneScript(): Promise<void> {
  const file = `OneScript-${ONESCRIPT_VERSION}-${platformKey()}.zip`;
  digestFor(file);
  const archive = await downloadVerified({ file, url: `${ONESCRIPT_BASE}/${file}` }, CACHE_DIR);
  const target = path.join(CACHE_DIR, "onescript");
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  unpack(archive, target);
  rmSync(archive, { force: true });
}

async function install(): Promise<boolean> {
  console.log(`Установка: скачиваю закреплённые версии в ${CACHE_DIR} (папка в .gitignore).`);
  requireJava(resolveTools().java);
  mkdirSync(CACHE_DIR, { recursive: true });
  for (const version of [LINT_VERSION, FORMAT_VERSION]) {
    const file = jarFile(version);
    await downloadVerified({ file, url: `${BSLLS_BASE}/v${version}/${file}` }, CACHE_DIR);
  }
  await unpackOneScript();
  console.log(
    "Установка: готово. Переменные JAVA, OSCRIPT, BSLLS_JAR и BSLLS_FORMAT_JAR перекрывают эти пути.",
  );
  return true;
}

async function main(): Promise<boolean> {
  const options = parseArgs(process.argv.slice(2));
  if (options.install) return install();
  const tools = resolveTools();
  return options.selfTest
    ? runSelfTest(options.dir, tools)
    : runChecks(options.dir, tools, options.fix);
}

process.exitCode = (await main()) ? 0 : 1;
