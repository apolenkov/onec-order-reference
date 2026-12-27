// Считает строки с исполняемыми токенами, объединяя диапазоны всех процессов V8.
import { stripTypeScriptTypes } from "node:module";

import ts from "typescript";

interface Range {
  readonly startOffset: number;
  readonly endOffset: number;
  readonly count: number;
}

export interface ScriptCoverage {
  readonly url: string;
  readonly functions: readonly { readonly ranges: readonly Range[] }[];
}

interface Token {
  readonly offset: number;
  readonly line: number;
}

function tokenLines(file: ts.SourceFile, start: number, end: number): Token[] {
  const first = file.getLineAndCharacterOfPosition(start).line;
  const last = file.getLineAndCharacterOfPosition(end - 1).line;
  const starts = file.getLineStarts();
  const tokens: Token[] = [];
  for (let line = first; line <= last; line++) {
    const offset = Math.max(start, starts[line] ?? start);
    const stop = Math.min(end, starts[line + 1] ?? end);
    if (file.text.slice(offset, stop).trim() !== "") tokens.push({ offset, line: line + 1 });
  }
  return tokens;
}

export function runtimeTokens(source: string): Token[] {
  const code = stripTypeScriptTypes(source);
  if (code.length !== source.length) throw new Error("Смещения TypeScript не сохранились.");
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, code);
  const file = ts.createSourceFile("module.ts", code, ts.ScriptTarget.Latest);
  const tokens: Token[] = [];
  while (scanner.scan() !== ts.SyntaxKind.EndOfFileToken) {
    tokens.push(...tokenLines(file, scanner.getTokenStart(), scanner.getTokenEnd()));
  }
  return tokens;
}

function rangeSize(range: Range): number {
  return range.endOffset - range.startOffset;
}

function innermost(ranges: readonly Range[], offset: number): Range | undefined {
  return ranges.find((range) => range.startOffset <= offset && offset < range.endOffset);
}

export function allLines(tokens: readonly Token[]): Set<number> {
  return new Set(tokens.map(({ line }) => line));
}

export function coveredLines(tokens: readonly Token[], script: ScriptCoverage): Set<number> {
  const ranges = script.functions
    .flatMap(({ ranges }) => ranges)
    .sort((left, right) => rangeSize(left) - rangeSize(right) || left.count - right.count);
  return new Set(
    tokens
      .filter(({ offset }) => (innermost(ranges, offset)?.count ?? 0) > 0)
      .map(({ line }) => line),
  );
}
