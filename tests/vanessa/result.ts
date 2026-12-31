import { firstLine } from "../../check/core.ts";
import { xmlProblem, xmlTokens } from "../../check/source.ts";

const WITHOUT_PHONE = "Заказ без телефона";
const EXPECTED = [WITHOUT_PHONE, "Заказ с телефоном", "Черновик без телефона"];
const EXAMPLES = new Map<string, string>(
  EXPECTED.map((name, index) => [`Телефон заказа №${String(index + 1)}`, name] as const),
);
const MISSING = "Предупреждения «Нет телефона» нет";
const INVALID = { code: 1, lines: ["Неполный или некорректный отчёт Vanessa"] };

interface Scenario {
  name: string;
  problem: string | null;
}

export function breakRule(source: string): string {
  const rule = "Возврат Проведение И ПустаяСтрока(Телефон);";
  if (source.split(rule).length !== 2) {
    throw new Error("Не удалось однозначно найти правило телефона");
  }
  return source.replace(rule, "Возврат Ложь;");
}

function attributes(tag: string): Map<string, string> {
  const values = new Map<string, string>();
  // Consume the whole attribute value before reading the next attribute.
  for (const match of tag.matchAll(
    /[ \t\r\n]+([\p{L}_:][\p{L}\p{N}_.:-]*)[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)')/gu,
  )) {
    values.set(match[1] ?? "", match[2] ?? match[3] ?? "");
  }
  return values;
}

function scenario(tokens: string[]): Scenario {
  const tag = tokens.shift() ?? "";
  if (!tag.startsWith("<testcase ")) throw new Error("Ожидался testcase");
  const title = attributes(tag).get("name") ?? "";
  const name = EXAMPLES.get(title) ?? title;
  if (tag.endsWith("/>")) return { name, problem: null };
  if (tokens.shift() !== "<error>") throw new Error("Неизвестный результат");
  const line = firstLine(tokens.shift() ?? "");
  const problem = line === MISSING + "&gt;." ? MISSING : line;
  if (tokens.shift() !== "</error>" || tokens.shift() !== "</testcase>") {
    throw new Error("Не удалось прочитать ошибку");
  }
  return { name, problem };
}

function readProperties(tokens: string[]): void {
  if (tokens[0] !== "<properties>") return;
  tokens.shift();
  for (let tag = tokens.shift(); tag !== "</properties>"; tag = tokens.shift()) {
    if (!tag?.startsWith("<property ") || !tag.endsWith("/>")) throw new Error("Неверные свойства");
  }
}

function parseReport(text: string): { suite: Map<string, string>; cases: Scenario[] } {
  const tokens = Array.from(xmlTokens(text), (match) => match[0].trim()).filter(Boolean);
  if (tokens[0]?.startsWith("<?xml ")) tokens.shift();
  if (tokens.shift() !== "<testsuites>") throw new Error("Нет списка наборов");
  const header = tokens.shift() ?? "";
  if (!header.startsWith("<testsuite ")) throw new Error("Нет набора");
  readProperties(tokens);
  const cases = EXPECTED.map(() => scenario(tokens));
  if (tokens.join("") !== "</testsuite></testsuites>") throw new Error("Лишние данные");
  return { suite: attributes(header), cases };
}

function matches(suite: Map<string, string>, cases: Scenario[]): boolean {
  const names = new Set(cases.map(({ name }) => name));
  const failures = cases.filter(({ problem }) => problem !== null);
  return (
    EXPECTED.every((name) => names.has(name)) &&
    suite.get("tests") === String(EXPECTED.length) &&
    suite.get("failures") === String(failures.length) &&
    suite.get("errors") === "0" &&
    suite.get("skipped") === "0"
  );
}

function exitCode(cases: Scenario[]): number {
  const problems = cases.filter(({ problem }) => problem !== null);
  if (problems.length === 0) return 0;
  const [only] = problems;
  if (problems.length !== 1 || only?.name !== WITHOUT_PHONE) return 1;
  return only.problem === MISSING ? 2 : 1;
}

export function verdict(text: string): { code: number; lines: string[] } {
  if (xmlProblem(text) !== null) return INVALID;
  try {
    const { suite, cases } = parseReport(text);
    if (!matches(suite, cases)) return INVALID;
    const lines = cases.map(({ name, problem }) => `${name} — ${problem ?? "OK"}`);
    return { code: exitCode(cases), lines };
  } catch {
    return INVALID;
  }
}
