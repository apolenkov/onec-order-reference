// Ворота по тексту выгрузки: XML разбирается без ошибок, а модули не запрещают проведение
// (ADR 0003: правило только предупреждает).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { listBsl, printAll } from "./core.ts";

const NAME = "[\\p{L}_:][\\p{L}\\p{N}_.:-]*";
const ATTRIBUTE = `${NAME}\\s*=\\s*(?:"[^<"]*"|'[^<']*')`;
/** Комментарий, CDATA, инструкция, закрывающий тег, открывающий тег, текст до следующей «<» или сама «<» — неразобранная. */
const TOKEN = new RegExp(
  `<!--[\\s\\S]*?-->|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|<\\?[\\s\\S]*?\\?>|</(${NAME})\\s*>|` +
    `<(${NAME})((?:\\s+${ATTRIBUTE})*)\\s*(/?)>|[^<]+|<`,
  "gu",
);
const BARE_AMPERSAND = /&(?!(?:lt|gt|amp|quot|apos|#\d+|#x[\da-fA-F]+);)/u;
const ATTRIBUTE_NAME = new RegExp(`(${NAME})\\s*=\\s*(?:"[^<"]*"|'[^<']*')`, "gu");
const CHARACTER_REFERENCE = /&#(x[\da-fA-F]+|\d+);/gu;
const PROCESSING_INSTRUCTION = new RegExp(`^<\\?(${NAME})(?:[ \\t\\r\\n][\\s\\S]*)?\\?>$`, "u");
const XML_DECLARATION =
  /^<\?xml\s+version\s*=\s*(["'])1\.0\1(?:\s+encoding\s*=\s*(["'])[a-zA-Z][a-zA-Z0-9._-]*\2)?(?:\s+standalone\s*=\s*(["'])(?:yes|no)\3)?\s*\?>$/u;

const XML_TAB = 9;
const XML_LINE_FEED = 10;
const XML_CARRIAGE_RETURN = 13;
const XML_LOW_START = 0x20;
const XML_LOW_END = 0xd7ff;
const XML_HIGH_START = 0xe000;
const XML_HIGH_END = 0xfffd;
const XML_SUPPLEMENTARY_START = 0x10000;
const XML_SUPPLEMENTARY_END = 0x10ffff;
const XML_SPACE_CODES = [XML_TAB, XML_LINE_FEED, XML_CARRIAGE_RETURN];
const XML_RANGES: readonly (readonly [number, number])[] = [
  [XML_LOW_START, XML_LOW_END],
  [XML_HIGH_START, XML_HIGH_END],
  [XML_SUPPLEMENTARY_START, XML_SUPPLEMENTARY_END],
];
const HEX_RADIX = 16;

function permittedXmlCharacter(code: number): boolean {
  return (
    XML_SPACE_CODES.includes(code) ||
    XML_RANGES.some(([start, end]) => code >= start && code <= end)
  );
}

function invalidCharacterReference(text: string): boolean {
  return [...text.matchAll(CHARACTER_REFERENCE)].some((match) => {
    const number = match[1] ?? "";
    const code = number.startsWith("x")
      ? Number.parseInt(number.slice(1), HEX_RADIX)
      : Number(number);
    return !permittedXmlCharacter(code);
  });
}

function duplicateAttribute(attributes: string): string | null {
  const names = new Set<string>();
  for (const match of attributes.matchAll(ATTRIBUTE_NAME)) {
    const name = match[1] ?? "";
    if (names.has(name)) return name;
    names.add(name);
  }
  return null;
}

/** Открытые теги от корня вглубь и все корневые элементы, которые уже встретились. */
interface XmlState {
  readonly open: string[];
  readonly roots: string[];
}

function closeProblem(closed: string, { open }: XmlState): string | null {
  return open.pop() === closed ? null : `лишний или не тот закрывающий тег </${closed}>`;
}

function openProblem(match: RegExpExecArray, { open, roots }: XmlState): string | null {
  const [, , opened = "", attributes = "", selfClosed] = match;
  if (open.length === 0) roots.push(opened);
  if (selfClosed === "") open.push(opened);
  return attributeProblem(attributes);
}

function attributeProblem(attributes: string): string | null {
  const duplicate = duplicateAttribute(attributes);
  if (duplicate !== null) return `повторный атрибут ${duplicate}`;
  if (BARE_AMPERSAND.test(attributes)) return "«&» в атрибуте без замены";
  if (invalidCharacterReference(attributes)) return "недопустимая символьная ссылка в атрибуте";
  return null;
}

function textProblem(text: string, { open }: XmlState): string | null {
  if (BARE_AMPERSAND.test(text)) return "«&» без замены на &amp;";
  if (invalidCharacterReference(text)) return "недопустимая символьная ссылка";
  if (text.includes("]]>")) return "«]]>» вне CDATA";
  return open.length === 0 && text.trim() !== "" ? "текст вне корневого элемента" : null;
}

function commentProblem(token: string): string | null {
  const body = token.slice("<!--".length, -"-->".length);
  return body.includes("--") || body.endsWith("-") ? "неверный XML-комментарий" : null;
}

function instructionProblem(token: string, index: number): string | null {
  const target = PROCESSING_INSTRUCTION.exec(token)?.[1];
  if (target === undefined) return "неверная инструкция обработки XML";
  if (target.toLowerCase() !== "xml") return null;
  return index === 0 && XML_DECLARATION.test(token) ? null : "неверная XML-декларация";
}

function markupProblem(token: string, index: number, { open }: XmlState): string | null {
  if (token === "<") return "разметка не разбирается";
  if (token.startsWith("<!--")) return commentProblem(token);
  if (token.startsWith("<?")) return instructionProblem(token, index);
  if (token.startsWith("<![CDATA[") && open.length === 0) return "CDATA вне корневого элемента";
  return null;
}

/** Ошибка одного куска разметки. */
function tokenProblem(match: RegExpExecArray, state: XmlState): string | null {
  const [token, closed, opened] = match;
  if (closed !== undefined) return closeProblem(closed, state);
  if (opened !== undefined) return openProblem(match, state);
  return token.startsWith("<")
    ? markupProblem(token, match.index, state)
    : textProblem(token, state);
}

function rootProblem({ open, roots }: XmlState): string | null {
  if (open.length > 0) return `не закрыт тег <${open.at(-1) ?? ""}>`;
  return roots.length === 1 ? null : "должен быть ровно один корневой элемент";
}

function invalidTextCharacter(text: string): boolean {
  for (const character of text) {
    if (!permittedXmlCharacter(character.codePointAt(0) ?? -1)) return true;
  }
  return false;
}

/** Первая ошибка корректности XML-текста (подмножество, которое использует выгрузка, без DTD); null, если её нет. */
export function xmlProblem(source: string): string | null {
  const text = source.replace(/^\uFEFF/u, "");
  if (invalidTextCharacter(text)) return "недопустимый символ XML 1.0";
  const state: XmlState = { open: [], roots: [] };
  for (const match of text.matchAll(TOKEN)) {
    const problem = tokenProblem(match, state);
    if (problem !== null)
      return `строка ${String(text.slice(0, match.index).split("\n").length)}: ${problem}`;
  }
  return rootProblem(state);
}

export function checkXml(sourceDir: string): boolean {
  const files = readdirSync(sourceDir, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".xml"))
    .sort()
    .map((name) => path.join(sourceDir, name));
  const problems = files.flatMap((file) => {
    const problem = xmlProblem(readFileSync(file, "utf8"));
    return problem === null ? [] : [`${file} — ${problem}`];
  });
  printAll(problems);
  if (problems.length > 0) return false;
  console.log(`XML: ${String(files.length)} файл(ов) разбираются.`);
  return true;
}

/** Присваивание «Отказ» чего угодно, кроме «Ложь»; сравнение внутри условия — не присваивание. */
const REFUSAL =
  /(?:^|[;)]|(?<![\p{L}\p{N}_])(?:Тогда|Иначе|Цикл|Попытка|Исключение|Экспорт))\s*Отказ\s*=(?!\s*Ложь\s*(?:;|$|Конец))/iu;

export function refuses(module: string): boolean {
  // Строки и комментарии убираются первыми и за один проход, чтобы «//» внутри строки остался строкой.
  const code = module.replace(/^\uFEFF/u, "").replace(/"(?:[^"]|"")*"|\/\/[^\n]*/gu, '""');
  // Строка препроцессора или метка не кончается точкой с запятой, но после неё начинается новый оператор.
  const statements = code.replace(/^[ \t]*(?:#[^\n]*|~[\p{L}\p{N}_]+[ \t]*:)/gmu, ";");
  return REFUSAL.test(statements.replaceAll('""\n', "\n"));
}

export function checkPolicy(sourceDir: string): boolean {
  const problems = listBsl(sourceDir)
    .filter((file) => refuses(readFileSync(file, "utf8")))
    .map(
      (file) => `${file} — модуль устанавливает «Отказ»: по ADR 0003 правило только предупреждает`,
    );
  printAll(problems);
  if (problems.length > 0) return false;
  console.log("Политика: модули не устанавливают отказ.");
  return true;
}
