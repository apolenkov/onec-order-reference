import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  accessSync,
  closeSync,
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";

import { COMMON_MODULE, EXAMPLE_DIR } from "../../check/core.ts";
import { waitForTimedExit } from "./process.ts";
import { breakRule, verdict } from "./result.ts";
import settings from "./settings.json" with { type: "json" };

const ARCHIVE = "vanessa-automation-single.1.2.043.54.zip";
const EXTENSION = "VAExtension.1.46.cfe";
const PROCESSING = "vanessa-automation-single.epf";
const SOURCE = path.join(EXAMPLE_DIR, "src");
const TIMEOUT = 300_000;
const START_TIMEOUT = 90_000;
const STOP_TIMEOUT = 10_000;
const INTERVAL = 1_000;
const PROFILE = settings.ДанныеКлиентовТестирования[0];
if (PROFILE === undefined) throw new Error("Не указан клиент тестирования");
const PORT = PROFILE.ПортЗапускаТестКлиента;

interface Session {
  platform: string;
  work: string;
  folder: string;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Задайте переменную ${name}`);
  return value;
}

function session(prepare: boolean): Session {
  const platform = realpathSync(required("ONEC"));
  if (!statSync(platform).isFile()) throw new Error("ONEC должен указывать на файл 1С");
  accessSync(platform, constants.X_OK);
  required("DISPLAY");
  const target = path.resolve(required("VA_WORK"));
  const work = prepare
    ? path.join(realpathSync(path.dirname(target)), path.basename(target))
    : realpathSync(target);
  if (work === EXAMPLE_DIR || work.startsWith(EXAMPLE_DIR + path.sep)) {
    throw new Error("Выберите рабочую папку вне репозитория");
  }
  if (prepare) return { platform, work, folder: work };
  if (!existsSync(path.join(work, "ready"))) throw new Error("Сначала выполните prepare");
  return { platform, work, folder: mkdtempSync(path.join(work, "run-")) };
}

function verified(name: string, digest: string): string {
  const file = path.resolve(required("VA_DOWNLOADS"), name);
  if (createHash("sha256").update(readFileSync(file)).digest("hex") !== digest) {
    throw new Error(`Не совпала SHA-256 файла ${name}`);
  }
  return file;
}

function unpack(archive: string, work: string): void {
  const unzip = spawnSync("unzip", ["-v"]).status === 0;
  const tool = unzip ? "unzip" : "tar";
  if (!unzip && spawnSync("tar", ["-tf", archive]).status !== 0) {
    throw new Error("Нужен unzip или tar с поддержкой ZIP");
  }
  const args = unzip ? ["-q", archive, PROCESSING] : ["-xf", archive, PROCESSING];
  mkdirSync(work);
  if (spawnSync(tool, args, { cwd: work, stdio: "inherit" }).status !== 0) {
    throw new Error("Не удалось распаковать Vanessa Automation");
  }
}

function start(
  context: Session,
  name: string,
  { args, timeout = TIMEOUT }: { args: string[]; timeout?: number },
): ChildProcess {
  const { platform, work, folder } = context;
  const output = openSync(path.join(folder, name + ".txt"), "w");
  const { HOME, USER, PATH, XAUTHORITY } = process.env;
  const flags = ["/DisableStartupMessages", "/Out", path.join(folder, name + ".log")];
  try {
    return spawn(platform, [...args, ...flags], {
      cwd: work,
      env: {
        HOME,
        USER,
        DISPLAY: required("DISPLAY"),
        XAUTHORITY: XAUTHORITY ? path.resolve(XAUTHORITY) : undefined,
        PATH,
        LANG: "C.UTF-8",
        TMPDIR: folder,
      },
      stdio: ["ignore", output, output],
      timeout,
    });
  } finally {
    closeSync(output);
  }
}

async function complete(context: Session, name: string, args: string[]): Promise<void> {
  const child = start(context, name, { args, timeout: 0 });
  await waitForTimedExit(child, TIMEOUT, STOP_TIMEOUT);
  if (child.exitCode !== 0) throw new Error(`Ошибка ${name}, см. ${context.folder}/${name}.log`);
}

function connection(work: string, name: string): string {
  const folder = path.join(work, name).replaceAll('"', '""');
  return `File="${folder}";`;
}

function designer(work: string): string[] {
  return ["DESIGNER", "/F", path.join(work, "order"), "/DisableStartupDialogs"];
}

async function load(context: Session, source: string): Promise<void> {
  const args = designer(context.work);
  await complete(context, "load", [...args, "/LoadConfigFromFiles", source]);
  await complete(context, "update", [...args, "/UpdateDBCfg"]);
}

async function prepare(context: Session): Promise<void> {
  const archive = verified(
    ARCHIVE,
    "93c090a3e577db45fa101c5abd5f75cef5299a65131bb3d9f52c280e97fc0982",
  );
  const extension = verified(
    EXTENSION,
    "826a4a14ff69aacff144527979b17700519d9cb314364c8377eecd33bc1166fa",
  );
  unpack(archive, context.work);
  for (const name of ["manager", "order"]) {
    await complete(context, name, [
      "CREATEINFOBASE",
      connection(context.work, name),
      "/DisableStartupDialogs",
    ]);
  }
  await load(context, SOURCE);
  await complete(context, "extension", [
    ...designer(context.work),
    "/LoadCfg",
    extension,
    "-Extension",
    "VAExtension",
    "/UpdateDBCfg",
  ]);
  writeFileSync(path.join(context.work, "ready"), "");
}

function brokenCopy(folder: string): string {
  const copy = path.join(folder, "src");
  cpSync(SOURCE, copy, { recursive: true });
  const file = path.join(copy, COMMON_MODULE);
  writeFileSync(file, breakRule(readFileSync(file, "utf8")));
  return copy;
}

function parameters({ work, folder }: Session): string {
  const file = path.join(folder, "params.json");
  const profile = { ...PROFILE, ПутьКИнфобазе: connection(work, "order") };
  const params = {
    ...settings,
    КаталогФич: path.join(import.meta.dirname, "order-phone.feature"),
    КаталогВыгрузкиJUnit: folder,
    ДанныеКлиентовТестирования: [profile],
  };
  writeFileSync(file, JSON.stringify(params));
  return file;
}

function listening(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection(PORT, "127.0.0.1");
    socket.setTimeout(INTERVAL);
    socket.once("connect", () => socket.destroy());
    socket.once("timeout", () => socket.destroy(new Error("Нет ответа")));
    socket.once("error", () => {
      resolve(false);
    });
    socket.once("close", (error) => {
      resolve(!error);
    });
  });
}

async function ready(client: ChildProcess): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT;
  while (!(await listening())) {
    if (client.exitCode !== null || client.signalCode !== null || Date.now() >= deadline) {
      throw new Error("Клиент тестирования не запустился");
    }
    await delay(INTERVAL);
  }
}

async function stop(client: ChildProcess): Promise<void> {
  if (client.pid === undefined || client.exitCode !== null || client.signalCode !== null) return;
  if (!client.kill()) return;
  const timer = setTimeout(() => client.kill("SIGKILL"), STOP_TIMEOUT);
  try {
    await once(client, "exit");
  } finally {
    clearTimeout(timer);
  }
}

async function run(context: Session): Promise<number> {
  const args = ["ENTERPRISE", "/L", "ru", "/F"];
  const order = path.join(context.work, "order");
  const params = parameters(context);
  if (await listening()) throw new Error(`Порт ${String(PORT)} занят`);
  const client = start(context, "client", {
    args: [...args, order, "/TESTCLIENT", "-TPort", String(PORT)],
  });
  try {
    await once(client, "spawn");
    await ready(client);
    await complete(context, "manager", [
      ...args,
      path.join(context.work, "manager"),
      "/TESTMANAGER",
      "/Execute",
      path.join(context.work, PROCESSING),
      "/C",
      "StartFeaturePlayer;VAParams=" + params,
    ]);
    const file = path.join(context.folder, "junit.xml");
    const result = verdict(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file)));
    for (const line of result.lines) console.log(line);
    console.log("Отчёт: " + file);
    return result.code;
  } finally {
    await stop(client);
  }
}

function requestedAction(): string {
  const action = process.argv[2] ?? "";
  if (!["prepare", "run", "break-rule", "restore"].includes(action)) {
    throw new Error("Укажите prepare, run, break-rule или restore");
  }
  return action;
}

async function main(): Promise<number> {
  const action = requestedAction();
  const context = session(action === "prepare");
  if (action === "run") return run(context);
  if (action === "prepare") await prepare(context);
  else await load(context, action === "restore" ? SOURCE : brokenCopy(context.folder));
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
