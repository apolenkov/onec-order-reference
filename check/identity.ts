// Сверка uuid объектов выгрузки с уже полученной основной веткой; сеть не нужна.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { envWithoutGit, EXAMPLE_DIR, printAll, run } from "./core.ts";
import { checkXml, xmlProblem, xmlTokens } from "./source.ts";

const MAIN = "refs/remotes/origin/main";
const CONFIG = "src/Configuration.xml";
const ATTRIBUTES = /([\p{L}_:][\p{L}\p{N}_.:-]*)\s*=\s*(?:"([^<"]*)"|'([^<']*)')/gu;

interface Element {
  readonly tag: string;
  readonly uuid: string | undefined;
  readonly parent: Element | undefined;
  name: string | undefined;
}

function uuidAttribute(attributes: string): string | undefined {
  const match = [...attributes.matchAll(ATTRIBUTES)].find((entry) => entry[1] === "uuid");
  return match?.[2] ?? match?.[3];
}

const PROPERTIES_INDEX = -2;
const OWNER_INDEX = -3;

function captureName(token: string, stack: readonly Element[]): void {
  if (
    token.startsWith("<") ||
    stack.at(-1)?.tag !== "Name" ||
    stack.at(PROPERTIES_INDEX)?.tag !== "Properties"
  )
    return;
  const owner = stack.at(OWNER_INDEX);
  if (owner !== undefined && token.trim() !== "") owner.name = token.trim();
}

function openElement(match: RegExpMatchArray, stack: Element[], elements: Element[]): void {
  const [, , tag = "", attributes = "", selfClosed] = match;
  const element: Element = {
    tag,
    uuid: uuidAttribute(attributes),
    parent: stack.at(-1),
    name: undefined,
  };
  elements.push(element);
  if (selfClosed === "") stack.push(element);
}

function namedElements(source: string): Element[] {
  const stack: Element[] = [];
  const elements: Element[] = [];
  for (const match of xmlTokens(source)) {
    const [token = "", close, tag] = match;
    if (close !== undefined) stack.pop();
    else if (tag !== undefined) openElement(match, stack, elements);
    else captureName(token, stack);
  }
  return elements.filter((element) => element.name !== undefined);
}

function scopeName(element: Element | undefined): string {
  if (element === undefined) return "";
  const prefix = scopeName(element.parent);
  return element.name === undefined ? prefix : `${prefix}/${element.tag}:${element.name}`;
}

/** Область — файл и цепочка именованных объектов, не их положение среди соседей. */
function identityProblems(file: string, original: string, current: string): string[] {
  const names = namedElements(current);
  return namedElements(original).flatMap((element) => {
    if (element.uuid === undefined) return [];
    const name = scopeName(element);
    const matches = names.filter((candidate) => scopeName(candidate) === name);
    if (matches.length === 0) return []; // Добавление, удаление или переименование — предмет ревью.
    return matches.length === 1 && matches[0]?.uuid === element.uuid
      ? []
      : [`${file} — uuid изменён или неоднозначен: ${name}`];
  });
}

function git(args: readonly string[]) {
  return run("git", ["-C", EXAMPLE_DIR, ...args], { env: envWithoutGit() });
}

function blob(revision: string, file: string): string | undefined {
  const result = git(["show", `${revision}:${file}`]);
  return result.status === 0 ? result.stdout : undefined;
}

function version(source: string): string | undefined {
  return /<Version>([^<]+)<\/Version>/u.exec(source)?.[1];
}

function versionMatches(revision: string, sourceDir: string): boolean {
  const original = blob(revision, CONFIG);
  const candidate = path.join(sourceDir, "Configuration.xml");
  return (
    original !== undefined &&
    existsSync(candidate) &&
    version(original) !== undefined &&
    version(original) === version(readFileSync(candidate, "utf8"))
  );
}

function fileProblems(revision: string, sourceDir: string, name: string): string[] {
  const file = path.join(sourceDir, path.relative("src", name));
  if (!existsSync(file)) return [];
  const original = blob(revision, name);
  if (original === undefined || xmlProblem(original) !== null) {
    return [`${name} — не удалось прочитать исходный XML из ${MAIN}`];
  }
  return identityProblems(file, original, readFileSync(file, "utf8"));
}

function sourceFiles(revision: string): string[] | undefined {
  const files = git(["ls-tree", "-r", "--name-only", "-z", revision, "--", "src"]);
  if (files.status !== 0) {
    console.error("Идентификаторы: не удалось прочитать дерево origin/main.");
    return undefined;
  }
  const names = files.stdout.split("\0").filter((name) => name.endsWith(".xml"));
  if (!names.includes(CONFIG)) {
    console.error("Идентификаторы: в origin/main нет исходной выгрузки.");
    return undefined;
  }
  return names;
}

function checkIdentities(sourceDir: string, requireSameVersion: boolean): boolean {
  const base = git(["rev-parse", "--verify", `${MAIN}^{commit}`]);
  if (base.status !== 0) {
    console.error(
      "Идентификаторы: исходная основа origin/main недоступна. Получите её: git fetch origin main.",
    );
    return false;
  }
  const revision = base.stdout.trim();
  if (requireSameVersion && !versionMatches(revision, sourceDir)) {
    console.error("Идентификаторы: для --dir нужна исходная выгрузка той же версии в origin/main.");
    return false;
  }
  const names = sourceFiles(revision);
  if (names === undefined) return false;
  const problems = names.flatMap((name) => fileProblems(revision, sourceDir, name));
  printAll(problems);
  if (problems.length > 0) return false;
  console.log("Идентификаторы: uuid совпадающих по имени объектов сверены с origin/main.");
  return true;
}

/** Сначала корректность XML, затем сверка идентификаторов — порченый XML не разбираем дважды. */
export function checkSourceXml(sourceDir: string, requireSameVersion = false): boolean {
  return checkXml(sourceDir) && checkIdentities(sourceDir, requireSameVersion);
}
