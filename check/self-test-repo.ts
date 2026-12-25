// Часть самопроверки, которой нужен целый репозиторий: настоящий индекс git, теги, ворота
// сообщения, секрет вне src/, урезанные test.os и cases.json, версия Java.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { devNull } from "node:os";
import path from "node:path";
import process from "node:process";
import {
  COMMON_MODULE,
  EXAMPLE_DIR,
  envWithoutGit,
  fail,
  javaProblem,
  tempDir,
  type Tools,
} from "./core.ts";
import { checkVersion, gitleaksAvailable, verdict } from "./gates.ts";
import { refuses, xmlProblem } from "./source.ts";
import { checkTest } from "./test.ts";

/** Собирается во время работы: буквальный токен не должен лежать в репозитории. */
export const FAKE_TOKEN = ["ghp", "7xK2pQ9mZ4vR8nL3wY6tB1cE5hJ0aU2sD4fG"].join("_");

/** `control` отмечает обратную проверку: годный вход, который обязан пройти, не считается поломкой. */
export interface Result {
  readonly ok: boolean;
  readonly control: boolean;
  /** Не запускалось вовсе: не засчитывается ни как пойманное, ни как проверенное. */
  readonly skipped?: true;
}

function skip(title: string): Result {
  console.log(`\n=== Поломка: ${title} — пропуск: gitleaks не подключён ===`);
  return { ok: true, control: false, skipped: true };
}

function report(title: string, ok: boolean, detail = ""): Result {
  const control = title.startsWith("обратная проверка: ");
  console.log(`\n=== ${control ? "Проверка" : "Поломка"}: ${title} ===`);
  if (ok) console.log("Самопроверка: ворота ответили как задумано.");
  else console.error(`${detail}\nСамопроверка: ворота ответили не так.`);
  return { ok, control };
}

function git(root: string, ...args: string[]): string {
  // Подписи и глобальные хуки разработчика не должны попадать в одноразовый репозиторий.
  const settings = [
    "user.name=self-test",
    "user.email=self-test@example.invalid",
    "commit.gpgsign=false",
    "tag.gpgsign=false",
    `core.hooksPath=${devNull}`,
  ].flatMap((setting) => ["-c", setting]);
  const result = spawnSync("git", ["-C", root, ...settings, ...args], {
    encoding: "utf8",
    env: envWithoutGit(),
  });
  if (result.status !== 0) fail(`Самопроверка: git ${args.join(" ")} — ${result.stderr}`);
  return result.stdout.trim();
}

/** Одноразовый репозиторий с файлами этого репозитория: они в индексе, но не в коммите. */
function repositoryCopy(): string {
  const root = tempDir("order-phone-repo-");
  const skipped = new Set([".git", ".cache", "node_modules"]);
  cpSync(EXAMPLE_DIR, root, {
    recursive: true,
    filter: (source) => !skipped.has(path.basename(source)),
  });
  git(root, "init", "--quiet");
  git(root, "add", "--all");
  return root;
}

interface Expected {
  readonly title: string;
  readonly args: readonly string[];
  readonly passes: boolean;
  /** Текст, который обязан напечатать прогон. */
  readonly says: string;
  readonly env?: NodeJS.ProcessEnv;
}

/** Запускает check.ts копии так, как это сделал бы хук, и сравнивает код выхода и вывод. */
function runCopy(root: string, expected: Expected): Result {
  const env = Object.fromEntries(
    Object.entries(envWithoutGit()).filter(
      ([name]) => !name.startsWith("npm_config_") && name !== "GATES_FILES",
    ),
  );
  const result = spawnSync(process.execPath, [path.join(root, "check.ts"), ...expected.args], {
    cwd: root,
    encoding: "utf8",
    env: { ...env, ...expected.env },
  });
  const output = `${result.stdout}${result.stderr}`;
  const ok = (result.status === 0) === expected.passes && output.includes(expected.says);
  return report(expected.title, ok, `${output}код ${String(result.status)}`);
}

function checkStagedIndex(): Result[] {
  const root = repositoryCopy();
  const file = path.join(root, "src", COMMON_MODULE);
  const good = readFileSync(file);
  writeFileSync(file, good.subarray(3));
  git(root, "add", "--all");
  writeFileSync(file, good);
  const args = ["--fast", "--staged"];
  const broken = runCopy(root, {
    title: "в индексе модуль без BOM (кириллический путь), на диске уже исправлен",
    args,
    passes: false,
    says: "нет BOM UTF-8",
  });
  git(root, "add", "--all");
  const fixed = runCopy(root, {
    title: "обратная проверка: исправленный индекс проходит быстрые ворота",
    args,
    passes: true,
    says: "Быстрые ворота зелёные",
  });
  return [broken, fixed];
}

function checkMessages(): Result[] {
  const root = repositoryCopy();
  const message = path.join(root, "message.txt");
  const args = ["--message", message];
  writeFileSync(message, "поправил кое-что\n");
  const bad = runCopy(root, {
    title: "сообщение коммита не по Conventional Commits",
    args,
    passes: false,
    says: "не по Conventional Commits",
  });
  writeFileSync(message, "fix: телефон\n");
  const good = runCopy(root, {
    title: "обратная проверка: правильное сообщение проходит",
    args,
    passes: true,
    says: "по Conventional Commits",
  });
  return [bad, good];
}

function checkSecretPlaces(): Result[] {
  const root = repositoryCopy();
  const args = ["--fast"];
  const without = runCopy(root, {
    title: "без gitleaks итог не обещает проверку секретов",
    args,
    passes: true,
    says: "секреты не проверялись",
    env: { GITLEAKS: path.join(root, "no-gitleaks") },
  });
  const outsideTitle = "токен вне src/ (в docs/)";
  const stagedTitle = "токен в индексе перед коммитом";
  if (!gitleaksAvailable()) return [without, skip(outsideTitle), skip(stagedTitle)];
  mkdirSync(path.join(root, ".cache"));
  writeFileSync(path.join(root, ".cache", "demo.env"), `GITHUB_TOKEN=${FAKE_TOKEN}\n`);
  const cached = runCopy(root, {
    title: "обратная проверка: .cache со скачанным не сканируется",
    args,
    passes: true,
    says: "утечек нет",
  });
  writeFileSync(path.join(root, "docs", "demo.env"), `GITHUB_TOKEN=${FAKE_TOKEN}\n`);
  const outside = runCopy(root, {
    title: outsideTitle,
    args,
    passes: false,
    says: "gitleaks нашёл утечку",
  });
  git(root, "add", path.join("docs", "demo.env"));
  const staged = runCopy(root, {
    title: stagedTitle,
    args: ["--fast", "--staged"],
    passes: false,
    says: "gitleaks нашёл утечку",
  });
  return [without, cached, outside, staged];
}

/** Репозиторий с тегом v1.1.0, рабочая копия которого затем заявляет другую версию. */
function versionCopy(version: string): string {
  const root = repositoryCopy();
  git(root, "commit", "--quiet", "-m", "test: base");
  git(root, "tag", "v1.1.0");
  const config = path.join(root, "src", "Configuration.xml");
  const log = path.join(root, "CHANGELOG.md");
  const xml = readFileSync(config, "utf8");
  writeFileSync(config, xml.replace(/<Version>[^<]*</u, `<Version>${version}<`));
  writeFileSync(log, readFileSync(log, "utf8").replace(/^## \[/mu, `## [${version}]\n\n## [`));
  return root;
}

function versionPasses(root: string): boolean {
  return checkVersion(path.join(root, "src"), root);
}

function checkTags(): Result[] {
  const newer = versionCopy("1.1.1");
  const ahead = report("обратная проверка: версия новее тега (выпуск готовится)", versionPasses(newer));
  git(newer, "commit", "--quiet", "--all", "-m", "test: release");
  // Тег меньше версии: отказать здесь может только правило «помеченный коммит».
  git(newer, "tag", "v1.0.0");
  const onTag = report("на самом теге версия не равна тегу", !versionPasses(newer));
  const older = report("версия старше последнего тега", !versionPasses(versionCopy("1.0.9")));
  const stale = versionCopy("1.1.1");
  const passesWith = (text: string): boolean => {
    writeFileSync(path.join(stale, "docs", "stale.md"), `${text}\n`);
    return versionPasses(stale);
  };
  const wrong = [
    "Тег `v1.1.0` ещё не поставлен.",
    "Тег v1.1.0 — ещё не поставлен",
    "Ещё не поставлен тег v1.1.0.",
    "**v1.1.0** пока не стоит.",
    "Тег «v1.1.0» ещё нет.",
  ];
  const right =
    "В v1.0.0 нет реквизита. В v1.1.0 ещё нет ворот. Тег v1.1.0 поставлен. " +
    "v1.1.0 не стоит путать с веткой. Тег v9.9.9 ещё не поставлен.";
  const claim = report(
    "документ говорит «не поставлен» о существующем теге",
    wrong.every((text) => !passesWith(text)),
  );
  const honest = report("обратная проверка: верные фразы о тегах проходят", passesWith(right));
  return [ahead, onTag, older, claim, honest];
}

/** test.os читает cases.json рядом с собой, поэтому каждый случай получает свою временную папку. */
function checkTestFiles(sourceDir: string, tools: Tools): Result[] {
  const empty = tempDir("order-phone-notest-");
  const missing = report("нет test.os", !checkTest(sourceDir, tools, empty));
  const root = tempDir("order-phone-cases-");
  cpSync(path.join(EXAMPLE_DIR, "test.os"), path.join(root, "test.os"));
  const cases = JSON.parse(readFileSync(path.join(EXAMPLE_DIR, "cases.json"), "utf8")) as {
    address: { delivery: string }[];
  };
  cases.address = cases.address.filter((row) => row.delivery !== "Самовывоз");
  writeFileSync(path.join(root, "cases.json"), JSON.stringify(cases));
  const cut = report("из cases.json убран самовывоз", !checkTest(sourceDir, tools, root));
  return [missing, cut];
}

/** Проверяется точка входа pre-push на одноразовом Git-дереве. Вместо тяжёлых ворот здесь
 * контрольный процесс: он показывает, дошёл ли до него хук и передал ли требование gitleaks. */
function checkPushGuard(): Result[] {
  const root = repositoryCopy();
  const inputFile = path.join(root, "src", "push-probe.txt");
  writeFileSync(inputFile, "original\n");
  writeFileSync(path.join(root, "check.ts"), [
    'import { writeFileSync } from "node:fs";',
    'if (!process.argv.includes("--require-secrets")) process.exit(1);',
    'console.log("FULL CHECKS STARTED");',
    'if (process.env.PUSH_PROBE_MUTATE === "1") writeFileSync("src/push-probe.txt", "mutated!\\n");',
  ].join("\n"));
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "-m", "test: push base");
  const base = git(root, "rev-parse", "HEAD");
  writeFileSync(inputFile, "expected\n");
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "-m", "test: push head");
  const current = git(root, "rev-parse", "HEAD");
  const zero = "0".repeat(current.length);
  const refs = (sha: string, localRef = "refs/heads/topic"): string =>
    `${localRef} ${sha} refs/heads/topic ${zero}\n`;
  const env = Object.fromEntries(Object.entries(envWithoutGit()).filter(([name]) => name !== "PUSH_PROBE_MUTATE"));
  const run = (title: string, input: string, passes: boolean, says: string, started: boolean, mutate = false): Result => {
    const result = spawnSync(process.execPath, [path.join(root, "check", "push.ts")], {
      cwd: root, encoding: "utf8", input,
      env: { ...env, ...(mutate ? { PUSH_PROBE_MUTATE: "1" } : {}) },
    });
    const output = `${result.stdout}${result.stderr}`;
    const ok = result.status === (passes ? 0 : 1) && output.includes(says) &&
      output.includes("FULL CHECKS STARTED") === started;
    return report(title, ok, `${output}код ${String(result.status)}`);
  };
  const results = [
    run("обратная проверка: чистое дерево соответствует отправляемому SHA", refs(current), true, "индекс и содержимое рабочих файлов совпадают", true),
    run("отправляется другой коммит", refs(base), false, "Переключитесь на отправляемый коммит", false),
    run("неверная строка Git", "сломанный ввод\n", false, "неверная строка", false),
  ];
  git(root, "tag", "-a", "v0.0.1", "-m", "synthetic");
  const tag = git(root, "rev-parse", "refs/tags/v0.0.1");
  results.push(run("обратная проверка: аннотированный тег указывает на проверяемый HEAD", refs(tag, "refs/tags/v0.0.1"), true, "совпадают", true));
  results.push(run("одна из нескольких отправок относится к другому коммиту", refs(current) + refs(base), false, "Переключитесь на отправляемый коммит", false));

  const times = statSync(inputFile);
  writeFileSync(inputFile, "mutated!\n");
  utimesSync(inputFile, times.atime, times.mtime);
  results.push(run("исправление осталось в рабочих файлах (размер и время прежние)", refs(current), false, "рабочие файлы отличаются", false));
  git(root, "add", "src/push-probe.txt");
  results.push(run("правка осталась в индексе", refs(current), false, "индекс отличается", false));
  git(root, "reset", "--quiet", "HEAD", "--", "src/push-probe.txt");
  git(root, "checkout", "--", "src/push-probe.txt");

  for (const flag of ["assume-unchanged", "skip-worktree"]) {
    git(root, "update-index", `--${flag}`, "src/push-probe.txt");
    writeFileSync(inputFile, "mutated!\n");
    results.push(run(`правка скрыта флагом ${flag}`, refs(current), false, "скрытые флаги индекса", false));
    git(root, "update-index", `--no-${flag}`, "src/push-probe.txt");
    git(root, "checkout", "--", "src/push-probe.txt");
  }

  const untracked = path.join(root, "probe.txt");
  writeFileSync(untracked, "new\n");
  results.push(run("неотслеживаемый файл перед отправкой", refs(current), false, "неотслеживаемые файлы", false));
  rmSync(untracked);
  const ignored = path.join(root, "src", "ConfigDumpInfo.xml");
  writeFileSync(ignored, "<other/>");
  results.push(run("игнорируемый вход в src перед отправкой", refs(current), false, "неотслеживаемые файлы", false));
  rmSync(ignored);
  mkdirSync(path.join(root, ".cache"), { recursive: true });
  writeFileSync(path.join(root, ".cache", "probe.txt"), "ignored\n");
  results.push(run("обратная проверка: игнорируемый кеш вне src не мешает", refs(current), true, "совпадают", true));
  results.push(run("обратная проверка: только удаление ссылки без проверки коммита", refs(zero, "(delete)"), true, "только удаления ссылок", false));
  results.push(run("рабочий файл изменился во время ворот", refs(current), false, "рабочие файлы отличаются", true, true));
  return results;
}

function checkXmlGate(): Result[] {
  const root = repositoryCopy();
  const file = path.join(root, "src", "invalid.xml");
  const cases = [
    { title: "повторный атрибут XML", text: '<a x="1" x="2"/>', says: "повторный атрибут" },
    { title: "недопустимая символьная ссылка XML", text: "<a>&#0;</a>", says: "недопустимая символьная ссылка" },
    { title: "CDATA вне корня XML", text: "<a/><![CDATA[outside]]>", says: "CDATA вне корневого элемента" },
  ];
  return cases.map(({ title, text, says }) => {
    writeFileSync(file, text);
    return runCopy(root, { title, args: ["--gate", "source"], passes: false, says });
  });
}

function checkTexts(): Result[] {
  const xml = ["<a><b></a>", "<a/><a/>", "<a>x & y</a>", "<a b=1/>", "<a>"];
  const good = '<?xml version="1.0"?><a b="&amp; &#x20;"><!-- & --><c/><![CDATA[&]]>&#9;&#x1F600;</a>';
  const moreXml = [
    '<a x="1" x="2"/>',
    "<a>&#0;</a>",
    '<a b="&#xD800;"/>',
    "<a>&#x110000;</a>",
    "<a/><![CDATA[outside]]>",
    "<![CDATA[outside]]><a/>",
    "<?xml?><a/>",
    "<a>bad]]></a>",
  ];
  const refusals = [
    "Отказ = Истина;",
    "Если Х Тогда Отказ=Истина; КонецЕсли;",
    "А = 1;\n\tОтказ = Не Х;",
    "#КонецЕсли\n\tОтказ = Истина;",
    "#Область Проверка\n\tОтказ = Истина;",
    "~Метка: Отказ = Истина;",
  ];
  const allowed = ["Если Отказ = Истина Тогда", "// Отказ = Истина", 'Т = "; Отказ = Истина";', "Отказ = Ложь;"];
  return [
    report("неправильный XML пяти видов", xml.every((text) => xmlProblem(text) !== null)),
    report("недопустимые атрибуты, символы, CDATA и декларация XML", moreXml.every((text) => xmlProblem(text) !== null)),
    report("обратная проверка: правильный XML", xmlProblem(good) === null),
    report("отказ в тексте модуля шести видов", refusals.every(refuses)),
    report("обратная проверка: сравнение, комментарий, строка и Ложь", !allowed.some(refuses)),
    report("Java 17 вместо 21", javaProblem('openjdk version "17.0.1"') !== null),
    report("обратная проверка: Java 21", javaProblem('openjdk version "21.0.5"') === null),
    report("зелёный итог без gitleaks", verdict("skipped").includes("кроме секретов")),
  ];
}

export function checkRepository(sourceDir: string, tools: Tools): Result[] {
  return [
    ...checkStagedIndex(),
    ...checkMessages(),
    ...checkSecretPlaces(),
    ...checkTags(),
    ...checkTestFiles(sourceDir, tools),
    ...checkPushGuard(),
    ...checkXmlGate(),
    ...checkTexts(),
  ];
}
