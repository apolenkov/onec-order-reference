import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { resolveTools, run, tempDir } from "./core.ts";

interface Issue {
  readonly code: string;
  readonly message: string;
  readonly range: { readonly start: { readonly line: number } };
}
interface Report {
  readonly fileinfos: readonly { readonly diagnostics: readonly Issue[] }[];
}
function analyze(stage: string): readonly Issue[] {
  const tools = resolveTools();
  const source = path.resolve(import.meta.dirname, "../tests/platform", stage);
  const output = tempDir("diagnostics-");
  const result = run(tools.java, [
    "-jar",
    tools.lintJar,
    "analyze",
    "-s",
    source,
    "-o",
    output,
    "-r",
    "json",
    "-q",
  ]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const report = JSON.parse(readFileSync(path.join(output, "bsl-json.json"), "utf8")) as Report;
  assert.equal(report.fileinfos.length, 1);
  const issues = report.fileinfos.flatMap((info) => info.diagnostics);
  for (const issue of issues)
    console.log(stage, issue.range.start.line + 1, issue.code, issue.message);
  return issues;
}

function added(before: readonly string[], after: readonly string[]): number {
  const old = Map.groupBy(before, (key) => key);
  return [...Map.groupBy(after, (key) => key)].reduce(
    (sum, [key, items]) => sum + Math.max(0, items.length - (old.get(key)?.length ?? 0)),
    0,
  );
}

function byText(issue: Issue): string {
  return JSON.stringify([issue.code, issue.message]);
}
function byLine(issue: Issue): string {
  return JSON.stringify([issue.code, issue.range.start.line]);
}

test("Сдвиг строк и повтор замечания", () => {
  const before = analyze("before");
  const after = analyze("after");
  const lines = added(before.map(byLine), after.map(byLine));
  const messages = added(before.map(byText), after.map(byText));
  console.log({ lines, messages });
  assert.equal(lines, 4);
  assert.equal(messages, 3);
});
test("Удалённое замечание не компенсирует новый повтор другого", () => {
  assert.equal(added(["a", "b"], ["a", "a"]), 1);
});
