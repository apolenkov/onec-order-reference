#!/usr/bin/env node
// Одна команда проверяет пример order-phone: кодировка, секреты, длина телефона, версия,
// формат BSL, линтер BSL и тест OneScript. Этот файл — только точка входа:
// код живёт в check/<тема>.ts (args, core, install, format, lint, test, gates, source) и check/self-test/.
// Используется только стандартная библиотека Node.js. Вывод для человека нарочно на русском.
// Использование: node check.ts [--dir <выгрузка>] [--fix] [--self-test] [--install]
//                     [--fast] [--staged] [--message <файл>] [--gate <имя>]
// Полный прогон отчитывается по всем воротам: упавшие не останавливают следующие.
// --fast запускает только быстрые ворота (кодировка + секреты) для хука pre-commit, gitleaks обязателен;
// --staged ограничивает их содержимым индекса; --message проверяет файл сообщения коммита
// (хук commit-msg). Полный набор: кодировка, секреты, длина телефона, версия, XML, политика, формат, линтер и тест.
// --gate <имя> для CI запускает одни названные ворота полного прогона: format, lint, test,
// secrets, version или source (кодировка + длина телефона + XML + политика); каждому имени нужны только свои
// инструменты; --install --gate <имя> скачивает только нужное этим воротам. --gate отвергает
// --fast, --staged, --fix, --self-test и --message; --gate secrets без gitleaks —
// это отказ с кодом 1, а не пропуск.
// --self-test доказывает, что каждые ворота падают на своей поломке и больше ничего не нужно.
// Переменные окружения: JAVA, OSCRIPT, BSLLS_JAR, BSLLS_FORMAT_JAR, GITLEAKS, GATES_FILES.
import path from "node:path";
import process from "node:process";

import { type Options, parseArgs } from "./check/args.ts";
import {
  EXAMPLE_DIR,
  type GateName,
  GATES,
  listBsl,
  resolveTools,
  type Tools,
} from "./check/core.ts";
import { checkFormat } from "./check/format.ts";
import {
  checkEncoding,
  checkMessage,
  checkPhoneLength,
  checkSecrets,
  checkVersion,
  diskSources,
  gitleaksAvailable,
  type Secrets,
  stagedSources,
  verdict,
} from "./check/gates.ts";
import { checkSourceXml } from "./check/identity.ts";
import { install } from "./check/install.ts";
import { checkLint } from "./check/lint.ts";
import { runSelfTest } from "./check/self-test/self-test.ts";
import { checkPolicy } from "./check/source.ts";
import { checkTest } from "./check/test.ts";

/** Что сканируют ворота секретов: весь репозиторий, а также выгрузку, когда --dir указывает
 * за его пределы. Другой диск Windows даёт абсолютный «относительный» путь. */
function secretsRoots(sourceDir: string): string[] {
  const relative = path.relative(EXAMPLE_DIR, sourceDir);
  const outside = relative.startsWith("..") || path.isAbsolute(relative);
  return outside ? [EXAMPLE_DIR, sourceDir] : [EXAMPLE_DIR];
}

/** Итог быстрых ворот: их запускает хук коммита, поэтому gitleaks здесь обязателен. */
function fastVerdict(encodingOk: boolean, secrets: Secrets): boolean {
  if (secrets === "skipped")
    console.error("Секреты: для коммита обязателен gitleaks — быстрые ворота остановлены.");
  const ok = encodingOk && secrets === "clean";
  if (ok) console.log("Быстрые ворота зелёные: кодировка и секреты.");
  return ok;
}

function moduleDirs(dir: string): string[] {
  return dir === path.join(EXAMPLE_DIR, "src")
    ? [dir, path.join(EXAMPLE_DIR, "tests", "yaxunit")]
    : [dir];
}

function formatModules(dir: string, tools: Tools, fix: boolean): boolean {
  return !moduleDirs(dir)
    .map((root) => checkFormat(root, tools, fix))
    .includes(false);
}

function lintModules(dir: string, tools: Tools): boolean {
  return !moduleDirs(dir)
    .map((root) => checkLint(root, tools))
    .includes(false);
}

function runChecks({ dir, fix, fast, staged, requireSecrets }: Options, tools: Tools): boolean {
  const encodingOk = checkEncoding(
    staged ? stagedSources() : diskSources(moduleDirs(dir).flatMap(listBsl)),
  );
  const secrets = checkSecrets(staged, secretsRoots(dir));
  if (requireSecrets && secrets === "skipped") {
    console.error(
      "Секреты: для отправки обязателен gitleaks — проверки остановлены, отправка не разрешена.",
    );
    return false;
  }
  if (fast) return fastVerdict(encodingOk, secrets);
  const results = [
    encodingOk,
    secrets !== "leak",
    checkPhoneLength(dir),
    checkVersion(dir, EXAMPLE_DIR),
    checkSourceXml(dir, path.resolve(dir) !== path.join(EXAMPLE_DIR, "src")),
    checkPolicy(dir),
    formatModules(dir, tools, fix),
    lintModules(dir, tools),
    checkTest(dir, tools),
  ];
  const ok = !results.includes(false);
  if (ok) console.log(verdict(secrets));
  return ok;
}

/** Отдельные ворота секретов: без gitleaks это отказ, а не пропуск. */
function secretsGate(dir: string): boolean {
  if (gitleaksAvailable()) return checkSecrets(false, secretsRoots(dir)) === "clean";
  console.error(
    "Секреты: --gate secrets требует gitleaks, а он не найден — ворота не запускаются, " +
      "это отказ, а не «не подключены». Поставьте gitleaks " +
      "(https://github.com/gitleaks/gitleaks#installing) или задайте GITLEAKS=<путь>.",
  );
  return false;
}

function sourceGate(dir: string): boolean {
  return ![
    checkEncoding(diskSources(moduleDirs(dir).flatMap(listBsl))),
    checkPhoneLength(dir),
    checkSourceXml(dir, path.resolve(dir) !== path.join(EXAMPLE_DIR, "src")),
    checkPolicy(dir),
  ].includes(false);
}

/**
 * `--gate <имя>`: одно задание CI выполняет ровно названные ворота полного прогона теми же
 * функциями и печатает те же строки. Нет инструментов — ворота падают: CI никогда не
 * сообщает о воротах, которые не запускал. Таблица полна по GateName: новое имя ворот
 * в core.ts заставляет принять решение и здесь.
 */
const GATE_RUNS: Readonly<Record<GateName, (dir: string, tools: Tools) => boolean>> = {
  format: (dir, tools) => formatModules(dir, tools, false),
  lint: lintModules,
  test: (dir, tools) => checkTest(dir, tools),
  secrets: secretsGate,
  version: (dir) => checkVersion(dir, EXAMPLE_DIR),
  source: sourceGate,
};

function runGate(gate: GateName, dir: string, tools: Tools): boolean {
  const ok = GATE_RUNS[gate](dir, tools);
  if (ok) console.log(`Ворота «${gate}» зелёные (${GATES[gate].join(", ")}).`);
  return ok;
}

async function main(): Promise<boolean> {
  const options = parseArgs(process.argv.slice(2));
  if (options.install) return install(options.gate);
  if (options.message !== null) return checkMessage(options.message);
  const tools = resolveTools();
  if (options.selfTest) return runSelfTest(options.dir, tools);
  if (options.gate !== null) return runGate(options.gate, options.dir, tools);
  return runChecks(options, tools);
}

process.exitCode = (await main()) ? 0 : 1;
