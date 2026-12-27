// Общие помощники самопроверки: одноразовая копия репозитория, запуск ворот и результат.
import { spawnSync } from "node:child_process";
import { cpSync } from "node:fs";
import { devNull } from "node:os";
import path from "node:path";
import process from "node:process";

import { envWithoutGit, EXAMPLE_DIR, fail, tempDir } from "../core.ts";
import { recordCoverageCopy } from "./coverage-manifest.ts";

/** `control` отмечает обратную проверку: годный вход, который обязан пройти, не считается поломкой. */
export interface Result {
  readonly ok: boolean;
  readonly control: boolean;
  /** Не запускалось вовсе: не засчитывается ни как пойманное, ни как проверенное. */
  readonly skipped?: true;
}

export function skip(title: string): Result {
  console.log(`\n=== Поломка: ${title} — пропуск: gitleaks не подключён ===`);
  return { ok: true, control: false, skipped: true };
}

export function report(title: string, ok: boolean, detail = ""): Result {
  const control = title.startsWith("обратная проверка: ");
  console.log(`\n=== ${control ? "Проверка" : "Поломка"}: ${title} ===`);
  if (ok) console.log("Самопроверка: ворота ответили как задумано.");
  else console.error(`${detail}\nСамопроверка: ворота ответили не так.`);
  return { ok, control };
}

/** Подписи и глобальные хуки разработчика не должны попадать в одноразовый репозиторий. */
export function gitSettings(hooks: string): string[] {
  return [
    "user.name=self-test",
    "user.email=self-test@example.invalid",
    "commit.gpgsign=false",
    "tag.gpgsign=false",
    `core.hooksPath=${hooks}`,
  ].flatMap((setting) => ["-c", setting]);
}

export function git(root: string, ...args: string[]): void {
  const result = spawnSync("git", ["-C", root, ...gitSettings(devNull), ...args], {
    encoding: "utf8",
    env: envWithoutGit(),
  });
  if (result.status !== 0) fail(`Самопроверка: git ${args.join(" ")} — ${result.stderr}`);
}

/** Одноразовый репозиторий с файлами этого репозитория: они в индексе, но не в коммите. */
export function repositoryCopy(): string {
  const root = tempDir("order-phone-repo-");
  const skipped = new Set([".git", ".cache", "node_modules"]);
  cpSync(EXAMPLE_DIR, root, {
    recursive: true,
    filter: (source) => !skipped.has(path.basename(source)),
  });
  recordCoverageCopy(root);
  git(root, "init", "--quiet");
  git(root, "add", "--all");
  return root;
}

interface ExpectedMessage {
  readonly title: string;
  readonly text: string;
  /** Второй фрагмент должен быть на той же строке — например путь и причина ошибки. */
  readonly alongside?: string;
}

interface Expected {
  readonly title: string;
  readonly args: readonly string[];
  readonly passes: boolean;
  /** Текст, который обязан напечатать прогон. */
  readonly says: string | readonly ExpectedMessage[];
  readonly env?: NodeJS.ProcessEnv;
}

/** Окружение для копии: без настроек npm и git, которые остались от внешнего запуска. */
export function copyEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(envWithoutGit()).filter(
      ([name]) => !name.startsWith("npm_config_") && name !== "GATES_FILES",
    ),
  );
}

function matchingLine(output: string, { text, alongside }: ExpectedMessage): string | undefined {
  return output
    .split("\n")
    .find((line) => line.includes(text) && (alongside === undefined || line.includes(alongside)));
}

/** Запускает check.ts копии так, как это сделал бы хук, и сравнивает код выхода и вывод. */
export function runCopy(root: string, expected: Expected): Result {
  const result = spawnSync(process.execPath, [path.join(root, "check.ts"), ...expected.args], {
    cwd: root,
    encoding: "utf8",
    env: { ...copyEnv(), ...expected.env },
  });
  return verifyCopy(expected, result.status, `${result.stdout}${result.stderr}`);
}

function expectedMessages(expected: Expected): readonly ExpectedMessage[] {
  return typeof expected.says === "string"
    ? [{ title: expected.title, text: expected.says }]
    : expected.says;
}

function printEvidence(
  expected: Expected,
  output: string,
  messages: readonly ExpectedMessage[],
): void {
  if (typeof expected.says === "string") return;
  for (const message of messages) console.log(matchingLine(output, message));
}

function verifyCopy(expected: Expected, status: number | null, output: string): Result {
  const messages = expectedMessages(expected);
  const missing = messages.filter((message) => matchingLine(output, message) === undefined);
  const ok = status === (expected.passes ? 0 : 1) && missing.length === 0;
  const absent = missing
    .map(({ title, text, alongside }) => `Не было строки «${title}»: ${text} ${alongside ?? ""}`)
    .join("\n");
  const checked = report(expected.title, ok, `${output}код ${String(status)}\n${absent}`);
  if (ok) printEvidence(expected, output, messages);
  return checked;
}
