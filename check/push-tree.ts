// Сверка индекса и фактического содержимого с деревом отправляемого коммита.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import { envWithoutGit, EXAMPLE_DIR, fail, run } from "./core.ts";

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const TREE_ENTRY = /^(100644|100755|120000) blob ((?:[0-9a-f]{40}|[0-9a-f]{64}))\t([\s\S]+)$/u;
const SHA1_LENGTH = 40;
const EXECUTABLE_BIT = 0o100;

export function git(args: readonly string[]): string {
  const result = run("git", ["-C", EXAMPLE_DIR, ...args], { env: envWithoutGit() });
  if (result.status !== 0)
    return fail(
      `pre-push: не выполнился git ${args[0] ?? ""}: ${result.stderr.trim() || result.stdout.trim()}`,
    );
  return result.stdout;
}

function gitPaths(args: readonly string[]): string[] {
  return git(args).split("\0").filter(Boolean);
}

export function head(): string {
  const sha = git(["rev-parse", "--verify", "HEAD^{commit}"]).trim();
  if (!SHA.test(sha)) return fail("pre-push: не удалось определить SHA HEAD.");
  return sha;
}

// Windows не хранит исполняемый бит POSIX; Git может не учитывать его и на других системах.
function verifyExecutableMode(): boolean {
  return (
    process.platform !== "win32" &&
    git(["config", "--type=bool", "--default=true", "--get", "core.fileMode"]).trim() === "true"
  );
}

function modeMatches(actual: number, expected: string, verifyMode: boolean): boolean {
  return !verifyMode || ((actual & EXECUTABLE_BIT) !== 0) === (expected === "100755");
}

function actualBlob(file: string, mode: string, verifyMode: boolean): Buffer | undefined {
  const info = lstatSync(file);
  if (mode === "120000")
    return info.isSymbolicLink() ? readlinkSync(file, { encoding: "buffer" }) : undefined;
  if (!info.isFile()) return undefined;
  if (!modeMatches(info.mode, mode, verifyMode)) return undefined;
  return readFileSync(file);
}

function blobHash(actual: Buffer, expected: string): string {
  return createHash(expected.length === SHA1_LENGTH ? "sha1" : "sha256")
    .update(`blob ${String(actual.length)}\0`)
    .update(actual)
    .digest("hex");
}

function matchesLineEndings(actual: Buffer, relative: string, expected: string): boolean {
  if (!actual.includes("\r\n")) return false;
  // latin1 сохраняет каждый байт, в том числе вне UTF-8.
  const lf = Buffer.from(actual.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
  if (blobHash(lf, expected) !== expected) return false;
  const result = run("git", ["-C", EXAMPLE_DIR, "hash-object", `--path=${relative}`, "--stdin"], {
    input: actual,
    env: envWithoutGit(),
  });
  return result.status === 0 && result.stdout.trim() === expected;
}

function matchesContent(actual: Buffer | undefined, expected: string, relative?: string): boolean {
  if (actual === undefined) return false;
  if (blobHash(actual, expected) === expected) return true;
  return relative !== undefined && matchesLineEndings(actual, relative, expected);
}

function matchesBlob(root: string, entry: string, verifyMode: boolean): boolean {
  const [, mode, expected, relative] = TREE_ENTRY.exec(entry) ?? [];
  if (!mode || !expected || !relative) return fail("pre-push: неподдерживаемая запись Git-дерева.");
  const file = path.join(root, relative);
  try {
    // Не читать файл через подменённую ссылкой родительскую папку.
    if (realpathSync(path.dirname(file)) !== path.dirname(file)) return false;
    const actual = actualBlob(file, mode, verifyMode);
    return matchesContent(actual, expected, mode === "120000" ? undefined : relative);
  } catch {
    return false;
  }
}

function checkIndex(checkedSha: string): void {
  const hidden = gitPaths(["ls-files", "-v", "-z"])
    .filter((entry) => /^[a-zS] /u.test(entry))
    .map((entry) => entry.slice(2));
  if (hidden.length > 0)
    fail(
      `pre-push: скрытые флаги индекса (assume-unchanged / skip-worktree): ${hidden.join(", ")}. Снимите флаги и восстановите файлы.`,
    );
  const staged = gitPaths([
    "diff",
    "--cached",
    "--ita-visible-in-index",
    "--no-renames",
    "--name-only",
    "-z",
    checkedSha,
    "--",
  ]);
  if (staged.length > 0)
    fail(`pre-push: индекс отличается от отправляемого коммита: ${staged.join(", ")}.`);
}

function checkUntracked(): void {
  const untracked = gitPaths(["ls-files", "--others", "--exclude-standard", "-z"]);
  const ignoredInputs = gitPaths([
    "ls-files",
    "--others",
    "--ignored",
    "--exclude-standard",
    "-z",
    "--",
    "src/",
  ]);
  const files = [...untracked, ...ignoredInputs];
  if (files.length > 0)
    fail(
      `pre-push: неотслеживаемые файлы, включая игнорируемые входы src/: ${files.join(", ")}. Перенесите их за пределы проверяемого дерева или закоммитьте.`,
    );
}

export function checkedTree(checkedSha: string): void {
  if (head() !== checkedSha)
    fail("pre-push: HEAD сменился во время проверки — повторите отправку.");
  checkIndex(checkedSha);
  checkUntracked();
  const root = realpathSync(EXAMPLE_DIR);
  const verifyMode = verifyExecutableMode();
  const changed = gitPaths(["ls-tree", "-r", "-z", checkedSha])
    .filter((entry) => !matchesBlob(root, entry, verifyMode))
    .map((entry) => entry.slice(entry.indexOf("\t") + 1));
  if (changed.length > 0)
    fail(
      `pre-push: рабочие файлы отличаются от отправляемого коммита: ${changed.join(", ")}. Закоммитьте или отложите изменения. ` +
        (changed.some((name) => name.startsWith("src/"))
          ? "В src/ проверьте git ls-files --eol -- <файл>: при i/lf w/crlf выберите в редакторе окончания строк LF и сохраните файл, не меняя кодировку и BOM."
          : ""),
    );
}
