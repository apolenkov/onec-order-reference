// Сохраняет идентичность исполняемых копий до удаления временного репозитория.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

export const COVERAGE_DIRECTORY = "ORDER_PHONE_COVERAGE";

export interface SourceIdentity {
  readonly hash: string;
  readonly length: number;
}

export interface CopyIdentity {
  readonly root: string;
  readonly sources: Record<string, SourceIdentity>;
  readonly pushStub: boolean;
}

export function sourceNames(root: string): string[] {
  const names = readdirSync(path.join(root, "check"))
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => `check/${name}`);
  return ["check.ts", ...names].sort();
}

export function identifySource(root: string, name: string): SourceIdentity {
  const bytes = readFileSync(path.join(root, name));
  return {
    hash: createHash("sha256").update(bytes).digest("hex"),
    length: bytes.toString("utf8").length,
  };
}

export function identifyCopy(root: string, pushStub = false): CopyIdentity {
  return {
    root: realpathSync(root),
    sources: Object.fromEntries(
      sourceNames(root)
        .filter((name) => !pushStub || name !== "check/standard-probe.ts")
        .map((name) => [name, identifySource(root, name)]),
    ),
    pushStub,
  };
}

export function recordCoverageCopy(root: string, pushStub = false): void {
  const directory = process.env[COVERAGE_DIRECTORY];
  if (directory === undefined) return;
  const name = createHash("sha256").update(root).digest("hex");
  writeFileSync(
    path.join(directory, `copy-${name}.json`),
    JSON.stringify(identifyCopy(root, pushStub)),
  );
}
