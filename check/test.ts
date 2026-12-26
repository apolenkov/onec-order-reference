// Тест: OneScript запускает test.os на общем модуле и сверяет его с cases.json.
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import { COMMON_MODULE, EXAMPLE_DIR, INSTALL_HINT, requireFile, run, type Tools } from "./core.ts";

// Неизменяемый минимум: шесть наборов телефона и двенадцать адреса.
const MIN_CASES = 18;
const RECEIPT_PREFIX = "Проверено наборов входных данных функций:";
const RECEIPT = /^Проверено наборов входных данных функций: (\d+); пропусков: 0\.$/u;

function passedLine(line: string): boolean {
  return line.startsWith("ok    ") && line.trimEnd() !== "ok";
}

/** Код 0 недостаточен: нужна одна итоговая квитанция после всех успешных наборов. */
function completeReceipt(output: string): boolean {
  const lines = output.split(/\r?\n/u);
  const receipts = lines.filter((line) => line.startsWith(RECEIPT_PREFIX));
  const [receipt] = receipts;
  if (receipts.length !== 1 || receipt === undefined) return false;
  const total = Number(RECEIPT.exec(receipt)?.[1]);
  return (
    Number.isSafeInteger(total) &&
    total >= MIN_CASES &&
    lines.filter(passedLine).length === total &&
    lines.findLastIndex(passedLine) < lines.indexOf(receipt) &&
    !lines.some((line) => /^FAIL(?:\s|$)/u.test(line))
  );
}

export function checkTest(sourceDir: string, tools: Tools, rootDir: string = EXAMPLE_DIR): boolean {
  const script = path.join(rootDir, "test.os");
  if (!existsSync(script)) {
    console.error(`Тест: нет файла ${script} — без него правило не проверяется.`);
    return false;
  }
  const oscript = requireFile(tools.oscript, INSTALL_HINT);
  const modulePath = path.join(sourceDir, COMMON_MODULE);
  if (!existsSync(modulePath)) {
    console.error(`Общий модуль не найден: ${modulePath}`);
    return false;
  }
  const result = run(oscript, [script, modulePath]);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  if (result.status !== 0) {
    console.error(`Тест: oscript завершился с кодом ${String(result.status)}, смотри вывод выше.`);
    return false;
  }
  if (!completeReceipt(result.stdout)) {
    console.error(
      `Тест: нет полной итоговой квитанции (не менее ${String(MIN_CASES)} наборов, все строки ok, пропусков 0).`,
    );
    return false;
  }
  console.log("Тест: все случаи cases.json совпали с решением функций.");
  return true;
}
