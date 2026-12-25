// Проверка настоящей точки входа pre-push на одноразовом Git-дереве.
// Тяжёлые проверки заменены только внутри копии двумя контрольными процессами.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";

import { envWithoutGit, fail } from "./core.ts";
import type { Result } from "./self-test-repo.ts";

type Git = (root: string, ...args: string[]) => void;
type Report = (title: string, ok: boolean, detail?: string) => Result;
interface Probe {
  readonly title: string;
  readonly input: string;
  readonly passes: boolean;
  readonly says: string;
  readonly started: boolean;
  readonly standard?: boolean;
  readonly mutation?: "full" | "standard" | "failure";
}

const FULL_MARKER = "FULL CHECKS STARTED";
const STANDARD_MARKER = "STANDARD CHECKS STARTED";
const INPUT = "src/push-probe.txt";

function sha(root: string, ref: string): string {
  const result = spawnSync("git", ["-C", root, "rev-parse", ref], {
    env: envWithoutGit(),
    encoding: "utf8",
  });
  if (result.status !== 0) fail("Самопроверка: не удалось определить SHA.");
  return result.stdout.trim();
}

function installProbes(root: string): void {
  writeFileSync(
    path.join(root, "check.ts"),
    [
      'import { writeFileSync } from "node:fs";',
      'if (!process.argv.includes("--require-secrets")) process.exit(1);',
      `console.log("${FULL_MARKER}");`,
      'if (process.env.PUSH_PROBE_MODE === "full") writeFileSync("src/push-probe.txt", "mutated!\\n");',
    ].join("\n"),
  );
  writeFileSync(
    path.join(root, "check", "standard-probe.ts"),
    [
      'import { writeFileSync } from "node:fs";',
      `console.log("${STANDARD_MARKER}");`,
      'if (process.env.PUSH_PROBE_MODE === "standard") writeFileSync("src/push-probe.txt", "mutated!\\n");',
      'if (process.env.PUSH_PROBE_MODE === "failure") process.exit(1);',
    ].join("\n"),
  );
  setStandardProbe(root);
}

function setStandardProbe(root: string): void {
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  pkg.scripts.standard = "node check/standard-probe.ts";
  writeFileSync(path.join(root, "package.json"), JSON.stringify(pkg));
}

function runProbe(root: string, report: Report, probe: Probe): Result {
  const env = envWithoutGit();
  const result = spawnSync("sh", [path.join(root, ".githooks", "pre-push")], {
    cwd: root,
    encoding: "utf8",
    input: probe.input,
    env: { ...env, PUSH_PROBE_MODE: probe.mutation ?? "" },
  });
  const output = `${result.stdout}${result.stderr}`;
  const ok =
    result.status === (probe.passes ? 0 : 1) &&
    output.includes(probe.says) &&
    output.includes(FULL_MARKER) === probe.started &&
    output.includes(STANDARD_MARKER) === (probe.standard ?? probe.started);
  return report(probe.title, ok, `${output}код ${String(result.status)}`);
}
type ProbeOptions = Partial<Omit<Probe, "title" | "says">>;
type RunProbe = (title: string, says: string, options?: ProbeOptions) => Result;
type Refs = (sha: string, localRef?: string) => string;
interface Context {
  readonly root: string;
  readonly git: Git;
  readonly run: RunProbe;
  readonly current: string;
  readonly refs: Refs;
  readonly base: string;
}
const OTHER_COMMIT = "Переключитесь на отправляемый коммит";
const DIRTY = "рабочие файлы отличаются";
const UNTRACKED = "неотслеживаемые файлы";
const MUTATED = "mutated!\n";
const GOOD = { passes: true, started: true };

function checkRefs({ root, git, run, current, refs, base }: Context): Result[] {
  git(root, "tag", "-a", "v0.0.1", "-m", "synthetic");
  const tag = sha(root, "refs/tags/v0.0.1");
  return [
    run(
      "обратная проверка: чистое дерево соответствует отправляемому SHA",
      "индекс и содержимое рабочих файлов совпадают",
      GOOD,
    ),
    run("отправляется другой коммит", OTHER_COMMIT, { input: refs(base) }),
    run("неверная строка Git", "неверная строка", { input: "сломанный ввод\n" }),
    run("обратная проверка: аннотированный тег указывает на проверяемый HEAD", "совпадают", {
      ...GOOD,
      input: refs(tag, "refs/tags/v0.0.1"),
    }),
    run("одна из нескольких отправок относится к другому коммиту", OTHER_COMMIT, {
      input: refs(current) + refs(base),
    }),
  ];
}

function checkDirty({ root, git, run }: Context): Result[] {
  const file = path.join(root, INPUT);
  const times = statSync(file);
  writeFileSync(file, MUTATED);
  utimesSync(file, times.atime, times.mtime);
  const dirty = run("исправление осталось в рабочих файлах (размер и время прежние)", DIRTY);
  git(root, "add", INPUT);
  const staged = run("правка осталась в индексе", "индекс отличается");
  git(root, "reset", "--quiet", "HEAD", "--", INPUT);
  git(root, "checkout", "--", INPUT);
  return [dirty, staged];
}

function checkHidden({ root, git, run }: Context): Result[] {
  return ["assume-unchanged", "skip-worktree"].map((flag) => {
    git(root, "update-index", `--${flag}`, INPUT);
    writeFileSync(path.join(root, INPUT), MUTATED);
    const result = run(`правка скрыта флагом ${flag}`, "скрытые флаги индекса");
    git(root, "update-index", `--no-${flag}`, INPUT);
    git(root, "checkout", "--", INPUT);
    return result;
  });
}

function checkUntracked({ root, run }: Context): Result[] {
  const untracked = path.join(root, "probe.txt");
  writeFileSync(untracked, "new\n");
  const extra = run("неотслеживаемый файл перед отправкой", UNTRACKED);
  rmSync(untracked);
  const ignored = path.join(root, "src", "ConfigDumpInfo.xml");
  writeFileSync(ignored, "<other/>");
  const hidden = run("игнорируемый вход в src перед отправкой", UNTRACKED);
  rmSync(ignored);
  mkdirSync(path.join(root, ".cache"), { recursive: true });
  writeFileSync(path.join(root, ".cache", "probe.txt"), "ignored\n");
  const cache = run("обратная проверка: игнорируемый кеш вне src не мешает", "совпадают", GOOD);
  return [extra, hidden, cache];
}

function checkGates({ root, git, run, current, refs }: Context): Result[] {
  const full = run("рабочий файл изменился во время ворот", DIRTY, {
    started: true,
    mutation: "full",
  });
  git(root, "checkout", "--", INPUT);
  const standard = run("рабочий файл изменился во время проверок стандарта", DIRTY, {
    started: true,
    mutation: "standard",
  });
  git(root, "checkout", "--", INPUT);
  const failure = run("проверки стандарта упали", "отправка остановлена", {
    started: true,
    mutation: "failure",
  });
  rmSync(path.join(root, "node_modules"), { recursive: true });
  const missing = run(
    "пакеты npm не установлены",
    "обязательные проверки кода ворот требуют npm ci",
  );
  const deleted = run(
    "обратная проверка: только удаление ссылки без проверки коммита",
    "только удаления ссылок",
    { passes: true, input: refs("0".repeat(current.length), "(delete)") },
  );
  return [full, standard, failure, missing, deleted];
}

function prepare(root: string, git: Git): { base: string; current: string } {
  const inputFile = path.join(root, INPUT);
  writeFileSync(inputFile, "original\n");
  installProbes(root);
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "-m", "test: push base");
  const base = sha(root, "HEAD");
  writeFileSync(inputFile, "expected\n");
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "-m", "test: push head");
  const current = sha(root, "HEAD");
  mkdirSync(path.join(root, "node_modules"));
  return { base, current };
}

export function checkPushGuard(root: string, git: Git, report: Report): Result[] {
  const { base, current } = prepare(root, git);
  const refs: Refs = (value, localRef = "refs/heads/topic") =>
    `${localRef} ${value} refs/heads/topic ${"0".repeat(current.length)}\n`;
  const run: RunProbe = (title, says, options) =>
    runProbe(root, report, {
      title,
      says,
      input: refs(current),
      passes: false,
      started: false,
      ...options,
    });
  const context = { root, git, run, current, refs, base };
  return [
    ...checkRefs(context),
    ...checkDirty(context),
    ...checkHidden(context),
    ...checkUntracked(context),
    ...checkGates(context),
  ];
}
