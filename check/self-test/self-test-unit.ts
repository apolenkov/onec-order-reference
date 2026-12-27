// Проверяем выбор модулей через ту же команду, что и в CI.
import { cpSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";

import { FORM_MODULE, type Tools } from "../core.ts";
import { gitleaksAvailable } from "../gates.ts";
import { git, report, repositoryCopy, type Result, runCopy, skip } from "./self-test-repo-tools.ts";

const UNIT_MODULE = path.join("tests", "yaxunit", "ОМ_ЗаказПокупателя.bsl");

function unitRepository(): string {
  const root = realpathSync(repositoryCopy());
  git(root, "commit", "--quiet", "-m", "test: исходная выгрузка");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
  return root;
}

export function checkUnitModules(tools: Tools): Result[] {
  const root = unitRepository();
  const file = path.join(root, UNIT_MODULE);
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

export interface FullBreakage {
  readonly title: string;
  readonly says: string;
  readonly corrupt: (source: string) => void;
}

interface FullPlan {
  readonly encoding: FullBreakage;
  readonly secrets: FullBreakage;
  readonly combined: readonly FullBreakage[];
}

function fullEnv(tools: Tools): NodeJS.ProcessEnv {
  return {
    JAVA: tools.java,
    OSCRIPT: tools.oscript,
    BSLLS_JAR: tools.lintJar,
    BSLLS_FORMAT_JAR: tools.formatJar,
  };
}

function cleanMessages() {
  return [
    { title: "Кодировка", text: "файл(ов) .bsl — как выгрузил" },
    {
      title: "Секреты",
      text: gitleaksAvailable() ? "Секреты: gitleaks — утечек нет" : "Секреты: gitleaks не найден",
    },
    { title: "Длина телефона", text: " — подходит." },
    { title: "Версия", text: " — тег не проверялся." },
    { title: "XML", text: "файл(ов) разбираются." },
    { title: "Идентификаторы", text: "Идентификаторы: uuid совпадающих по имени объектов сверены" },
    { title: "Политика", text: "Политика: модули не устанавливают отказ" },
    { title: "Формат src", text: "Формат (src): все .bsl совпадают" },
    { title: "Формат YAxUnit", text: "Формат (tests/yaxunit): все .bsl совпадают" },
    { title: "Линтер src", text: "Линтер (src): замечаний нет." },
    { title: "Линтер YAxUnit", text: "Линтер (tests/yaxunit): замечаний нет." },
    { title: "Тест", text: "Тест: все случаи cases.json совпали" },
  ];
}

function breakUnit(root: string, withoutBom: boolean): void {
  const file = path.join(root, UNIT_MODULE);
  const original = readFileSync(file, "utf8");
  const formatted = original.replace(/^[ \t]+ЮТТесты/mu, '    Сообщить("Тест");\n    ЮТТесты');
  writeFileSync(file, withoutBom ? formatted.replace(/^\uFEFF/u, "") : formatted);
}

function badModuleMessages(file: string, label: string) {
  return [
    { title: `Формат ${label}`, text: file, alongside: "файл отличается от результата форматера" },
    { title: `Линтер ${label}`, text: file, alongside: "[DeprecatedMessage]" },
  ];
}

/** Изолируем ветку результата, оставляя тот же полный набор ворот без --gate.
 * Для отдельной выгрузки достаточно по одному запуску Java на формат и линтер. */
function isolatedFullBreakage(testCase: FullBreakage, tools: Tools): Result {
  const root = unitRepository();
  const fixture = path.join(root, "fixture");
  cpSync(path.join(root, "src"), fixture, { recursive: true });
  testCase.corrupt(fixture);
  const clean = cleanMessages().filter(
    ({ title }) =>
      title !== testCase.title && !title.startsWith("Формат") && !title.startsWith("Линтер"),
  );
  return runCopy(root, {
    title: `полная команда: ${testCase.title}`,
    args: ["--dir", fixture],
    passes: false,
    says: [
      { title: testCase.title, text: testCase.says },
      ...clean,
      { title: "Формат fixture", text: "Формат (fixture): все .bsl совпадают" },
      { title: "Линтер fixture", text: "Линтер (fixture): замечаний нет." },
    ],
    env: fullEnv(tools),
  });
}

/** Именно главная команда без --gate: сообщение каждого отсутствующего вызова — потеря ворот. */
function fullBreakages(title: string, cases: readonly FullBreakage[], tools: Tools): Result {
  const root = unitRepository();
  for (const testCase of cases) testCase.corrupt(path.join(root, "src"));
  breakUnit(root, false);
  const failures = cases.map(({ title: gate, says: text }) => ({ title: gate, text }));
  const files = [
    ...badModuleMessages(path.join("src", FORM_MODULE), "src"),
    ...badModuleMessages(UNIT_MODULE, "YAxUnit"),
  ];
  return runCopy(root, {
    title,
    args: [],
    passes: false,
    says: [...failures, ...files],
    env: fullEnv(tools),
  });
}

function fullUnitBreakage(tools: Tools): Result {
  const root = unitRepository();
  breakUnit(root, true);
  return runCopy(root, {
    title: "полная команда: испорченный модуль YAxUnit",
    args: [],
    passes: false,
    says: [
      { title: "Кодировка", text: UNIT_MODULE, alongside: "нет BOM UTF-8" },
      ...badModuleMessages(UNIT_MODULE, "YAxUnit"),
    ],
    env: fullEnv(tools),
  });
}

function fullFixUnit(tools: Tools): Result[] {
  const root = unitRepository();
  const file = path.join(root, UNIT_MODULE);
  const original = readFileSync(file);
  writeFileSync(file, original.toString("utf8").replace(/^[ \t]+ЮТТесты/mu, "    ЮТТесты"));
  const result = runCopy(root, {
    title: "обратная проверка: полная команда --fix исправляет отступ YAxUnit",
    args: ["--fix"],
    passes: true,
    says: "Формат (tests/yaxunit): результат форматера перенесён в оригиналы.",
    env: fullEnv(tools),
  });
  return [
    result,
    report(
      "обратная проверка: после --fix модуль YAxUnit восстановлен байт в байт",
      readFileSync(file).equals(original),
    ),
  ];
}

function fullClean(tools: Tools): Result {
  const root = unitRepository();
  return runCopy(root, {
    title: "обратная проверка: полная команда на исправной выгрузке",
    args: [],
    passes: true,
    says: [...cleanMessages(), { title: "Итог", text: "Все ворота зелёные" }],
    env: fullEnv(tools),
  });
}

export function checkFullCommand(plan: FullPlan, tools: Tools): Result[] {
  return [
    isolatedFullBreakage(plan.encoding, tools),
    gitleaksAvailable()
      ? isolatedFullBreakage(plan.secrets, tools)
      : skip("полная команда: Секреты"),
    fullBreakages("полная команда: все отдельные ворота", plan.combined, tools),
    fullUnitBreakage(tools),
    ...fullFixUnit(tools),
    fullClean(tools),
  ];
}
