// Ворота: кодировка выгрузки, секреты (gitleaks), длина реквизита «Телефон», версия
// (Configuration.xml = CHANGELOG = тег),
// сообщение коммита (Conventional Commits) и список изменённых .bsl для быстрых ворот хука.
import { isUtf8 } from "node:buffer";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  envOr,
  envWithoutGit,
  EXAMPLE_DIR,
  fail,
  firstLine,
  hasBom,
  printAll,
  requireFile,
  type Run,
  run,
  tempDir,
} from "./core.ts";

/** Файл так, как он уйдёт в коммит: с диска или из индекса git. */
export interface Source {
  readonly file: string;
  readonly bytes: Buffer;
}

export function diskSources(files: readonly string[]): Source[] {
  return files.map((file) => ({ file, bytes: readFileSync(file) }));
}

const CR = "\r";
const LF = "\n";

function bomProblem({ file, bytes }: Source): string | null {
  return hasBom(bytes)
    ? null
    : `${file} — нет BOM UTF-8: Конфигуратор выгружает .bsl с BOM, так он и читается`;
}

function crProblem({ file, bytes }: Source): string | null {
  const cr = bytes.indexOf(CR);
  if (cr < 0) return null;
  const line = bytes.subarray(0, cr).toString("latin1").split(LF).length;
  return `${file}:${String(line)} — символ CR: в этом дереве выгрузка хранится концами LF (как в HEAD)`;
}

function utf8Problem({ file, bytes }: Source): string | null {
  return isUtf8(bytes) ? null : `${file} — содержимое не является корректным UTF-8`;
}

/**
 * Ворота кодировки: выгрузка обязана оставаться ровно такой, какой Конфигуратор пишет её
 * в это дерево — UTF-8 обязательно с BOM, концы строк LF (как в HEAD), без байтов CR,
 * корректный UTF-8 целиком.
 */
function encodingProblems(source: Source): string[] {
  return [bomProblem, crProblem, utf8Problem]
    .map((problemOf) => problemOf(source))
    .filter((problem) => problem !== null);
}

export function checkEncoding(files: readonly Source[]): boolean {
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
  console.log(
    `Кодировка: ${String(files.length)} файл(ов) .bsl — как выгрузил Конфигуратор: UTF-8 с BOM, концы LF.`,
  );
  return true;
}

function gitleaksCommand(): string {
  return envOr("GITLEAKS", "gitleaks");
}

export function gitleaksAvailable(): boolean {
  return run(gitleaksCommand(), ["version"]).status === 0;
}

export type Secrets = "clean" | "leak" | "skipped";

/** Последняя строка зелёного полного прогона; она не обещает того, что не проверялось. */
export function verdict(secrets: Secrets): string {
  return secrets === "skipped"
    ? "Все ворота зелёные, кроме секретов: gitleaks не подключён, они не проверялись"
    : "Все ворота зелёные";
}

/** Правила по умолчанию, кроме скачанных инструментов и папки git. */
const GITLEAKS_CONFIG = [
  "[extend]",
  "useDefault = true",
  "[[allowlists]]",
  "paths = ['''(^|/)\\.cache/''', '''(^|/)\\.git/''']",
  "",
].join("\n");

/** Запускает gitleaks по изменённому в индексе (--staged) или по всем файлам данных папок. */
function scanSecrets(gitleaks: string, staged: boolean, roots: readonly string[]): Run[] {
  const common = ["--redact", "--no-banner"];
  if (staged) {
    // gitleaks читает вывод git diff; цвет, включённый у разработчика, мешает правилам.
    const settings = `${process.env.GIT_CONFIG_PARAMETERS ?? ""} 'color.diff=false'`.trimStart();
    const env = { ...process.env, GIT_CONFIG_PARAMETERS: settings };
    return [run(gitleaks, ["git", "--staged", EXAMPLE_DIR, ...common], { env })];
  }
  const config = path.join(tempDir("order-phone-leaks-"), "gitleaks.toml");
  writeFileSync(config, GITLEAKS_CONFIG);
  // Сканирование идёт изнутри папки, чтобы разрешённые пути считались от неё.
  return roots.map((root) =>
    run(gitleaks, ["dir", ".", "--config", config, ...common], { cwd: root }),
  );
}

/** Ворота секретов: gitleaks по изменённому в индексе (--staged) или по всем файлам данных папок. */
export function checkSecrets(staged: boolean, roots: readonly string[]): Secrets {
  if (!gitleaksAvailable()) {
    console.log(
      "Секреты: gitleaks не найден — ворота не подключены, секреты не проверялись " +
        "(поставьте gitleaks: https://github.com/gitleaks/gitleaks#installing — или задайте GITLEAKS=<путь>).",
    );
    return "skipped";
  }
  // При утечке gitleaks выходит с кодом 1 (его --exit-code по умолчанию — 1), поэтому решает код.
  const found = scanSecrets(gitleaksCommand(), staged, roots).filter(({ status }) => status !== 0);
  for (const result of found) printAll(`${result.stdout}${result.stderr}`.trim().split("\n"));
  if (found.length > 0) {
    console.error(
      "Секреты: gitleaks нашёл утечку — удалите секрет из файла, храните его только зашифрованным (age).",
    );
    return "leak";
  }
  console.log(
    `Секреты: gitleaks — утечек нет (${staged ? "изменённые в индексе" : roots.join(", ")}).`,
  );
  return "clean";
}

/** Читает версию конфигурации из Configuration.xml; пустая строка, если тег пуст. */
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

function git(rootDir: string, args: readonly string[]): string[] | null {
  const result = run("git", ["-C", rootDir, ...args], { env: envWithoutGit() });
  return result.status === 0 ? result.stdout.split("\n").filter((line) => line !== "") : null;
}

function latestTag(rootDir: string): string | null {
  if (!existsSync(path.join(rootDir, ".git"))) return null;
  const found = git(rootDir, ["describe", "--tags", "--match", "v[0-9]*", "--abbrev=0"]);
  return (found?.[0] ?? "").replace(/^v/u, "");
}

/** Теги версии на HEAD, но только пока src и CHANGELOG.md ровно те же, что в этом коммите. */
function tagsOfCommittedHead(rootDir: string): string[] {
  const changed = git(rootDir, ["status", "--porcelain", "--", "src", "CHANGELOG.md"]);
  if (changed === null || changed.length > 0) return [];
  return (git(rootDir, ["tag", "--points-at", "HEAD", "--list", "v[0-9]*"]) ?? []).map((tag) =>
    tag.replace(/^v/u, ""),
  );
}

/** Версия x.y.z `version` меньше (вышла раньше), чем `other`? Суффикс тега (пре-релиз или сборка) не учитывается. */
function isOlder(version: string, other: string): boolean {
  return version.localeCompare(other.replace(/[-+].*$/u, ""), "en", { numeric: true }) < 0;
}

/** Версионный тег и слова «не поставлен»; голые «нет» и «не стоит» считаются только в конце фразы. */
const VERSION = "v(\\d+\\.\\d+\\.\\d+)";
const PHRASE_END = "(?=\\s*(?:[.,;:|)]|$))";
const LINK = "\\s*(?:[—–:-]\\s*)?";
const TAG_NOT_SET: readonly RegExp[] = [
  `${VERSION}${LINK}(?:(?:ещё|пока)\\s+)?не\\s+поставлен`,
  `${VERSION}${LINK}(?:(?:ещё|пока)\\s+)?не\\s+стоит${PHRASE_END}`,
  `${VERSION}${LINK}(?:ещё|пока)\\s+нет${PHRASE_END}`,
  `не\\s+поставлен\\s+тег\\s+${VERSION}`,
].map((source) => new RegExp(source, "gmu"));

/** Документы, которые всё ещё пишут, что тега нет, хотя в репозитории он уже есть. */
function staleTagClaims(rootDir: string): string[] {
  const tags = new Set(git(rootDir, ["tag", "--list", "v[0-9]*"]) ?? []);
  const docsDir = path.join(rootDir, "docs");
  const files = [rootDir, docsDir]
    .filter((dir) => existsSync(dir))
    .flatMap((dir) => readdirSync(dir).map((name) => path.join(dir, name)))
    .filter((file) => file.endsWith(".md"));
  return files.flatMap((file) => {
    // Выделение и кавычки вокруг версии не меняют того, что говорит фраза.
    const text = readFileSync(file, "utf8").replace(/[*`«»"„“]/gu, "");
    return TAG_NOT_SET.flatMap((pattern) => [...text.matchAll(pattern)])
      .filter((match) => tags.has(`v${match[1] ?? ""}`))
      .map(
        (match) => `${path.relative(rootDir, file)}: «${match[0]}», а тег v${match[1] ?? ""} есть.`,
      );
  });
}

function tagProblem(config: string, tag: string, rootDir: string): string | null {
  const here = tagsOfCommittedHead(rootDir);
  if (here.length > 0 && !here.includes(config)) {
    return `На коммите стоит тег v${here.join(", v")}, а версия конфигурации — ${config}.`;
  }
  if (isOlder(config, tag)) return `Версия конфигурации ${config} старше последнего тега v${tag}.`;
  return null;
}

/** Что сравнивают ворота версии; тега нет без .git (null) и в репозитории без тегов (пусто). */
interface Versions {
  readonly config: string;
  readonly changelog: string;
  readonly tag: string | null;
}

function describeVersions({ config, changelog, tag }: Versions): string {
  const parts = [
    `Configuration.xml=${config === "" ? "пусто" : config}`,
    `CHANGELOG.md=${changelog === "" ? "нет записи" : changelog}`,
  ];
  return [...parts, ...(hasTag(tag) ? [`тег=${tag}`] : [])].join(", ");
}

function hasTag(tag: string | null): tag is string {
  return tag !== null && tag !== "";
}

/** Версия конфигурации и запись CHANGELOG: обе на месте и равны. */
function fileProblems({ config, changelog }: Versions): string[] {
  const missing = [
    ...(config === "" ? ["В Configuration.xml тег <Version> пуст."] : []),
    ...(changelog === "" ? ["В CHANGELOG.md нет заголовка вида «## [1.2.3]»."] : []),
  ];
  if (missing.length > 0 || config === changelog) return missing;
  return ["Версия конфигурации и запись CHANGELOG не совпадают."];
}

function tagProblems({ config, tag }: Versions, rootDir: string): string[] {
  if (!hasTag(tag)) return [];
  const problem = config === "" ? null : tagProblem(config, tag, rootDir);
  return [...staleTagClaims(rootDir), ...(problem === null ? [] : [problem])];
}

function printVersions(versions: Versions): void {
  const { config, tag } = versions;
  const parts = describeVersions(versions);
  const reason = tag === null ? "нет .git" : "нет тегов";
  if (hasTag(tag)) {
    const ahead = config === tag ? "сходится" : "новее последнего тега, выпуск ещё не помечен";
    console.log(`Версия: ${parts} — ${ahead}.`);
    return;
  }
  console.log(
    `Ворота тега не подключены: ${reason} — тег не проверялся, ` +
      "проставит и сверит выпускающий (уровень «выпуск»).",
  );
  console.log(`Версия: ${parts} — тег не проверялся.`);
}

/**
 * Ворота версии: <Version> в Configuration.xml = последняя запись CHANGELOG. Она может быть
 * новее последнего тега git (готовится выпуск), но никогда не меньше него; на помеченном коммите равна тегу.
 */
export function checkVersion(sourceDir: string, rootDir: string): boolean {
  const versions = {
    config: configurationVersion(sourceDir),
    changelog: changelogVersion(rootDir),
    tag: latestTag(rootDir),
  };
  const problems = [...fileProblems(versions), ...tagProblems(versions, rootDir)];
  printAll(problems);
  if (problems.length > 0) {
    console.error(`Версия: ${describeVersions(versions)} — разнобой.`);
    return false;
  }
  printVersions(versions);
  return true;
}

/** Самый длинный номер, который заказ обязан сохранить: «+7 900 000-00-00» — 16 знаков. */
const PHONE_MIN_LENGTH = 16;

/** Реквизит «Телефон» вплоть до его строковой длины; группа 2 — сама длина. */
export const PHONE_LENGTH =
  /(<Name>Телефон<\/Name>(?:(?!<\/Attribute>)[\s\S])*?<v8:StringQualifiers>\s*<v8:Length>)(\d+)(?=<\/v8:Length>)/u;

/**
 * Ворота длины телефона: короткий реквизит на платформе молча обрежет номер, а ворота BSL
 * и тест метаданные не читают. Длина 0 в 1С означает неограниченную строку.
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
  const verdict = length === 0 ? "это неограниченная строка" : need;
  console.log(`Длина телефона: у реквизита «Телефон» длина ${found}, ${verdict} — подходит.`);
  return true;
}

/** Ворота сообщения коммита: первая строка по Conventional Commits; merge/revert/fixup/squash пропускаются. */
const CONVENTIONAL =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^()]+\))?!?: .+/u;

export function checkMessage(messageFile: string): boolean {
  const lines = readFileSync(messageFile, "utf8").split(/\r?\n/u);
  const subject =
    lines.map((line) => line.trim()).find((line) => line !== "" && !line.startsWith("#")) ?? "";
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

/** Сколько вывода git помещается в память: 64 МиБ. */
const MAX_GIT_OUTPUT = 67_108_864;

function gitBytes(args: readonly string[]): Buffer {
  const result = spawnSync("git", ["-C", EXAMPLE_DIR, ...args], { maxBuffer: MAX_GIT_OUTPUT });
  if (result.status !== 0) {
    return fail(`git не выполнился: ${result.error?.message ?? firstLine(String(result.stderr))}`);
  }
  return result.stdout;
}

/**
 * .bsl-файлы из индекса для быстрых ворот pre-commit — с содержимым индекса (не с диска).
 * `-z` сохраняет кириллические имена как есть. GATES_FILES заменяет запрос git и читает диск.
 */
export function stagedSources(): Source[] {
  const override = process.env.GATES_FILES;
  if (override !== undefined && override !== "") {
    const files = override.split("\n").map((name) => path.join(EXAMPLE_DIR, name));
    return diskSources(files.filter((file) => file.endsWith(".bsl") && existsSync(file)));
  }
  const names = gitBytes([
    "diff",
    "--cached",
    "--name-only",
    "-z",
    "--relative",
    "--diff-filter=ACMR",
  ])
    .toString("utf8")
    .split("\0")
    .filter((name) => name.endsWith(".bsl"));
  return names.map((name) => ({
    file: path.join(EXAMPLE_DIR, name),
    bytes: gitBytes(["show", `:./${name}`]),
  }));
}
