// Тест: OneScript runs test.os against the common module and compares it with cases.json.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { COMMON_MODULE, EXAMPLE_DIR, INSTALL_HINT, requireFile, type Tools } from "./core.ts";

export function checkTest(sourceDir: string, tools: Tools): boolean {
  if (!existsSync(path.join(EXAMPLE_DIR, "test.os"))) {
    console.log("Тест: в этой версии тестов ещё нет.");
    return true;
  }
  const oscript = requireFile(tools.oscript, INSTALL_HINT);
  const modulePath = path.join(sourceDir, COMMON_MODULE);
  if (!existsSync(modulePath)) {
    console.error(`Общий модуль не найден: ${modulePath}`);
    return false;
  }
  const result = spawnSync(oscript, [path.join(EXAMPLE_DIR, "test.os"), modulePath], {
    stdio: "inherit",
  });
  if ((result.status ?? 1) !== 0) {
    console.error("Тест: oscript завершился с кодом 1, смотри вывод выше.");
    return false;
  }
  console.log("Тест: все случаи cases.json совпали с решением функций.");
  return true;
}
