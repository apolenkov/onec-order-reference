// Часть самопроверки, которая запускает программы целиком и читает их вывод: отказ check.ts
// от чужих аргументов и причина падения, которую печатает test.os.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { COMMON_MODULE, EXAMPLE_DIR, copyTree, fail, type Tools } from "./core.ts";

interface Expectation {
  readonly title: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  /** The text the failing run must print. */
  readonly says: string;
}

function refusesAndSays(expected: Expectation): boolean {
  console.log(`\n=== Поломка: ${expected.title} ===`);
  const result = spawnSync(expected.command, expected.args, { encoding: "utf8", env: expected.env });
  const output = `${result.stdout}${result.stderr}`;
  const line = output.split("\n").find((text) => text.includes(expected.says));
  if (result.status !== 0 && line !== undefined) {
    console.log(`${line}\nСамопроверка: отказ с кодом ${String(result.status)} — как и задумано.`);
    return true;
  }
  console.error(
    `${output}\nСамопроверка: ждали отказ с текстом «${expected.says}», код ${String(result.status)}.`,
  );
  return false;
}

/** The environment without npm_config_*: the self-test itself may be running under npm. */
function cleanEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("npm_config_")),
  );
}

export function checkArguments(): boolean[] {
  const check = path.join(EXAMPLE_DIR, "check.ts");
  const run = (title: string, args: string[], says: string, env = cleanEnv()): boolean =>
    refusesAndSays({ title, command: process.execPath, args: [check, ...args], env, says });
  const results = [
    run("лишний аргумент check.ts", ["лишнее"], "лишний аргумент «лишнее»"),
    run("опечатка в ключе", ["--selftest"], "лишний аргумент «--selftest»"),
    run("npm run check --self-test без «--»", [], "забрал npm", {
      ...cleanEnv(),
      npm_config_self_test: "true",
    }),
  ];
  return results;
}

/** Release files refuse their three classic breakages: no tag, wrong shape, no changelog entry. */
export function checkReleaseFiles(): boolean[] {
  const release = path.join(EXAMPLE_DIR, "check", "release.ts");
  const run = (title: string, args: string[], says: string): boolean =>
    refusesAndSays({ title, command: process.execPath, args: [release, ...args], env: cleanEnv(), says });
  return [
    run("release.ts вызвана без тега", [], "Нужен тег вида v1.2.3"),
    run("release.ts: тег не вида v1.2.3", ["1.1.1"], "не похож на v1.2.3"),
    run("release.ts: в CHANGELOG.md нет записи версии", ["v9.9.9"], "В CHANGELOG.md нет записи [9.9.9]"),
  ];
}

export function checkTestReason(sourceDir: string, tools: Tools): boolean {
  const copy = copyTree(sourceDir, "order-phone-self-");
  const file = path.join(copy, COMMON_MODULE);
  const text = readFileSync(file, "utf8");
  const broken = text.replace(
    /Возврат\s+Проведение\s+И\s+ПустаяСтрока\(\s*Телефон\s*\);/u,
    'ВызватьИсключение "сбой внутри функции";',
  );
  if (broken === text) fail("Самопроверка: в общем модуле не найдена строка функции о телефоне.");
  writeFileSync(file, broken);
  return refusesAndSays({
    title: "функция правила падает при вызове — test.os должен назвать причину",
    command: tools.oscript,
    args: [path.join(EXAMPLE_DIR, "test.os"), file],
    env: process.env,
    says: "сбой внутри функции",
  });
}
