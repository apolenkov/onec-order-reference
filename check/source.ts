// Ворота по тексту выгрузки: XML разбирается без ошибок, а модули не запрещают проведение
// (ADR 0003: правило только предупреждает).
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { listBsl, printAll } from "./core.ts";

const NAME = "[\\p{L}_:][\\p{L}\\p{N}_.:-]*";
const ATTRIBUTE = `${NAME}\\s*=\\s*(?:"[^<"]*"|'[^<']*')`;
/** Комментарий, CDATA, инструкция, закрывающий тег, открывающий тег или текст до следующей «<». */
const TOKEN = new RegExp(
  `<!--[\\s\\S]*?-->|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|<\\?[\\s\\S]*?\\?>|</(${NAME})\\s*>|` +
    `<(${NAME})((?:\\s+${ATTRIBUTE})*)\\s*(/?)>|[^<]+`,
  "uy",
);
const BARE_AMPERSAND = /&(?!(?:lt|gt|amp|quot|apos|#\d+|#x[\da-fA-F]+);)/u;
const ATTRIBUTE_NAME = new RegExp(`(${NAME})\\s*=\\s*(?:"[^<"]*"|'[^<']*')`, "gu");
const CHARACTER_REFERENCE = /&#(x[\da-fA-F]+|\d+);/gu;
const XML_DECLARATION = /^<\?xml\s+version\s*=\s*(["'])1\.0\1(?:\s+encoding\s*=\s*(["'])[a-zA-Z][a-zA-Z0-9._-]*\2)?(?:\s+standalone\s*=\s*(["'])(?:yes|no)\3)?\s*\?>$/u;

function permittedXmlCharacter(code: number): boolean {
  return code === 9 || code === 10 || code === 13 ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff);
}

function invalidCharacterReference(text: string): boolean {
  return [...text.matchAll(CHARACTER_REFERENCE)].some((match) => {
    const number = match[1] ?? "";
    const code = number.startsWith("x") ? Number.parseInt(number.slice(1), 16) : Number(number);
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


/** Первая ошибка корректности XML-текста (подмножество, которое использует выгрузка, без DTD); null, если её нет. */
export function xmlProblem(source: string): string | null {
  const text = source.replace(/^\uFEFF/u, "");
  for (const character of text) {
    if (!permittedXmlCharacter(character.codePointAt(0) ?? -1)) return "недопустимый символ XML 1.0";
  }
  const open: string[] = [];
  let roots = 0;
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex;
    const line = (): string => `строка ${String(text.slice(0, at).split("\n").length)}`;
    const match = TOKEN.exec(text);
    if (match === null) return `${line()}: разметка не разбирается`;
    const [token, closed, opened, attributes, selfClosed] = match;
    if (closed !== undefined) {
      if (open.pop() !== closed) return `${line()}: лишний или не тот закрывающий тег </${closed}>`;
    } else if (opened !== undefined) {
      if (open.length === 0) roots += 1;
      const attrs = attributes ?? "";
      const duplicate = duplicateAttribute(attrs);
      if (duplicate !== null) return `${line()}: повторный атрибут ${duplicate}`;
      if (BARE_AMPERSAND.test(attrs)) return `${line()}: «&» в атрибуте без замены`;
      if (invalidCharacterReference(attrs)) return `${line()}: недопустимая символьная ссылка в атрибуте`;
      if (selfClosed === "") open.push(opened);
    } else if (token.startsWith("<![CDATA[")) {
      if (open.length === 0) return `${line()}: CDATA вне корневого элемента`;
    } else if (/^<\?xml(?:\s|\?)/iu.test(token)) {
      if (at !== 0 || !XML_DECLARATION.test(token)) return `${line()}: неверная XML-декларация`;
    } else if (!token.startsWith("<")) {
      if (BARE_AMPERSAND.test(token)) return `${line()}: «&» без замены на &amp;`;
      if (invalidCharacterReference(token)) return `${line()}: недопустимая символьная ссылка`;
      if (token.includes("]]>")) return `${line()}: «]]>» вне CDATA`;
      if (open.length === 0 && token.trim() !== "") return `${line()}: текст вне корневого элемента`;
    }
  }
  if (open.length > 0) return `не закрыт тег <${open.at(-1) ?? ""}>`;
  return roots === 1 ? null : "должен быть ровно один корневой элемент";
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
    .map((file) => `${file} — модуль устанавливает «Отказ»: по ADR 0003 правило только предупреждает`);
  printAll(problems);
  if (problems.length > 0) return false;
  console.log("Политика: модули не устанавливают отказ.");
  return true;
}
