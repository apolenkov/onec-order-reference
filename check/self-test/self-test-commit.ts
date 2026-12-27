// Настоящий git commit с включёнными хуками: проверяется сам .githooks/pre-commit,
// а не только команда, которую он запускает.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import path from "node:path";

import { gitleaksAvailable } from "../gates.ts";
import {
  copyEnv,
  git,
  gitSettings,
  report,
  repositoryCopy,
  type Result,
  skip,
} from "./self-test-repo-tools.ts";

const HARMLESS = "DEMO=1\n";

interface Attempt {
  readonly title: string;
  readonly passes: boolean;
  readonly says: string;
  /** Настройка, с которой разработчик мог бы вызвать git. */
  readonly setting?: string;
  readonly env?: NodeJS.ProcessEnv;
}

function head(root: string): string {
  return spawnSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", env: copyEnv() })
    .stdout;
}

/** Хук решает, появится ли коммит, поэтому сверяется HEAD, а не только код выхода. */
function attempt(root: string, { title, passes, says, setting, env }: Attempt): Result {
  const before = head(root);
  const extra = setting === undefined ? [] : ["-c", setting];
  const result = spawnSync(
    "git",
    ["-C", root, ...gitSettings(".githooks"), ...extra, "commit", "-m", "test: проверка хука"],
    { encoding: "utf8", env: { ...copyEnv(), ...env } },
  );
  const output = `${result.stdout}${result.stderr}`;
  const committed = result.status === 0 && head(root) !== before;
  return report(title, committed === passes && output.includes(says), output);
}

const PLANTED = "коммит с токеном";
const COLOURED = "коммит с токеном при цветном выводе git";

/** Токен остаётся только в индексе: хук обязан читать то, что попадёт в коммит, а не диск. */
function checkPlanted(root: string, file: string, token: string): Result[] {
  writeFileSync(file, `GITHUB_TOKEN=${token}\n`);
  git(root, "add", "--all");
  writeFileSync(file, HARMLESS);
  const leak = { passes: false, says: "gitleaks нашёл утечку" };
  return [
    attempt(root, { title: PLANTED, ...leak }),
    attempt(root, { title: COLOURED, ...leak, setting: "color.ui=always" }),
  ];
}

export function checkCommitHook(token: string): Result[] {
  const root = repositoryCopy();
  git(root, "commit", "--quiet", "-m", "test: исходная выгрузка");
  // Новая папка: файл с занятым именем уже лежал бы в исходном коммите.
  const file = path.join(mkdtempSync(path.join(root, "docs", "hook-")), "demo.env");
  writeFileSync(file, HARMLESS);
  git(root, "add", "--all");
  const without = attempt(root, {
    title: "коммит без gitleaks",
    passes: false,
    says: "для коммита обязателен gitleaks",
    env: { GITLEAKS: path.join(root, "no-gitleaks") },
  });
  if (!gitleaksAvailable()) return [without, skip(PLANTED), skip(COLOURED)];
  const clean = attempt(root, {
    title: "обратная проверка: чистый коммит проходит через хук",
    passes: true,
    says: "pre-commit: быстро по изменённому — чисто",
  });
  return [without, clean, ...checkPlanted(root, file, token)];
}
