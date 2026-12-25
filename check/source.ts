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

/** Первая ошибка корректности XML-текста (подмножество, которое использует выгрузка, без DTD); null, если её нет. */
export function xmlProblem(source: string): string | null {
  const text = source.replace(/^\uFEFF/u, "");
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
      if (BARE_AMPERSAND.test(attributes ?? "")) return `${line()}: «&» в атрибуте без замены`;
      if (selfClosed === "") open.push(opened);
    } else if (!token.startsWith("<")) {
      if (BARE_AMPERSAND.test(token)) return `${line()}: «&» без замены на &amp;`;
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
