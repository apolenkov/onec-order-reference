// Сводит покрытие оригинальных файлов, исполнявшихся в одноразовых копиях.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { fail } from "../core.ts";
import { coveredLines, runtimeTokens, type ScriptCoverage } from "./coverage-lines.ts";
import { type CopyIdentity, identifySource, sourceNames } from "./coverage-manifest.ts";

interface Source {
  readonly name: string;
  readonly tokens: ReturnType<typeof runtimeTokens>;
  readonly covered: Set<number>;
  readonly copied: Set<number>;
}

export interface Coverage {
  readonly sources: Source[];
  readonly excluded: number;
  readonly files: number;
}

interface RunData {
  readonly main: CopyIdentity;
  readonly copies: readonly CopyIdentity[];
  readonly sources: Source[];
  readonly excluded: string[];
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8")) as unknown;
}

function files(directory: string, prefix: string): string[] {
  return readdirSync(directory)
    .filter((name) => name.startsWith(prefix) && name.endsWith(".json"))
    .map((name) => path.join(directory, name));
}

function loadRun(directory: string, main: CopyIdentity): RunData {
  return {
    main,
    copies: files(directory, "copy-").map((file) => readJson(file) as CopyIdentity),
    sources: Object.keys(main.sources).map((name) => ({
      name,
      tokens: runtimeTokens(readFileSync(path.join(main.root, name), "utf8")),
      covered: new Set<number>(),
      copied: new Set<number>(),
    })),
    excluded: [],
  };
}

function sourceAt(file: string, root: CopyIdentity): string | undefined {
  const name = path.relative(root.root, file).split(path.sep).join("/");
  return Object.hasOwn(root.sources, name) ? name : undefined;
}

interface Located {
  readonly name: string;
  readonly copy: CopyIdentity;
}

function locate(data: RunData, file: string): Located | undefined {
  for (const copy of [data.main, ...data.copies]) {
    const name = sourceAt(file, copy);
    if (name !== undefined) return { name, copy };
  }
  checkUnknownCopy(data.main, file);
  return undefined;
}

function checkUnknownCopy(main: CopyIdentity, file: string): void {
  const dir = path.dirname(file);
  const root = path.basename(dir) === "check" ? path.dirname(dir) : dir;
  const name = path.relative(root, file).split(path.sep).join("/");
  if (
    ["order-phone-repo-", "order-phone-download-"].some((prefix) =>
      path.basename(root).startsWith(prefix),
    ) &&
    Object.hasOwn(main.sources, name)
  )
    fail(`Покрытие: отсутствует описание копии ${file}.`);
}

function assertExtent(script: ScriptCoverage, length: number): void {
  const extent = Math.max(
    ...script.functions.flatMap(({ ranges }) => ranges.map((range) => range.endOffset)),
  );
  // Node добавляет ссылку на исходник после кода, сохраняя все смещения до неё.
  const trailer = `\n\n//# sourceURL=${script.url}`;
  if (extent !== length + trailer.length)
    fail(`Покрытие: смещения не совпадают для ${script.url}.`);
}

function matchingSource(data: RunData, script: ScriptCoverage, { name, copy }: Located): Source {
  const actual = copy.sources[name];
  const original = data.main.sources[name];
  if (actual === undefined || actual.hash !== original?.hash)
    return fail(`Покрытие: исходник копии отличается: ${script.url}.`);
  assertExtent(script, actual.length);
  return (
    data.sources.find((entry) => entry.name === name) ?? fail(`Покрытие: нет исходника ${name}.`)
  );
}

function excludeStub(data: RunData, script: ScriptCoverage, { name, copy }: Located): boolean {
  if (name !== "check.ts" || !copy.pushStub) return false;
  const actual = copy.sources[name];
  if (actual === undefined || actual.hash === data.main.sources[name]?.hash)
    return fail("Покрытие: подмена check.ts не подтверждена.");
  assertExtent(script, actual.length);
  data.excluded.push(script.url);
  return true;
}

function collectScript(data: RunData, script: ScriptCoverage): void {
  if (!script.url.startsWith("file:")) return;
  const located = locate(data, fileURLToPath(script.url));
  if (located === undefined || excludeStub(data, script, located)) return;
  const source = matchingSource(data, script, located);
  for (const line of coveredLines(source.tokens, script)) {
    source.covered.add(line);
    if (located.copy !== data.main) source.copied.add(line);
  }
}

export function collectCoverage(directory: string, main: CopyIdentity): Coverage {
  const data = loadRun(directory, main);
  const raw = files(directory, "coverage-");
  for (const file of raw) {
    const { result } = readJson(file) as { result: ScriptCoverage[] };
    for (const script of result) collectScript(data, script);
  }
  return { sources: data.sources, excluded: data.excluded.length, files: raw.length };
}

export function verifyOriginal(main: CopyIdentity): void {
  if (sourceNames(main.root).join("\n") !== Object.keys(main.sources).join("\n"))
    fail("Покрытие: список исходников изменился во время прогона.");
  for (const [name, identity] of Object.entries(main.sources)) {
    if (identifySource(main.root, name).hash !== identity.hash)
      fail(`Покрытие: исходник изменился во время прогона: ${name}.`);
  }
}

export function verifyCoverage({ sources, files, excluded }: Coverage): void {
  if (files === 0 || excluded === 0) fail("Покрытие: нет данных о процессах или подмене check.ts.");
  for (const name of ["check/push.ts", "check/push-tree.ts"]) {
    const source = sources.find((entry) => entry.name === name);
    if (source === undefined || source.copied.size === 0)
      fail(`Покрытие: нет данных об исполняемой копии ${name}.`);
  }
}

export function enforceMinimum(percent: number, minimum: number): void {
  if (percent < minimum) fail("Покрытие ниже порога.");
}
