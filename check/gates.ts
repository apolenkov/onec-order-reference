// Ворота: кодировка выгрузки, секреты (gitleaks), длина реквизита «Телефон», версия
// (Configuration.xml = CHANGELOG = тег),
// сообщение коммита (Conventional Commits) и список изменённых .bsl для быстрых ворот хука.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { EXAMPLE_DIR, envOr, fail, firstLine, printAll, requireFile, run } from "./core.ts";

/**
 * Encoding gate: the dump must stay exactly as the Configurator writes it into this tree —
 * UTF-8 WITH a BOM, line endings LF (as in HEAD), no CR bytes, valid UTF-8 overall.
 */
function encodingProblems(file: string): string[] {
  const bytes = readFileSync(file);
  const problems: string[] = [];
  if (!(bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)) {
    problems.push(`${file} — нет BOM UTF-8: Конфигуратор выгружает .bsl с BOM, так он и читается`);
  }
  const cr = bytes.indexOf(0x0d);
  if (cr >= 0) {
    let line = 1;
    for (let index = 0; index < cr; index += 1) if (bytes[index] === 0x0a) line += 1;
    problems.push(`${file}:${String(line)} — символ CR: в этом дереве выгрузка хранится концами LF (как в HEAD)`);
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    problems.push(`${file} — содержимое не является корректным UTF-8`);
  }
  return problems;
}

export function checkEncoding(files: readonly string[]): boolean {
  if (files.length === 0) {
    console.log("Кодировка: файлов .bsl нет, проверять нечего.");
    return true;
  }
  const problems = files.flatMap(encodingProblems);
  printAll(problems);
  if (problems.length > 0) {
    console.error(
      "Кодировка: файл отличается от вида выгрузки Конфигуратора (UTF-8 с BOM, концы LF) — " +
        "пересохраните его так или выгрузите заново.",
    );
    return false;
  }
  console.log(`Кодировка: ${String(files.length)} файл(ов) .bsl — как выгрузил Конфигуратор: UTF-8 с BOM, концы LF.`);
  return true;
}

export function gitleaksAvailable(): boolean {
  return run(envOr("GITLEAKS", "gitleaks"), ["version"]).status === 0;
}

/** Secrets gate: gitleaks over the staged changes (--staged) or over the dump directory. */
export function checkSecrets(staged: boolean, sourceDir: string): boolean {
  const gitleaks = envOr("GITLEAKS", "gitleaks");
  if (!gitleaksAvailable()) {
    console.log(
      "Секреты: gitleaks не найден — ворота не подключены (починка: brew install gitleaks либо GITLEAKS=<путь>).",
    );
    return true;
  }
  const args = staged ? ["git", "--staged", EXAMPLE_DIR] : ["dir", sourceDir];
  const result = run(gitleaks, [...args, "--redact", "--no-banner"]);
  const report = `${result.stdout}${result.stderr}`.trim();
  // gitleaks exits 1 when it finds a leak (its default --exit-code is 1), so the code decides.
  if (result.status !== 0) {
    printAll(report.split("\n"));
    console.error(
      "Секреты: gitleaks нашёл утечку — удалите секрет из файла, храните его только зашифрованным (age).",
    );
    return false;
  }
  console.log(`Секреты: gitleaks — утечек нет (${staged ? "изменённые в индексе" : sourceDir}).`);
  return true;
}

/** Reads the configuration version from Configuration.xml; empty string when the tag is empty. */
function configurationVersion(sourceDir: string): string {
  const cfgFile = requireFile(
    path.join(sourceDir, "Configuration.xml"),
    "нет файла конфигурации — проверьте --dir.",
  );
  const match = /<Version>([^<]*)<\/Version>/u.exec(readFileSync(cfgFile, "utf8"));
  return (match?.[1] ?? "").trim();
}

function changelogVersion(rootDir: string): string {
  const file = path.join(rootDir, "CHANGELOG.md");
  if (!existsSync(file)) return "";
  const match = /^## \[(\d+\.\d+\.\d+)\]/mu.exec(readFileSync(file, "utf8"));
  return match?.[1] ?? "";
}

function latestTag(rootDir: string): string | null {
  if (!existsSync(path.join(rootDir, ".git"))) return null;
  const result = run("git", ["-C", rootDir, "describe", "--tags", "--abbrev=0"]);
  if (result.status !== 0) return "";
  return firstLine(result.stdout).replace(/^v/u, "");
}

/** Version gate: Configuration.xml <Version> = latest CHANGELOG entry = git tag (when present). */
export function checkVersion(sourceDir: string, rootDir: string): boolean {
  const config = configurationVersion(sourceDir);
  const changelog = changelogVersion(rootDir);
  const tag = latestTag(rootDir);
  const tagChecked = tag !== null && tag !== "";
  const parts = [
    `Configuration.xml=${config === "" ? "пусто" : config}`,
    `CHANGELOG.md=${changelog === "" ? "нет записи" : changelog}`,
  ];
  if (tagChecked) parts.push(`тег=${tag}`);
  const problems: string[] = [];
  if (config === "") problems.push("В Configuration.xml тег <Version> пуст.");
  if (changelog === "") problems.push("В CHANGELOG.md нет заголовка вида «## [1.2.3]».");
  if (config !== "" && changelog !== "" && config !== changelog) {
    problems.push("Версия конфигурации и запись CHANGELOG не совпадают.");
  }
  if (tagChecked && config !== "" && tag !== config) {
    problems.push("Последний тег и версия конфигурации не совпадают.");
  }
  if (!tagChecked) {
    problems.push(
      `Ворота тега не подключены: ${tag === null ? "нет .git" : "нет тегов"} — тег не проверялся, ` +
        "проставит и сверит выпускающий (уровень «выпуск»).",
    );
  }
  printAll(problems);
  if (problems.some((problem) => !problem.startsWith("Ворота тега"))) {
    console.error(`Версия: ${parts.join(", ")} — разнобой.`);
    return false;
  }
  console.log(
    tagChecked
      ? `Версия: ${parts.join(", ")} — сходится.`
      : `Версия: ${parts.join(", ")} — тег не проверялся.`,
  );
  return true;
}

/** The longest number the order must keep: «+7 900 000-00-00» is 16 characters. */
const PHONE_MIN_LENGTH = 16;

/** The «Телефон» attribute up to its string length; group 2 is the length itself. */
export const PHONE_LENGTH =
  /(<Name>Телефон<\/Name>(?:(?!<\/Attribute>)[\s\S])*?<v8:Length>)(\d+)(?=<\/v8:Length>)/u;

/**
 * Phone length gate: a short attribute silently cuts the number on the platform, and neither the
 * BSL gates nor the test read metadata. Length 0 means an unlimited string in 1C.
 */
export function checkPhoneLength(sourceDir: string): boolean {
  const file = requireFile(
    path.join(sourceDir, "Documents", "ЗаказПокупателя.xml"),
    "нет документа заказа — проверьте --dir.",
  );
  const found = PHONE_LENGTH.exec(readFileSync(file, "utf8"))?.[2];
  if (found === undefined) {
    console.error("Длина телефона: у документа нет строкового реквизита «Телефон».");
    return false;
  }
  const length = Number(found);
  const need = `нужно не меньше ${String(PHONE_MIN_LENGTH)}`;
  if (length !== 0 && length < PHONE_MIN_LENGTH) {
    console.error(
      `Длина телефона: у реквизита «Телефон» длина ${found}, ${need} — платформа молча обрежет номер.`,
    );
    return false;
  }
  console.log(`Длина телефона: у реквизита «Телефон» длина ${found}, ${need} — подходит.`);
  return true;
}

/** commit-msg gate: Conventional Commits first line; merge/revert/fixup/squash pass through. */
const CONVENTIONAL =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^()]+\))?!?: .+/u;

export function checkMessage(messageFile: string): boolean {
  const lines = readFileSync(messageFile, "utf8").split(/\r?\n/u);
  const subject = lines.map((line) => line.trim()).find((line) => line !== "" && !line.startsWith("#")) ?? "";
  if (subject === "") {
    console.error("Сообщение: пустое — напишите, что делает коммит.");
    return false;
  }
  if (/^(Merge |Revert ")/u.test(subject) || /^(fixup|squash)! /u.test(subject)) {
    console.log(`Сообщение: служебное («${firstLine(subject)}») — пропускаем.`);
    return true;
  }
  if (!CONVENTIONAL.test(subject)) {
    console.error(
      `Сообщение: «${subject}» не по Conventional Commits.\n` +
        "  Формат: тип: описание — типы feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert;\n" +
        "  необязательная область в скобках и ! перед двоеточием для ломающего изменения.",
    );
    return false;
  }
  console.log(`Сообщение: «${subject}» — по Conventional Commits.`);
  return true;
}

/** Staged .bsl files for the fast pre-commit gates; GATES_FILES overrides the git query. */
export function stagedBslFiles(): string[] {
  const override = process.env.GATES_FILES;
  let names: string[];
  if (override !== undefined && override !== "") {
    names = override.split("\n").filter((name) => name !== "");
  } else {
    const result = run("git", ["diff", "--cached", "--name-only", "--diff-filter=ACM"]);
    if (result.status !== 0) {
      return fail(`Не удалось получить список изменённых файлов: ${firstLine(result.stderr || result.stdout)}`);
    }
    names = result.stdout.split("\n").filter((name) => name !== "");
  }
  return names
    .filter((name) => name.endsWith(".bsl") && existsSync(path.join(EXAMPLE_DIR, name)))
    .map((name) => path.join(EXAMPLE_DIR, name));
}
