// Тест: OneScript runs test.os against the common module and compares it with cases.json.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { COMMON_MODULE, EXAMPLE_DIR, INSTALL_HINT, requireFile, type Tools } from "./core.ts";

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
  const result = spawnSync(oscript, [script, modulePath], {
    stdio: "inherit",
  });
  if ((result.status ?? 1) !== 0) {
    console.error("Тест: oscript завершился с кодом 1, смотри вывод выше.");
    return false;
  }
  console.log("Тест: все случаи cases.json совпали с решением функций.");
  return true;
}
