#!/usr/bin/env node
// Release files: a zip of the src folder at the tag, a sha256 file for it and the release
// notes text. The script only reads the repository through git and writes into dist/; the
// release itself on GitHub creates `gh release create` (see .github/workflows/release.yml).
// Usage: node check/release.ts <tag> [--repo <папка репозитория>] [--out <папка вывода>]
// npm run release:files -- v1.2.3 does the same from the repository root.
// The tag must already exist, and CHANGELOG.md must already have the entry of that version:
// the script releases what is there, it never moves tags and never edits the changelog.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { EXAMPLE_DIR, envWithoutGit, fail, firstLine, run } from "./core.ts";

/** The only tag shape a release is built from: v1.2.3 and nothing else. */
const TAG_SHAPE = /^v[0-9]+\.[0-9]+\.[0-9]+$/u;

interface Options {
  readonly tag: string;
  readonly repo: string;
  readonly out: string;
}

function valueAfter(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) return fail(`После ${flag} нужен аргумент.`);
  return value;
}

function git(repo: string, args: readonly string[]) {
  return run("git", ["-C", repo, ...args], { env: envWithoutGit() });
}

/** The first free argument is the tag; unknown keys and a second free argument are refused. */
function parseArgs(argv: readonly string[]): Options {
  const flags = new Set(["--repo", "--out"]);
  const free: string[] = [];
  let repo = EXAMPLE_DIR;
  let out = "";
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--repo") {
      repo = path.resolve(valueAfter(argv, index, "--repo"));
      index += 1;
    } else if (arg === "--out") {
      out = path.resolve(valueAfter(argv, index, "--out"));
      index += 1;
    } else if (arg.startsWith("--")) {
      fail(`Неизвестный или лишний аргумент «${arg}». Известные ключи: ${[...flags].join(", ")}.`);
    } else {
      free.push(arg);
    }
  }
  if (free.length === 0) return fail("Нужен тег вида v1.2.3, например: npm run release:files -- v1.2.3");
  if (free.length > 1) return fail(`Лишние аргументы «${free.slice(1).join(" ")}» — тег нужен один.`);
  const tag = free[0] ?? "";
  if (!TAG_SHAPE.test(tag)) {
    return fail(`Тег «${tag}» не похож на v1.2.3: нужно v<мажор>.<минор>.<патч> без других знаков.`);
  }
  return { tag, repo, out: out === "" ? path.join(repo, "dist") : out };
}

/**
 * The entry «## [1.1.1] - …» up to the next «## » heading, without the heading itself.
 * The file is read next to the repository folder given: changelog entries are only added to,
 * never rewritten, so the entry of an old version reads the same in the tag and in the copy.
 */
function changelogEntry(file: string, version: string): string {
  if (!existsSync(file)) return fail("В этой версии нет CHANGELOG.md — текст выпуска взять неоткуда.");
  const lines = readFileSync(file, "utf8").split("\n");
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start < 0) {
    return fail(`В CHANGELOG.md нет записи [${version}] — выпускать нечего: сначала добавьте запись версии туда.`);
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
}

/** The https address of the repository for a link into docs/; null when the remote is not http(s). */
function repoWebUrl(repo: string): string | null {
  const url = git(repo, ["config", "--get", "remote.origin.url"]).stdout.trim();
  const ssh = /^git@([^:]+):(.+?)(?:\.git)?$/u.exec(url);
  if (ssh !== null) return `https://${ssh[1] ?? ""}/${ssh[2] ?? ""}`;
  const http = /^https?:\/\/([^/]+)\/(.+?)(?:\.git)?$/u.exec(url);
  if (http !== null) return `https://${http[1] ?? ""}/${http[2] ?? ""}`;
  return null;
}

/** Notes of the release: the changelog entry, then the same install path as in docs/release.md. */
function releaseNotes(entry: string, repo: string, tag: string, zipName: string): string {
  const web = repoWebUrl(repo);
  const link = web === null ? "docs/release.md в репозитории этого выпуска" : `<${web}/blob/${tag}/docs/release.md>`;
  return [
    entry,
    "",
    "## Как поставить",
    "",
    "1. Сделать копию базы (`.dt`) перед обновлением — раздел «Копия базы» файла `docs/release.md`.",
    `2. Собрать файл конфигурации (.cf) из папки src/ архива ${zipName} — Конфигуратор на машине`,
    "   с платформой 1С, раздел «От `src/` к `.cf`».",
    "3. Загрузить `.cf` в базу (`/LoadCfg`) и обновить конфигурацию базы данных — раздел «Обновление базы».",
    "4. Проверить: коды возврата шагов равны 0, конфигурация и модули проходят проверки, сценарии",
    "   выпуска прогнаны руками — раздел «Проверка после обновления».",
    "5. Если обновление не удалось — откатиться к копии — раздел «Откат».",
    "",
    `Полный порядок с точными командами — ${link}.`,
    "",
    "Файла `.cf` в выпуске нет: его собирает Конфигуратор на машине с платформой 1С,",
    "и загрузку в базу делает человек.",
    "",
  ].join("\n");
}

function build(options: Options): boolean {
  const version = options.tag.slice(1);
  const entry = changelogEntry(path.join(options.repo, "CHANGELOG.md"), version);
  if (git(options.repo, ["rev-parse", "-q", "--verify", `refs/tags/${options.tag}`]).status !== 0) {
    return fail(`Тега ${options.tag} нет в репозитории ${options.repo} — сначала пометьте им коммит выпуска.`);
  }
  mkdirSync(options.out, { recursive: true });
  const zipName = `src-${options.tag}.zip`;
  const zip = path.join(options.out, zipName);
  const archive = git(options.repo, ["archive", "--format=zip", `--output=${zip}`, options.tag, "src"]);
  if (archive.status !== 0) return fail(`git archive не выполнился: ${firstLine(archive.stderr || archive.stdout)}`);
  const sha = createHash("sha256").update(readFileSync(zip)).digest("hex");
  writeFileSync(`${zip}.sha256`, `${sha}  ${zipName}\n`);
  const notesName = `notes-${options.tag}.md`;
  writeFileSync(path.join(options.out, notesName), releaseNotes(entry, options.repo, options.tag, zipName));
  console.log(`Выпуск ${options.tag} собран в ${options.out}:`);
  console.log(`  ${zipName} — папка src тега, ${String(Math.round(statSync(zip).size / 1024))} КБ (git archive);`);
  console.log(`  ${zipName}.sha256 — ${sha};`);
  console.log(`  ${notesName} — текст выпуска для gh release create.`);
  console.log(
    `Сверка на машине с sha256sum: (cd ${options.out} && sha256sum -c ${zipName}.sha256); на macOS — shasum -a 256 -c.`,
  );
  return true;
}

process.exitCode = build(parseArgs(process.argv.slice(2))) ? 0 : 1;
