// Проверка V8 на настоящих дочерних процессах, включая подмену check.ts.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { test } from "node:test";

import { collectCoverage } from "./coverage-data.ts";
import { identifyCopy } from "./coverage-manifest.ts";

const ORIGINAL = "const value = false;\nif (value) {\n  console.log(1);\n}\n";
const STUB = "const other = true ;\nif (other) {\n  console.log(2);\n}\n";

function fixture(prefix: string, source: string): string {
  const root = mkdtempSync(path.join(os.tmpdir(), prefix));
  mkdirSync(path.join(root, "check"));
  writeFileSync(path.join(root, "package.json"), '{"type":"module"}');
  writeFileSync(path.join(root, "check.ts"), source);
  return root;
}

function runCopy(directory: string, root: string, stub: boolean): void {
  const manifest = identifyCopy(root, stub);
  writeFileSync(path.join(directory, `copy-${path.basename(root)}.json`), JSON.stringify(manifest));
  const result = spawnSync(process.execPath, [path.join(root, "check.ts")], {
    env: { ...process.env, NODE_V8_COVERAGE: directory },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
}

test("реальная копия учитывается, подмена с теми же смещениями — нет", () => {
  assert.equal(ORIGINAL.length, STUB.length);
  const original = fixture("order-phone-original-", ORIGINAL);
  const copy = fixture("order-phone-repo-", ORIGINAL);
  const stub = fixture("order-phone-repo-", STUB);
  const directory = mkdtempSync(path.join(os.tmpdir(), "order-phone-coverage-"));
  try {
    runCopy(directory, copy, false);
    const first = collectCoverage(directory, identifyCopy(original));
    const real = first.sources[0];
    assert.ok(real);
    assert.ok(real.covered.has(1) && real.covered.has(2));
    assert.equal(real.covered.has(3), false);
    assert.equal(real.copied.size, real.covered.size);
    runCopy(directory, stub, true);
    const second = collectCoverage(directory, identifyCopy(original));
    assert.deepEqual(second.sources[0]?.covered, real.covered);
    assert.equal(second.excluded, 1);
  } finally {
    for (const folder of [original, copy, stub, directory])
      rmSync(folder, { recursive: true, force: true });
  }
});

function threshold(value: number, minimum: number): number | null {
  return spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { enforceMinimum } from "./check/self-test/coverage-data.ts"; enforceMinimum(${value}, ${minimum});`,
    ],
    { encoding: "utf8" },
  ).status;
}

test("порог выше измерения завершает процесс кодом 1", () => {
  assert.equal(threshold(85.75, 85), 0);
  assert.equal(threshold(85.75, 86), 1);
});
