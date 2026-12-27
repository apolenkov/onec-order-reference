// Формат: BSL LS `format` на временной копии; --fix переносит её результат в оригиналы.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  copyTree,
  fail,
  firstLine,
  FORMAT_VERSION,
  INSTALL_HINT,
  listBsl,
  normalizeBsl,
  printAll,
  requireFile,
  requireJava,
  run,
  sourceLabel,
  type Tools,
} from "./core.ts";

function formatCopy(sourceDir: string, tools: Tools): string {
  const jar = requireFile(tools.formatJar, INSTALL_HINT);
  const copy = copyTree(sourceDir, "order-phone-format-");
  const result = run(tools.java, ["-jar", jar, "format", "--srcDir", copy]);
  if (result.status !== 0) {
    fail(
      `Форматер BSL LS ${FORMAT_VERSION} завершился с кодом ${result.status}: ` +
        firstLine(result.stderr || result.stdout),
    );
  }
  return copy;
}

function firstDifferenceLine(a: readonly string[], b: readonly string[]): number {
  const shared = Math.min(a.length, b.length);
  for (let index = 0; index < shared; index += 1) {
    if (a[index] !== b[index]) return index + 1;
  }
  return shared + 1;
}

function compareFile(original: string, formattedFile: string): string | null {
  const before = normalizeBsl(readFileSync(original, "utf8"));
  const after = normalizeBsl(readFileSync(formattedFile, "utf8"));
  if (before === after) return null;
  return `${original}:${String(firstDifferenceLine(before.split("\n"), after.split("\n")))} — файл отличается от результата форматера, помогает --fix`;
}

function formattedFileOf(sourceDir: string, copy: string, file: string): string {
  return path.join(copy, path.relative(sourceDir, file));
}

function fileFormatProblem(sourceDir: string, copy: string, file: string): string | null {
  const formattedFile = formattedFileOf(sourceDir, copy, file);
  if (!existsSync(formattedFile)) return `${file} — форматер не вернул этот файл`;
  return compareFile(file, formattedFile);
}

function formatProblems(sourceDir: string, copy: string): string[] {
  return listBsl(sourceDir)
    .map((file) => fileFormatProblem(sourceDir, copy, file))
    .filter((problem): problem is string => problem !== null);
}

/** Отформатированный текст с BOM, концами строк и финальным переводом строки исходного файла. */
function renderLike(original: string, formatted: string): string {
  const bom = original.startsWith("\uFEFF") ? "\uFEFF" : "";
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const finalNewline = original.endsWith("\n") ? eol : "";
  return bom + normalizeBsl(formatted).replaceAll("\n", eol) + finalNewline;
}

function applyFormat(copy: string, sourceDir: string): void {
  for (const file of listBsl(sourceDir)) {
    const formattedFile = formattedFileOf(sourceDir, copy, file);
    if (existsSync(formattedFile)) {
      const text = renderLike(readFileSync(file, "utf8"), readFileSync(formattedFile, "utf8"));
      writeFileSync(file, text);
    }
  }
}

export function checkFormat(sourceDir: string, tools: Tools, fix: boolean): boolean {
  requireJava(tools.java);
  const copy = formatCopy(sourceDir, tools);
  if (fix) {
    applyFormat(copy, sourceDir);
    console.log(`Формат (${sourceLabel(sourceDir)}): результат форматера перенесён в оригиналы.`);
    return true;
  }
  const problems = formatProblems(sourceDir, copy);
  printAll(problems);
  if (problems.length > 0) {
    console.error("Формат: выполните npm run check -- --fix и закоммитьте результат.");
    return false;
  }
  console.log(`Формат (${sourceLabel(sourceDir)}): все .bsl совпадают с результатом форматера.`);
  return true;
}
