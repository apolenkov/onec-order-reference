import type { ChildProcess } from "node:child_process";
import { once } from "node:events";

export async function waitForTimedExit(
  child: ChildProcess,
  timeoutMs: number,
  graceMs: number,
): Promise<void> {
  const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
  const force = setTimeout(() => child.kill("SIGKILL"), timeoutMs + graceMs);
  try {
    await once(child, "exit");
  } finally {
    clearTimeout(timer);
    clearTimeout(force);
  }
}
