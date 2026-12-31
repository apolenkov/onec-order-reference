// Аргументы командной строки check.ts: разбор ключей и отказ от всего лишнего.
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  EXAMPLE_DIR,
  fail,
  GATE_LIST,
  gateByName,
  type GateName,
  requireFile,
  valueAfter,
} from "./core.ts";

export interface Options {
  readonly dir: string;
  readonly fix: boolean;
  readonly selfTest: boolean;
  readonly install: boolean;
  readonly fast: boolean;
  readonly staged: boolean;
  readonly message: string | null;
  readonly gate: GateName | null;
  readonly requireSecrets: boolean;
}

const FLAGS = {
  dir: "--dir",
  fix: "--fix",
  selfTest: "--self-test",
  install: "--install",
  fast: "--fast",
  staged: "--staged",
  message: "--message",
  gate: "--gate",
  requireSecrets: "--require-secrets",
} as const;
const KNOWN: readonly string[] = Object.values(FLAGS);
const WITH_VALUE: readonly string[] = [FLAGS.dir, FLAGS.message, FLAGS.gate];
/** Ключи других прогонов: с --gate они не сочетаются. */
const GATE_CONFLICTS: readonly string[] = [
  FLAGS.fast,
  FLAGS.staged,
  FLAGS.fix,
  FLAGS.selfTest,
  FLAGS.message,
  FLAGS.requireSecrets,
];

/** Папка выгрузки: значение --dir или src/ этого репозитория. */
function sourceDir(argv: readonly string[]): string {
  const index = argv.indexOf(FLAGS.dir);
  if (index < 0) return path.join(EXAMPLE_DIR, "src");
  if (argv.lastIndexOf(FLAGS.dir) !== index)
    fail("Ключ --dir передают один раз: укажите одну папку выгрузки на прогон.");
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    return fail("После --dir нужна папка выгрузки, например: --dir start");
  }
  const resolved = path.resolve(value);
  if (!existsSync(resolved)) fail(`Папка выгрузки не найдена: ${resolved}`);
  return resolved;
}

function messageFile(argv: readonly string[]): string | null {
  const index = argv.indexOf(FLAGS.message);
  if (index < 0) return null;
  return requireFile(valueAfter(argv, index), "hook передаёт файл сообщения.");
}

/** Всё, что не известный флаг и не значение --dir, --message или --gate, отвергается, а не игнорируется. */
function refuseExtra(argv: readonly string[]): void {
  const extra = argv.find((arg, index) => {
    const isValue = WITH_VALUE.includes(argv[index - 1] ?? "") && !arg.startsWith("--");
    return !isValue && !KNOWN.includes(arg);
  });
  if (extra !== undefined) {
    fail(`Неизвестный или лишний аргумент «${extra}». Известные ключи: ${KNOWN.join(", ")}.`);
  }
}

/** Одно имя после --gate; отсутствующее или неизвестное имя — отказ, а не значение по умолчанию. */
function gateName(argv: readonly string[]): GateName | null {
  const index = argv.indexOf(FLAGS.gate);
  if (index < 0) return null;
  if (argv.lastIndexOf(FLAGS.gate) !== index)
    fail(`Ключ --gate передают один раз — имя ворот тоже одно: ${GATE_LIST}.`);
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--"))
    return fail(`После --gate нужно имя ворот: ${GATE_LIST}. Пример: node check.ts --gate format`);
  return (
    gateByName(value) ??
    fail(`Неизвестное имя ворот «${value}». После --gate пишут одно из: ${GATE_LIST}.`)
  );
}

/** `npm run check --self-test` (без «--») оставляет флаг себе: до проверок доходит только npm_config_*. */
function refuseSwallowedByNpm(): void {
  const flag = KNOWN.find(
    (name) => process.env[`npm_config_${name.slice(2).replaceAll("-", "_")}`] !== undefined,
  );
  if (flag !== undefined) {
    fail(`Ключ ${flag} забрал npm, до проверок он не дошёл. Пишите так: npm run check -- ${flag}`);
  }
}

function refuseGateConflict(argv: readonly string[]): void {
  const conflict = GATE_CONFLICTS.find((flag) => argv.includes(flag));
  if (conflict !== undefined)
    fail(
      `--gate не сочетается с ${conflict}: --gate — это отдельные ворота для CI ` +
        `(${GATE_LIST}), остальные ключи ведут другие прогоны. Уберите ${conflict}.`,
    );
}

const MODE_CONFLICTS: readonly (readonly [string, readonly string[]])[] = [
  [
    FLAGS.message,
    [
      FLAGS.install,
      FLAGS.selfTest,
      FLAGS.fast,
      FLAGS.staged,
      FLAGS.fix,
      FLAGS.dir,
      FLAGS.requireSecrets,
    ],
  ],
  [
    FLAGS.install,
    [FLAGS.selfTest, FLAGS.fast, FLAGS.staged, FLAGS.fix, FLAGS.dir, FLAGS.requireSecrets],
  ],
  [FLAGS.selfTest, [FLAGS.fast, FLAGS.staged, FLAGS.fix, FLAGS.requireSecrets]],
  [FLAGS.fast, [FLAGS.fix, FLAGS.requireSecrets]],
  [FLAGS.staged, [FLAGS.dir, FLAGS.fix, FLAGS.requireSecrets]],
  [FLAGS.requireSecrets, [FLAGS.fix]],
];

function refuseModeConflict(
  argv: readonly string[],
  [mode, incompatible]: readonly [string, readonly string[]],
): void {
  if (!argv.includes(mode)) return;
  const other = incompatible.find((flag) => argv.includes(flag));
  if (other !== undefined)
    fail(`${mode} не сочетается с ${other}: один режим иначе оставит другой невыполненным.`);
}

function refuseModeConflicts(argv: readonly string[]): void {
  MODE_CONFLICTS.forEach((mode) => {
    refuseModeConflict(argv, mode);
  });
  if (argv.includes(FLAGS.staged) && !argv.includes(FLAGS.fast))
    fail("--staged требует --fast: остальные ворота читают дерево, а не индекс.");
}

export function parseArgs(argv: readonly string[]): Options {
  refuseExtra(argv);
  refuseSwallowedByNpm();
  const gate = gateName(argv);
  const message = messageFile(argv);
  if (gate !== null) refuseGateConflict(argv);
  refuseModeConflicts(argv);
  return {
    dir: sourceDir(argv),
    fix: argv.includes(FLAGS.fix),
    selfTest: argv.includes(FLAGS.selfTest),
    install: argv.includes(FLAGS.install),
    fast: argv.includes(FLAGS.fast),
    staged: argv.includes(FLAGS.staged),
    message,
    gate,
    requireSecrets: argv.includes(FLAGS.requireSecrets),
  };
}
