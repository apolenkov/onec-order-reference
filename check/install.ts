// Установка (--install): download the pinned releases into .cache/order-phone
// and verify every file against its pinned sha256.
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  CACHE_DIR,
  EXEC_MODE,
  FORMAT_VERSION,
  LINT_VERSION,
  ONESCRIPT_VERSION,
  fail,
  firstLine,
  jarFile,
  requireJava,
  resolveTools,
  run,
  type GateName,
} from "./core.ts";

const BSLLS_BASE = "https://github.com/1c-syntax/bsl-language-server/releases/download";
const ONESCRIPT_BASE = `https://github.com/EvilBeaver/OneScript/releases/download/v${ONESCRIPT_VERSION}`;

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

function sha256Of(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function digestFor(file: string): string {
  const digest = DIGESTS[file];
  if (digest === undefined) return fail(`Для ${file} нет закрепленного значения sha256.`);
  return digest;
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

/** What `--install` has to fetch; `java` means requireJava plus a jar download. */
type Need = "java" | "lint" | "format" | "onescript";

const NEEDED_BY_ALL: readonly Need[] = ["java", "lint", "format", "onescript"];

/** Keys are the strict gate names of GATES in core.ts: `--install --gate <name>` fetches only this. */
const NEEDED_BY_GATE: Readonly<Record<GateName, readonly Need[]>> = {
  format: ["java", "format"],
  lint: ["java", "lint"],
  test: ["onescript"],
  secrets: [],
  version: [],
  source: [],
};

/** Why `--install --gate <name>` downloads nothing for those gates. */
const NOTHING_TO_DOWNLOAD: Readonly<Partial<Record<GateName, string>>> = {
  secrets: "gitleaks ставится отдельно от --install (на macOS: brew install gitleaks)",
  version: "эти ворота читают только файлы дерева и git",
  source: "эти ворота работают стандартной библиотекой Node",
};

/**
 * `--install` fetches everything (output as always); `--install --gate <name>` fetches
 * exactly what those gates ask for, so a CI job for «Секреты» never waits for Java.
 * The name arrives as the strict GateName — an arbitrary string is refused in check.ts.
 */
export async function install(gate: GateName | null = null): Promise<boolean> {
  const need = gate === null ? NEEDED_BY_ALL : NEEDED_BY_GATE[gate];
  const where = gate === null ? "Установка" : `Установка для ворот «${gate}»`;
  if (gate !== null && need.length === 0) {
    console.log(
      `${where}: скачивать нечего — ${NOTHING_TO_DOWNLOAD[gate] ?? "эти ворота работают без скачанных инструментов"}.`,
    );
    return true;
  }
  const tools = resolveTools();
  let javaNote = "";
  if (need.includes("java")) {
    requireJava(tools.java);
    const javaCheck = run(tools.java, ["-version"]);
    javaNote = `; Java: ${firstLine(javaCheck.stderr || javaCheck.stdout)}`;
  }
  const versions = [
    need.includes("lint") ? `bsl-language-server ${LINT_VERSION} (линтер)` : null,
    need.includes("format") ? `bsl-language-server ${FORMAT_VERSION} (форматер)` : null,
    need.includes("onescript") ? `OneScript ${ONESCRIPT_VERSION}` : null,
  ].filter((name): name is string => name !== null);
  console.log(`${where}: версии — ${versions.join(", ")}${javaNote}.`);
  console.log(
    `Установка: скачиваю закреплённые версии в ${CACHE_DIR} (папка в .gitignore) — ` +
      "это несколько минут.",
  );
  mkdirSync(CACHE_DIR, { recursive: true });
  for (const version of [
    ...(need.includes("lint") ? [LINT_VERSION] : []),
    ...(need.includes("format") ? [FORMAT_VERSION] : []),
  ]) {
    const file = jarFile(version);
    await downloadVerified({ file, url: `${BSLLS_BASE}/v${version}/${file}` }, CACHE_DIR);
  }
  if (need.includes("onescript")) await unpackOneScript();
  console.log(
    gate === null
      ? `Установка: готово — bsl-language-server ${LINT_VERSION} и ${FORMAT_VERSION}, ` +
          `OneScript ${ONESCRIPT_VERSION}; у всех файлов sha256 совпал. ` +
          "Переменные JAVA, OSCRIPT, BSLLS_JAR и BSLLS_FORMAT_JAR перекрывают эти пути."
      : `${where}: готово — ${versions.join(", ")}; sha256 совпал. ` +
          "Переменные JAVA, OSCRIPT, BSLLS_JAR и BSLLS_FORMAT_JAR перекрывают эти пути.",
  );
  return true;
}
