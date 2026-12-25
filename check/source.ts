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
  if (BARE_AMPERSAND.test(attributes)) return "«&» в атрибуте без замены";
  if (selfClosed === "") open.push(opened);
  return null;
}

function textProblem(text: string, { open }: XmlState): string | null {
  if (BARE_AMPERSAND.test(text)) return "«&» без замены на &amp;";
  return open.length === 0 && text.trim() !== "" ? "текст вне корневого элемента" : null;
}

/** Ошибка одного куска разметки; комментарии, CDATA и инструкции проверять не нужно. */
function tokenProblem(match: RegExpExecArray, state: XmlState): string | null {
  const [token, closed, opened] = match;
  if (closed !== undefined) return closeProblem(closed, state);
  if (opened !== undefined) return openProblem(match, state);
  if (token === "<") return "разметка не разбирается";
  return token.startsWith("<") ? null : textProblem(token, state);
}

function rootProblem({ open, roots }: XmlState): string | null {
  if (open.length > 0) return `не закрыт тег <${open.at(-1) ?? ""}>`;
  return roots.length === 1 ? null : "должен быть ровно один корневой элемент";
}

/** Первая ошибка корректности XML-текста (подмножество, которое использует выгрузка, без DTD); null, если её нет. */
export function xmlProblem(source: string): string | null {
  const text = source.replace(/^\uFEFF/u, "");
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
