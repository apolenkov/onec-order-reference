// Часть самопроверки, которая запускает программы целиком и читает их вывод: отказ check.ts
// от чужих аргументов и от ключа --gate не по правилам, падение каждых --gate на своей
// поломке и причина падения, которую печатает test.os.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { COMMON_MODULE, EXAMPLE_DIR, GATE_NAMES, copyTree, fail, tempDir, type GateName, type Tools } from "./core.ts";
import { gitleaksAvailable } from "./gates.ts";

interface Expectation {
  readonly title: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  /** Текст, который обязан напечатать упавший прогон. */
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

/** Окружение без npm_config_*: сама самопроверка может идти из-под npm. */
function cleanEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("npm_config_")),
  );
}

export function checkArguments(): boolean[] {
  const check = path.join(EXAMPLE_DIR, "check.ts");
  const run = (title: string, args: string[], says: string, env = cleanEnv()): boolean =>
    refusesAndSays({ title, command: process.execPath, args: [check, ...args], env, says });
  const message = path.join(tempDir("order-phone-message-"), "message.txt");
  writeFileSync(message, "fix: проверка\n");
  const results = [
    run("лишний аргумент check.ts", ["лишнее"], "лишний аргумент «лишнее»"),
    run("опечатка в ключе", ["--selftest"], "лишний аргумент «--selftest»"),
    run("npm run check --self-test без «--»", [], "забрал npm", {
      ...cleanEnv(),
      npm_config_self_test: "true",
    }),
    run("неизвестное имя ворот в --gate", ["--gate", "чтение"], "Неизвестное имя ворот"),
    run("--gate toString (ключ из прототипа)", ["--gate", "toString"], "Неизвестное имя ворот"),
    run("--gate без имени", ["--gate"], "После --gate нужно имя ворот"),
    run("--gate вместе с --fast", ["--gate", "format", "--fast"], "не сочетается с --fast"),
    run("--install --gate вместе с --self-test", ["--install", "--gate", "source", "--self-test"], "не сочетается с --self-test"),
    run("--self-test вместе с --message", ["--self-test", "--message", message], "--message не сочетается с --self-test"),
    run("--install вместе с --self-test", ["--install", "--self-test"], "--install не сочетается с --self-test"),
    run("--fast вместе с --fix", ["--fast", "--fix"], "--fast не сочетается с --fix"),
    run("--staged без --fast", ["--staged"], "--staged требует --fast"),
    run("полный прогон для отправки без gitleaks", ["--require-secrets"], "для отправки обязателен gitleaks", {
      ...cleanEnv(),
      GITLEAKS: path.join(EXAMPLE_DIR, "no-such-gitleaks"),
    }),
    run("--gate secrets без gitleaks", ["--gate", "secrets"], "--gate secrets требует gitleaks", {
      ...cleanEnv(),
      GITLEAKS: path.join(EXAMPLE_DIR, "no-such-gitleaks"),
    }),
  ];
  return results;
}

/** Файлы выпуска отвергают три типичные ошибки запуска: нет аргумента, форма не та, тега нет. */
export function checkReleaseFiles(): boolean[] {
  const release = path.join(EXAMPLE_DIR, "check", "release.ts");
  const run = (title: string, args: string[], says: string): boolean =>
    refusesAndSays({ title, command: process.execPath, args: [release, ...args], env: cleanEnv(), says });
  return [
    run("release.ts вызвана без тега", [], "Нужен тег вида v1.2.3"),
    run("release.ts: тег не вида v1.2.3", ["1.1.1"], "не похож на v1.2.3"),
    run("release.ts: такого тега нет", ["v9.9.9"], "Тега v9.9.9 нет в репозитории"),
  ];
}

/** Одна CLI-проверка `--gate`: существующая поломка и ворота, которые обязаны на ней упасть. */
export interface GateCliCase {
  readonly gate: GateName;
  readonly title: string;
  /** Текст, который обязан напечатать упавший прогон `check.ts --gate <имя>`. */
  readonly says: string;
  readonly corrupt: (copy: string) => void;
}

/** Каждый `--gate <имя>` обязан упасть на своей поломке — той же порче, что использует набор. */
export function checkGatesCli(
  sourceDir: string,
  cases: readonly GateCliCase[],
): { ok: boolean[]; skipped: number } {
  const missing = GATE_NAMES.filter((name) => !cases.some((testCase) => testCase.gate === name));
  if (missing.length > 0)
    fail(`Самопроверка: не у всех имён GATES есть случай «--gate»: ${missing.join(", ")}.`);
  const check = path.join(EXAMPLE_DIR, "check.ts");
  let skipped = 0;
  const ok = cases.flatMap((testCase) => {
    if (testCase.gate === "secrets" && !gitleaksAvailable()) {
      console.log(
        `\n=== Поломка: ${testCase.title} (ключ «--gate secrets») — пропуск: gitleaks не подключён ===`,
      );
      skipped += 1;
      return [];
    }
    const copy = copyTree(sourceDir, "order-phone-self-");
    testCase.corrupt(copy);
    return [
      refusesAndSays({
        title: `${testCase.title} — ключ «--gate ${testCase.gate}»`,
        command: process.execPath,
        args: [check, "--dir", copy, "--gate", testCase.gate],
        env: cleanEnv(),
        says: testCase.says,
      }),
    ];
  });
  return { ok, skipped };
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
