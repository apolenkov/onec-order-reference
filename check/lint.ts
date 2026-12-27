// Линтер: BSL LS `analyze` закреплённым jar версии 1.0.7; чистый прогон — это ноль замечаний.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  fail,
  firstLine,
  INSTALL_HINT,
  listBsl,
  printAll,
  requireFile,
  run,
  sourceLabel,
  tempDir,
  type Tools,
} from "./core.ts";

interface Diagnostic {
  readonly code?: string;
  readonly message?: string;
  readonly range?: { readonly start?: { readonly line?: number } };
}

interface FileReport {
  readonly path?: string;
  readonly diagnostics?: Diagnostic[];
}

interface BslReport {
  readonly fileinfos?: FileReport[];
}

function readReport(outDir: string): BslReport {
  const reportFile = requireFile(
    path.join(outDir, "bsl-json.json"),
    "линтер не вернул отчёт (bsl-json.json).",
  );
  const text = readFileSync(reportFile, "utf8").trim();
  if (text === "") fail("Линтер вернул пустой отчёт.");
  return JSON.parse(text) as BslReport;
}

/** Линтер возвращает file:// URI с процентным кодированием; людям привычнее читать обычные пути. */
function displayPath(uri: string): string {
  if (!uri.startsWith("file:")) return uri;
  try {
    return fileURLToPath(uri);
  } catch {
    return uri;
  }
}

function diagnosticLines(report: BslReport): string[] {
  return (report.fileinfos ?? []).flatMap((info) =>
    (info.diagnostics ?? []).map(
      (diagnostic) =>
        `${displayPath(info.path ?? "?")}:${String((diagnostic.range?.start?.line ?? 0) + 1)} [${diagnostic.code ?? "?"}] ${diagnostic.message ?? ""}`,
    ),
  );
}

function lintProblems(report: BslReport, expectedFiles: number): string[] {
  const infos = report.fileinfos ?? [];
  if (infos.length === 0) return ["Линтер вернул пустой отчёт: ни один файл не обработан."];
  const problems: string[] = [];
  if (infos.length !== expectedFiles) {
    problems.push(
      `Отчёт содержит ${String(infos.length)} файлов, ожидалось ${String(expectedFiles)}.`,
    );
  }
  problems.push(...diagnosticLines(report));
  return problems;
}

/** `seen` собирает коды замечаний, чтобы самопроверка могла сказать, какое правило сработало. */
export function checkLint(sourceDir: string, tools: Tools, seen?: Set<string>): boolean {
  const jar = requireFile(tools.lintJar, INSTALL_HINT);
  const outDir = tempDir("order-phone-lint-");
  const args = [
    "-jar",
    jar,
    "analyze",
    "--silent",
    "--srcDir",
    sourceDir,
    "--outputDir",
    outDir,
    "--reporter",
    "json",
  ];
  const result = run(tools.java, args);
  if (result.status !== 0) {
    console.error(`Линтер завершился с кодом ${result.status}: ${firstLine(result.stderr)}`);
    return false;
  }
  const report = readReport(outDir);
  for (const info of report.fileinfos ?? []) {
    for (const diagnostic of info.diagnostics ?? []) seen?.add(diagnostic.code ?? "?");
  }
  const problems = lintProblems(report, listBsl(sourceDir).length);
  printAll(problems);
  if (problems.length > 0) return false;
  console.log(`Линтер (${sourceLabel(sourceDir)}): замечаний нет.`);
  return true;
}
