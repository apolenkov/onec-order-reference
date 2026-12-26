#!/usr/bin/env node
// Файлы выпуска: zip папки src с тега, файл sha256 к нему и текст выпуска. Скрипт
// только читает репозиторий через git и пишет в dist/; сам выпуск на GitHub делает
// `gh release create` (см. .github/workflows/release.yml).
// Использование: node check/release.ts <тег> [--repo <папка репозитория>] [--out <папка вывода>]
// npm run release:files -- v1.2.3 делает то же из корня репозитория.
// Тег уже должен существовать, и запись этой версии уже должна быть в CHANGELOG.md:
// скрипт выпускает то, что есть, сам теги не двигает и CHANGELOG.md не правит.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import { envWithoutGit, EXAMPLE_DIR, fail, firstLine, type Run, run, valueAfter } from "./core.ts";

/** Единственная форма тега, из которой собирают выпуск: v1.2.3 и ничего больше. */
const TAG_SHAPE = /^v[0-9]+\.[0-9]+\.[0-9]+$/u;

interface Options {
  readonly tag: string;
  readonly repo: string;
  readonly out: string;
}

function git(repo: string, args: readonly string[]): Run {
  return run("git", ["-C", repo, ...args], { env: envWithoutGit() });
}

const REPO_FLAG = "--repo";
const OUT_FLAG = "--out";
const FLAGS: readonly string[] = [REPO_FLAG, OUT_FLAG];

/** Единственный свободный аргумент — тег нужного вида. */
function singleTag(free: readonly string[]): string {
  const [tag, ...extra] = free;
  if (tag === undefined)
    return fail("Нужен тег вида v1.2.3, например: npm run release:files -- v1.2.3");
  if (extra.length > 0) return fail(`Лишние аргументы «${extra.join(" ")}» — тег нужен один.`);
  if (TAG_SHAPE.test(tag)) return tag;
  return fail(`Тег «${tag}» не похож на v1.2.3: нужно v<мажор>.<минор>.<патч> без других знаков.`);
}

function freeArgument(arg: string): string {
  if (!arg.startsWith("--")) return arg;
  return fail(`Неизвестный или лишний аргумент «${arg}». Известные ключи: ${FLAGS.join(", ")}.`);
}

/** Первый свободный аргумент — тег; неизвестные ключи и второй свободный аргумент отвергаются. */
function parseArgs(argv: readonly string[]): Options {
  const free: string[] = [];
  const folders = new Map<string, string>();
  let index = 0;
  while (index < argv.length) {
    const arg = argv[index] ?? "";
    if (FLAGS.includes(arg)) {
      folders.set(arg, path.resolve(valueAfter(argv, index)));
      index += 2;
    } else {
      free.push(freeArgument(arg));
      index += 1;
    }
  }
  const tag = singleTag(free);
  const repo = folders.get(REPO_FLAG) ?? EXAMPLE_DIR;
  return { tag, repo, out: folders.get(OUT_FLAG) ?? path.join(repo, "dist") };
}

/** Файл таким, каким он лежит в теге: рабочая копия может содержать уже следующую версию. */
function fileInTag(options: Options, name: string): string {
  const shown = git(options.repo, ["show", `refs/tags/${options.tag}:${name}`]);
  if (shown.status !== 0)
    return fail(`В теге ${options.tag} нет файла ${name} — выпускать нечего.`);
  return shown.stdout;
}

/** Запись «## [1.1.1] - …» до следующего заголовка «## », без самого заголовка. */
function changelogEntry(text: string, version: string): string {
  const lines = text.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start < 0) {
    return fail(
      `В CHANGELOG.md нет записи [${version}] — выпускать нечего: сначала добавьте запись версии туда.`,
    );
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  const entry = (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
  if (entry === "")
    return fail(`Запись [${version}] в CHANGELOG.md пустая — напишите, что изменилось.`);
  return entry;
}

/** Конфигурация обязана нести ту же версию, что тег, иначе архив врёт сам о себе. */
function requireSameVersion(xml: string, options: Options): void {
  const version = /<Version>([^<]*)<\/Version>/u.exec(xml)?.[1] ?? "";
  if (`v${version}` === options.tag) return;
  fail(
    `Версия в src/Configuration.xml — «${version}», а тег — ${options.tag}: они должны совпадать.`,
  );
}

/** https-адрес репозитория для ссылки в docs/; null, если remote не http(s). */
function repoWebUrl(repo: string): string | null {
  const url = git(repo, ["config", "--get", "remote.origin.url"]).stdout.trim();
  const ssh = /^git@([^:]+):(.+?)(?:\.git)?$/u.exec(url);
  if (ssh !== null) return `https://${ssh[1] ?? ""}/${ssh[2] ?? ""}`;
  const http = /^https?:\/\/(?:[^/@]*@)?([^/@]+)\/(.+?)(?:\.git)?$/u.exec(url);
  if (http !== null) return `https://${http[1] ?? ""}/${http[2] ?? ""}`;
  return null;
}

/** Где читать полный порядок выпуска: адрес файла в теге или его имя, когда адреса нет. */
function orderLink({ repo, tag }: Options): string {
  const web = repoWebUrl(repo);
  return web === null
    ? "docs/release.md в репозитории этого выпуска"
    : `<${web}/blob/${tag}/docs/release.md>`;
}

/** Текст выпуска: запись CHANGELOG, затем тот же путь установки, что в docs/release.md. */
function releaseNotes(entry: string, link: string, zipName: string): string {
  return [
    entry,
    "",
    "## Как поставить",
    "",
    `Проверить, что архив скачался целиком (Windows, PowerShell): \`Get-FileHash ${zipName}\` —`,
    `значение совпадает со строкой в файле ${zipName}.sha256, регистр букв не важен.`,
    "",
    "1. Сделать копию базы (`.dt`) перед обновлением — раздел «Копия базы» файла `docs/release.md`.",
    `2. Собрать файл конфигурации (\`.cf\`) из папки \`src/\` архива ${zipName} — Конфигуратор на машине`,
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

function requireTag({ repo, tag }: Options): void {
  if (git(repo, ["rev-parse", "-q", "--verify", `refs/tags/${tag}`]).status === 0) return;
  fail(`Тега ${tag} нет в репозитории ${repo} — сначала пометьте им коммит выпуска.`);
}

/** Архив папки src из тега и файл с его контрольной суммой; возвращает сумму. */
function writeArchive({ repo, tag }: Options, zip: string): string {
  const ref = `refs/tags/${tag}`;
  const archive = git(repo, ["archive", "--format=zip", `--output=${zip}`, ref, "src"]);
  if (archive.status !== 0)
    return fail(`git archive не выполнился: ${firstLine(archive.stderr || archive.stdout)}`);
  const sha = createHash("sha256").update(readFileSync(zip)).digest("hex");
  writeFileSync(`${zip}.sha256`, `${sha}  ${path.basename(zip)}\n`);
  return sha;
}

const BYTES_IN_KILOBYTE = 1024;

function build(options: Options): boolean {
  const { tag, out } = options;
  requireTag(options);
  const entry = changelogEntry(fileInTag(options, "CHANGELOG.md"), tag.slice(1));
  requireSameVersion(fileInTag(options, "src/Configuration.xml"), options);
  mkdirSync(out, { recursive: true });
  const zipName = `src-${tag}.zip`;
  const zip = path.join(out, zipName);
  const sha = writeArchive(options, zip);
  const notesName = `notes-${tag}.md`;
  writeFileSync(path.join(out, notesName), releaseNotes(entry, orderLink(options), zipName));
  const size = Math.round(statSync(zip).size / BYTES_IN_KILOBYTE);
  console.log(`Выпуск ${tag} собран в ${out}:`);
  console.log(`  ${zipName} — папка src тега, ${String(size)} КБ (git archive);`);
  console.log(`  ${zipName}.sha256 — ${sha};`);
  console.log(`  ${notesName} — текст выпуска для gh release create.`);
  console.log(
    `Сверка на машине с sha256sum: (cd ${out} && sha256sum -c ${zipName}.sha256); на macOS — shasum -a 256 -c ${zipName}.sha256.`,
  );
  return true;
}

process.exitCode = build(parseArgs(process.argv.slice(2))) ? 0 : 1;
