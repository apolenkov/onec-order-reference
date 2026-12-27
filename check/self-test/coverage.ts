// Полный запуск самопроверки с покрытием всех дочерних процессов Node.js.
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

import { EXAMPLE_DIR, fail } from "../core.ts";
import {
  collectCoverage,
  type Coverage,
  enforceMinimum,
  verifyCoverage,
  verifyOriginal,
} from "./coverage-data.ts";
import { allLines } from "./coverage-lines.ts";
import { COVERAGE_DIRECTORY, identifyCopy } from "./coverage-manifest.ts";

const MINIMUM = 89; // Нижняя граница покрытия строк, округлённая вниз.
const PERCENT = 100;

function printCoverage({ sources, excluded, files }: Coverage): number {
  const total = sources.map(({ tokens, covered, copied, name }) => {
    const lines = allLines(tokens).size;
    const percent = (covered.size * PERCENT) / lines;
    console.log(
      `${name}: ${covered.size}/${lines} (${percent.toFixed(2)} %), из копий: ${copied.size}.`,
    );
    return { covered: covered.size, lines };
  });
  console.log(
    "check/diagnostics.test.ts: тест, отдельно npm run test:tools; не входит в покрытие ворот.",
  );
  console.log(`Файлов покрытия: ${files}; подмен check.ts исключено: ${excluded}.`);
  const covered = total.reduce((sum, row) => sum + row.covered, 0);
  const lines = total.reduce((sum, row) => sum + row.lines, 0);
  const percent = (covered * PERCENT) / lines;
  console.log(`Всего: ${covered}/${lines} (${percent.toFixed(2)} %). Порог: ${MINIMUM} %.`);
  return percent;
}

function run(): void {
  const directory = mkdtempSync(path.join(os.tmpdir(), "order-phone-coverage-"));
  const main = identifyCopy(EXAMPLE_DIR);
  console.log(`Данные покрытия: ${directory}`);
  const result = spawnSync(process.execPath, ["check.ts", "--self-test"], {
    cwd: EXAMPLE_DIR,
    stdio: "inherit",
    env: { ...process.env, NODE_V8_COVERAGE: directory, [COVERAGE_DIRECTORY]: directory },
  });
  if (result.status !== 0) fail("Покрытие: самопроверка не прошла.");
  verifyOriginal(main);
  const coverage = collectCoverage(directory, main);
  verifyCoverage(coverage);
  enforceMinimum(printCoverage(coverage), MINIMUM);
}

run();
