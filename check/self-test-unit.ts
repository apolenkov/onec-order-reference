// Проверяем выбор модулей через ту же команду, что и в CI.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { type Tools } from "./core.ts";
import { git, repositoryCopy, type Result, runCopy } from "./self-test-repo-tools.ts";

function unitRepository(): string {
  const root = repositoryCopy();
  git(root, "commit", "--quiet", "-m", "test: исходная выгрузка");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
  return root;
}

export function checkUnitModules(tools: Tools): Result[] {
  const root = unitRepository();
  const file = path.join(root, "tests", "yaxunit", "ОМ_ЗаказПокупателя.bsl");
  const original = readFileSync(file, "utf8");
  const env = { BSLLS_JAR: tools.lintJar, BSLLS_FORMAT_JAR: tools.formatJar };
  writeFileSync(file, original.replace(/^\uFEFF/u, ""));
  const encoding = runCopy(root, {
    title: "модуль YAxUnit без BOM",
    args: ["--gate", "source"],
    passes: false,
    says: "нет BOM UTF-8",
  });
  writeFileSync(file, original.replace(/^[ \t]+ЮТТесты/mu, "    ЮТТесты"));
  const format = runCopy(root, {
    title: "испорчен отступ в тесте YAxUnit",
    args: ["--gate", "format"],
    passes: false,
    says: "файл отличается от результата форматера",
    env,
  });
  writeFileSync(file, original.replace("ЮТТесты", 'Сообщить("Тест");\n\tЮТТесты'));
  const lint = runCopy(root, {
    title: "в тесте YAxUnit вызвано «Сообщить»",
    args: ["--gate", "lint"],
    passes: false,
    says: "[DeprecatedMessage]",
    env,
  });
  return [encoding, format, lint];
}
