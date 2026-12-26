// Установка (--install): скачать закреплённые релизы в .cache/order-phone
// и сверить каждый файл с его закреплённым sha256.
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  CACHE_DIR,
  EXEC_MODE,
  fail,
  firstLine,
  FORMAT_VERSION,
  type GateName,
  jarFile,
  LINT_VERSION,
  ONESCRIPT_VERSION,
  requireJava,
  resolveTools,
  run,
} from "./core.ts";

const BSLLS_BASE = "https://github.com/1c-syntax/bsl-language-server/releases/download";
const ONESCRIPT_BASE = `https://github.com/EvilBeaver/OneScript/releases/download/v${ONESCRIPT_VERSION}`;

/** Файлы закреплённых релизов с их закреплёнными SHA-256; --install сверяет скачанное с ними. */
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

/** Не заменяем ранее проверенный файл, пока новая запись не закончена. */
function replaceVerifiedFile(dest: string, bytes: Buffer, expected: string): boolean {
  const folder = mkdtempSync(path.join(path.dirname(dest), ".download-"));
  try {
    const staged = path.join(folder, path.basename(dest));
    writeFileSync(staged, bytes);
    if (createHash("sha256").update(readFileSync(staged)).digest("hex") !== expected) return false;
    renameSync(staged, dest);
    return true;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function digestFor(file: string): string {
  const digest = DIGESTS[file];
  if (digest === undefined) return fail(`Для ${file} нет закрепленного значения sha256.`);
  return digest;
}

async function downloadVerified(asset: Asset, destDir: string): Promise<string> {
  console.log(`Скачиваю ${asset.file}…`);
  const response = await fetch(asset.url);
  if (!response.ok) {
    return fail(`Не удалось скачать ${asset.url}: HTTP ${response.status} ${response.statusText}`);
  }
  const size = response.headers.get("content-length");
  console.log(
    `${asset.file} — размер: ${size !== null && /^\d+$/u.test(size) ? `${size} байт` : "не указан сервером"}.`,
  );
  const dest = path.join(destDir, asset.file);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!replaceVerifiedFile(dest, bytes, digestFor(asset.file))) {
    return fail(`sha256 файла ${asset.file} не совпал с закрепленным: кеш не изменён.`);
  }
  console.log(`${asset.file} — sha256 совпал.`);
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
  // tar в macOS и Windows читает zip и сохраняет кириллические имена; unzip в macOS их не пишет.
  const tarReadsZip = process.platform !== "linux";
  const result = run(
    tarReadsZip ? "tar" : "unzip",
    tarReadsZip ? ["-xf", archive, "-C", target] : ["-q", archive, "-d", target],
  );
  // Код выхода 1 у unzip означает только предупреждения, например об имени файла в другой кодировке.
  const warningOnly = !tarReadsZip && result.status === 1;
  if (result.status !== 0 && !warningOnly) {
    fail(`Не удалось распаковать ${path.basename(archive)}: ${firstLine(result.stderr)}`);
  }
  const oscript = path.join(target, "bin", "oscript");
  makeExecutable(oscript);
  signForAppleSilicon(oscript);
}

/** macOS убивает неподписанный arm64-бинарник; релиз OneScript не подписан, поэтому получает местную подпись ad-hoc. */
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

/** Что `--install` должна скачать; `java` — это requireJava плюс скачивание jar. */
type Need = "java" | "lint" | "format" | "onescript";

const NEEDED_BY_ALL: readonly Need[] = ["java", "lint", "format", "onescript"];

/** Ключи — строгие имена ворот GATES из core.ts: `--install --gate <имя>` скачивает только это. */
const NEEDED_BY_GATE: Readonly<Record<GateName, readonly Need[]>> = {
  format: ["java", "format"],
  lint: ["java", "lint"],
  test: ["onescript"],
  secrets: [],
  version: [],
  source: [],
};

/** Почему `--install --gate <имя>` для этих ворот ничего не скачивает. */
const NOTHING_TO_DOWNLOAD: Readonly<Partial<Record<GateName, string>>> = {
  secrets: "gitleaks ставится отдельно от --install (на macOS: brew install gitleaks)",
  version: "эти ворота читают только файлы дерева и git",
  source: "эти ворота работают стандартной библиотекой Node",
};

function hasText(value: string | null): value is string {
  return value !== null;
}

/** Названия и версии того, что скачивает этот набор. */
function versionNames(need: readonly Need[]): string {
  return [
    need.includes("lint") ? `bsl-language-server ${LINT_VERSION} (линтер)` : null,
    need.includes("format") ? `bsl-language-server ${FORMAT_VERSION} (форматер)` : null,
    need.includes("onescript") ? `OneScript ${ONESCRIPT_VERSION}` : null,
  ]
    .filter(hasText)
    .join(", ");
}

/** Проверяет Java, если она нужна, и возвращает её версию для строки вывода. */
function javaNote(need: readonly Need[]): string {
  if (!need.includes("java")) return "";
  const { java } = resolveTools();
  requireJava(java);
  const javaCheck = run(java, ["-version"]);
  return `; Java: ${firstLine(javaCheck.stderr || javaCheck.stdout)}`;
}

async function downloadAll(need: readonly Need[]): Promise<void> {
  mkdirSync(CACHE_DIR, { recursive: true });
  const jars = [
    need.includes("lint") ? LINT_VERSION : null,
    need.includes("format") ? FORMAT_VERSION : null,
  ].filter(hasText);
  for (const version of jars) {
    const file = jarFile(version);
    await downloadVerified({ file, url: `${BSLLS_BASE}/v${version}/${file}` }, CACHE_DIR);
  }
  if (need.includes("onescript")) await unpackOneScript();
}

function nothingToDownload(gate: GateName): string {
  return NOTHING_TO_DOWNLOAD[gate] ?? "эти ворота работают без скачанных инструментов";
}

/** Скачивает набор и печатает, что ставит; `done` — итог, который печатают в конце. */
async function installNeeded(where: string, need: readonly Need[], done: string): Promise<void> {
  console.log(`${where}: версии — ${versionNames(need)}${javaNote(need)}.`);
  console.log(
    `Установка: скачиваю закреплённые версии в ${CACHE_DIR} (папка в .gitignore) — ` +
      "это несколько минут.",
  );
  await downloadAll(need);
  console.log(
    `${where}: готово — ${done} совпал. ` +
      "Переменные JAVA, OSCRIPT, BSLLS_JAR и BSLLS_FORMAT_JAR перекрывают эти пути.",
  );
}

/**
 * `--install` скачивает всё (вывод как всегда); `--install --gate <имя>` скачивает ровно то,
 * что просят эти ворота, поэтому задание CI для «Секретов» никогда не ждёт Java.
 * Имя приходит строгим GateName — произвольную строку отвергает check.ts.
 */
export async function install(gate: GateName | null = null): Promise<boolean> {
  if (gate === null) {
    const all = `bsl-language-server ${LINT_VERSION} и ${FORMAT_VERSION}, OneScript ${ONESCRIPT_VERSION}`;
    await installNeeded("Установка", NEEDED_BY_ALL, `${all}; у всех файлов sha256`);
    return true;
  }
  const where = `Установка для ворот «${gate}»`;
  const need = NEEDED_BY_GATE[gate];
  if (need.length === 0) console.log(`${where}: скачивать нечего — ${nothingToDownload(gate)}.`);
  else await installNeeded(where, need, `${versionNames(need)}; sha256`);
  return true;
}
