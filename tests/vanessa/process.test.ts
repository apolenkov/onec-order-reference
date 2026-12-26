import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import process from "node:process";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { waitForTimedExit } from "./process.ts";

const START_TIMEOUT = 5000;
const RUN_TIMEOUT = 100;
const STOP_GRACE = 100;
const WATCHDOG = 2000;

test("зависший процесс, игнорирующий SIGTERM, завершён принудительно", async () => {
  const child = spawn(
    process.execPath,
    ["-e", 'process.on("SIGTERM", () => {}); process.send("ready"); setInterval(() => {}, 1000)'],
    { stdio: ["ignore", "ignore", "ignore", "ipc"] },
  );
  try {
    await once(child, "message", { signal: AbortSignal.timeout(START_TIMEOUT) });
    const result = await Promise.race([
      waitForTimedExit(child, RUN_TIMEOUT, STOP_GRACE).then(() => "exit"),
      delay(WATCHDOG, "timeout"),
    ]);
    assert.equal(result, "exit");
    assert.equal(child.signalCode, process.platform === "win32" ? "SIGTERM" : "SIGKILL");
  } finally {
    if (child.exitCode === null && child.signalCode === null && child.pid !== undefined) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
  }
});

test("обычное завершение до предела сохраняет успешный код", async () => {
  const child = spawn(process.execPath, ["-e", "process.exit(0)"]);
  await waitForTimedExit(child, START_TIMEOUT, STOP_GRACE);
  assert.equal(child.exitCode, 0);
  assert.equal(child.signalCode, null);
});
