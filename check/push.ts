// Перед отправкой проверяем именно коммит из stdin хука, а не произвольное дерево.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { EXAMPLE_DIR, envWithoutGit, fail, run } from "./core.ts";

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const ZERO = /^0+$/u;
const TREE_ENTRY = /^(100644|100755|120000) blob ((?:[0-9a-f]{40}|[0-9a-f]{64}))\t([\s\S]+)$/u;

function git(args: readonly string[]): string {
  const result = run("git", ["-C", EXAMPLE_DIR, ...args], { env: envWithoutGit() });
  if (result.status !== 0) return fail(`pre-push: не выполнился git ${args[0]}: ${result.stderr.trim() || result.stdout.trim()}`);
  return result.stdout;
}

function gitPaths(args: readonly string[]): string[] {
  return git(args).split("\0").filter((entry) => entry !== "");
}

function head(): string {
  const sha = git(["rev-parse", "--verify", "HEAD^{commit}"]).trim();
  if (!SHA.test(sha)) return fail("pre-push: не удалось определить SHA HEAD.");
  return sha;
}

/** Все отправляемые коммиты должны быть тем же HEAD; тег может быть аннотированным. */
function checkRefs(input: string, checkedSha: string): boolean {
  const lines = input.split("\n").map((line) => line.trim()).filter(Boolean);
  let hasUpdate = false;
  for (const line of lines) {
    const fields = line.split(/\s+/u);
    const [localRef, localSha, remoteRef, remoteSha] = fields;
    if (fields.length !== 4 || !localRef || !localSha || !remoteRef || !remoteSha ||
      !SHA.test(localSha) || !SHA.test(remoteSha) || localSha.length !== checkedSha.length ||
      remoteSha.length !== checkedSha.length) {
      return fail("pre-push: неверная строка входных данных Git.");
    }
    if (ZERO.test(localSha)) {
      if (localRef !== "(delete)") return fail("pre-push: нулевой SHA допустим только при удалении ссылки.");
      continue;
    }
    hasUpdate = true;
    const commit = git(["rev-parse", "--verify", `${localSha}^{commit}`]).trim();
    if (commit !== checkedSha) {
      return fail(`pre-push: отправляется ${commit}, а проверяемое дерево — ${checkedSha}. Переключитесь на отправляемый коммит.`);
    }
  }
  return hasUpdate || lines.length === 0;
}

function actualBlob(file: string, mode: string): Buffer | undefined {
  const info = lstatSync(file);
  if (mode === "120000") return info.isSymbolicLink() ? readlinkSync(file, { encoding: "buffer" }) : undefined;
  if (!info.isFile()) return undefined;
  // Windows не хранит исполняемый бит POSIX; его соответствие проверяется в индексе.
  if (process.platform !== "win32" && ((info.mode & 0o100) !== 0) !== (mode === "100755")) return undefined;
  return readFileSync(file);
}

function matchesBlob(root: string, entry: string): boolean {
  const info = TREE_ENTRY.exec(entry);
  const mode = info?.[1];
  const expected = info?.[2];
  const relative = info?.[3];
  if (!mode || !expected || !relative) return fail("pre-push: неподдерживаемая запись Git-дерева.");
  const file = path.join(root, relative);
  try {
    // Не читать файл через подменённую ссылкой родительскую папку.
    if (realpathSync(path.dirname(file)) !== path.dirname(file)) return false;
    const actual = actualBlob(file, mode);
    return actual !== undefined && createHash(expected.length === 40 ? "sha1" : "sha256")
      .update(`blob ${String(actual.length)}\0`)
      .update(actual)
      .digest("hex") === expected;
  } catch {
    return false;
  }
}

function checkedTree(checkedSha: string): void {
  if (head() !== checkedSha) fail("pre-push: HEAD сменился во время проверки — повторите отправку.");
  const hidden = gitPaths(["ls-files", "-v", "-z"])
    .filter((entry) => /^[a-zS] /u.test(entry)).map((entry) => entry.slice(2));
  if (hidden.length > 0) {
    fail(`pre-push: скрытые флаги индекса (assume-unchanged / skip-worktree): ${hidden.join(", ")}. Снимите флаги и восстановите файлы.`);
  }
  const staged = gitPaths(["diff", "--cached", "--no-renames", "--name-only", "-z", checkedSha, "--"]);
  if (staged.length > 0) fail(`pre-push: индекс отличается от отправляемого коммита: ${staged.join(", ")}.`);
  const untracked = gitPaths(["ls-files", "--others", "--exclude-standard", "-z"]);
  const ignoredInputs = gitPaths(["ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", "src/"]);
  if (untracked.length > 0 || ignoredInputs.length > 0) {
    fail(`pre-push: неотслеживаемые файлы, включая игнорируемые входы src/: ${[...untracked, ...ignoredInputs].join(", ")}. Перенесите их за пределы проверяемого дерева или закоммитьте.`);
  }
  const root = realpathSync(EXAMPLE_DIR);
  const changed = gitPaths(["ls-tree", "-r", "-z", checkedSha])
    .filter((entry) => !matchesBlob(root, entry))
    .map((entry) => entry.slice(entry.indexOf("\t") + 1));
  if (changed.length > 0) {
    fail(`pre-push: рабочие файлы отличаются от отправляемого коммита: ${changed.join(", ")}. Закоммитьте или отложите изменения.`);
  }
}

function main(): number {
  const checkedSha = head();
  if (!checkRefs(readFileSync(0, "utf8"), checkedSha)) {
    console.log("pre-push: отправляются только удаления ссылок, проверять коммиты нечего.");
    return 0;
  }
  const start = performance.now();
  checkedTree(checkedSha);
  console.log(`pre-push: SHA ${checkedSha}, индекс и содержимое рабочих файлов совпадают (${Math.round(performance.now() - start)} мс).`);
  const result = spawnSync(process.execPath, [path.join(EXAMPLE_DIR, "check.ts"), "--require-secrets"], {
    cwd: EXAMPLE_DIR,
    env: envWithoutGit(),
    stdio: "inherit",
  });
  if (result.error) console.error(`pre-push: проверки не запустились: ${result.error.message}`);
  if (result.status !== 0) return result.status ?? 1;
  checkedTree(checkedSha);
  return 0;
}

process.exitCode = main();
