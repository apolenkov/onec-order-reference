// Перед отправкой проверяем именно коммит из stdin хука, а не произвольное дерево.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import { envWithoutGit, EXAMPLE_DIR, fail } from "./core.ts";
import { checkedTree, git, head } from "./push-tree.ts";

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const ZERO = /^0+$/u;
const REF_FIELDS = 4;
const isSha = (value: string, size: number): boolean => SHA.test(value) && value.length === size;

interface PushRef {
  readonly localRef: string;
  readonly localSha: string;
}

function parseRef(line: string, length: number): PushRef {
  const fields = line.split(/\s+/u);
  const [localRef = "", localSha = "", remoteRef = "", remoteSha = ""] = fields;
  if (
    fields.length !== REF_FIELDS ||
    !localRef ||
    !remoteRef ||
    !isSha(localSha, length) ||
    !isSha(remoteSha, length)
  )
    return fail("pre-push: неверная строка входных данных Git.");
  return { localRef, localSha };
}

function checkRef(line: string, checkedSha: string): boolean {
  const { localRef, localSha } = parseRef(line, checkedSha.length);
  if (ZERO.test(localSha)) {
    if (localRef !== "(delete)")
      return fail("pre-push: нулевой SHA допустим только при удалении ссылки.");
    return false;
  }
  const commit = git(["rev-parse", "--verify", `${localSha}^{commit}`]).trim();
  if (commit !== checkedSha)
    return fail(
      `pre-push: отправляется ${commit}, а проверяемое дерево — ${checkedSha}. Переключитесь на отправляемый коммит.`,
    );
  return true;
}

/** Проверяем все строки, даже если первая уже содержит обновление. */
function checkRefs(input: string, checkedSha: string): boolean {
  const lines = input
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const updates = lines.map((line) => checkRef(line, checkedSha));
  return updates.includes(true) || lines.length === 0;
}

function gate(command: string, args: readonly string[]): number {
  const result = spawnSync(command, args, {
    cwd: EXAMPLE_DIR,
    env: envWithoutGit(),
    stdio: "inherit",
  });
  if (result.error) console.error(`pre-push: проверки не запустились: ${result.error.message}`);
  return result.status ?? 1;
}

function runGates(): number {
  if (!existsSync(path.join(EXAMPLE_DIR, "node_modules")))
    return fail("pre-push: обязательные проверки кода ворот требуют npm ci.");
  const full = gate(process.execPath, [path.join(EXAMPLE_DIR, "check.ts"), "--require-secrets"]);
  if (full !== 0) return full;
  // Git уже запускает этот хук через sh; одна постоянная команда работает и в Git for Windows.
  return gate("sh", ["-c", "npm run --silent standard"]);
}

function main(): number {
  const checkedSha = head();
  if (!checkRefs(readFileSync(0, "utf8"), checkedSha)) {
    console.log("pre-push: отправляются только удаления ссылок, проверять коммиты нечего.");
    return 0;
  }
  const start = performance.now();
  checkedTree(checkedSha);
  console.log(
    `pre-push: SHA ${checkedSha}, индекс и содержимое рабочих файлов совпадают (${Math.round(performance.now() - start)} мс).`,
  );
  const result = runGates();
  if (result !== 0) return result;
  checkedTree(checkedSha);
  return 0;
}

process.exitCode = main();
