# Каждый файл и зачем он

## Кратко

- Проверки: вход `check.ts` (`npm run check`); случаи правила — `cases.json`; правила для ИИ — `AGENTS.md`.
- Концы строк файлов — LF (CRLF в репозитории нет); правило Git — в `.gitattributes`: `* text=auto eol=lf`, выгрузку `src/** -text` хранит байт в байт.
- Вне git по `.gitignore` — базы 1С и служебное (`*.1CD`, `*.dt`, `*.cf`, `.cache/`, `dist/`); чего нет — в конце файла.

## Корень

| Файл | Зачем |
|---|---|
| `README.md` | первая страница: что это, картинка пути, старт, этапы |
| `intent.md` | проблема, результат, метрика успеха; без решений |
| `CHANGELOG.md` | история версий; первая запись с номером сверяется с версией |
| `AGENTS.md` | правила для ИИ: можно, нельзя, чем проверить себя |
| `CLAUDE.md` | импорт `AGENTS.md` (строка `@AGENTS.md`) |
| `check.ts` | единственная команда проверок с ключами |
| `cases.json` | таблица случаев правила (`warning-only`) — мера поведения |
| `test.os` | прогон функций модуля по `cases.json` на OneScript, без 1С |
| `package.json` | скрипты `check`, `check:fast`, `selftest`, `test:tools`, `coverage`, `release:files`, проверки кода ворот; Node ≥24 |
| `.node-version` | версия Node |
| `LICENSE` | MIT |
| `.gitignore` | `.cache/` и базы (`*.1CD`, `*.dt`, `*.cf`) не в git |
| `.gitleaksignore` | находка в истории, оставленная разрешённой: выдуманный ключ самопроверки |
| `.gitattributes` | текст с LF (LF — юниксный конец строки, CRLF в репозитории нет); `src/` байт в байт, как выгружено |
| `.editorconfig` | подсказка редактору: кодировка, отступ, концы строк, чтобы не испортил выгрузку |

### Проверки (`check/`)

| Файл | Зачем |
|---|---|
| `args.ts` | разбор ключей `check.ts` и отказ от лишних |
| `core.ts` | пути, версии инструментов, запуск процессов |
| `install.ts` | `--install`: скачивание закреплённых версий, sha256; `--gate <имя>` — нужное этим воротам |
| `gates.ts` | ворота: кодировка (`.bsl` — UTF-8 с BOM, метка начала файла, без неё Конфигуратор читает иначе, и LF), секреты, длина телефона, версия, сообщение коммита |
| `source.ts` | проверка UTF-8 и построения XML, политика предупреждения (ADR 0003) |
| `identity.ts` | сверка uuid одноимённых объектов с локальным origin/main |
| `format.ts`, `lint.ts` | ворота формата и линтера BSL |
| `test.ts` | ворота теста: OneScript по `cases.json` |
| `release.ts` | файлы выпуска из тега: архив `src/`, sha256, текст выпуска |
| `self-test/self-test.ts` | доказательство ворот: каждая падает на своей поломке |
| `self-test/self-test-repo.ts` | поломки, которым нужен репозиторий: индекс git, теги, сообщение коммита, урезанные тесты |
| `self-test/self-test-repo-tools.ts` | одноразовая копия репозитория: запуск ворот, сбор результатов |
| `self-test/self-test-commit.ts` | коммит через `.githooks/pre-commit`: чистый проходит, с токеном или без gitleaks — отказ |
| `self-test/self-test-unit.ts` | поломки модулей YAxUnit и полной команды: отказы видны, исправные проходят |
| `self-test/self-test-source.ts` | самопроверка XML, идентификаторов и политики записи |
| `self-test/self-test-cli.ts` | запуск: неверные и несовместимые аргументы, падение каждых `--gate` на своём, причина падения `test.os` |
| `push.ts` | SHA отправки, индекс и реальное содержимое до и после ворот; требует gitleaks |
| `push-tree.ts` | сверка индекса, содержимого и режимов с отправляемым деревом |
| `self-test/self-test-push.ts` | контрольные отправки и отказы в изолированном репозитории |
| `self-test/coverage.ts` | ручной запуск самопроверки с покрытием, проверка порога |
| `self-test/coverage-data.ts` | сводит покрытие из дочерних процессов и копий |
| `self-test/coverage-lines.ts` | считает строки с исполняемыми токенами |
| `self-test/coverage-manifest.ts` | идентичность копий перед удалением |
| `self-test/coverage.test.ts` | учёт копий, исключение заглушки, отказ при низком покрытии |

### Проверки кода ворот — нужны, только если правите `check/` ([CONTRIBUTING.md](../CONTRIBUTING.md#проверки-кода-ворот))

| Файл | Зачем |
|---|---|
| `standards/` | копия общего стандарта (английский); руками не правят |
| `standards.local.json` | отличия репозитория от стандарта и почему |
| `package-lock.json` | точные версии пакетов для `npm ci` |
| `eslint.config.ts` | линтер кода ворот (TypeScript) |
| `tsconfig.json` | типы TypeScript |
| `prettier.config.ts` | форматер кода ворот |
| `.prettierignore` | файлы 1С вне форматера |
| `.ls-lint.yml` | имена файлов |
| `cspell.json`, `cspell-words.txt` | правописание английских слов; его словарь |
| `.dependency-cruiser.ts`, `knip.ts` | связи между файлами; неиспользуемый код |

### Документация

| Файл | Зачем |
|---|---|
| `docs/tutorial.md` | путь за час: по шагам, затем те же шаги запросами к ИИ |
| `docs/ai.md` | два пути: по шагам и одним заданием ИИ |
| `docs/stages.md` | этапы подробно, где что запускается, второй взгляд |
| `docs/files.md` | эта справка |
| `docs/practices.md` | практики репозитория: где, внешний источник, что не проверено |
| `docs/audit.md` | анкета: как команда работает, что поменять первым |
| `docs/task-path.svg` | картинка пути задачи из README |
| `docs/gif/scene.html`, `docs/gif/overview.gif` | кадры 960×540, выбор `?k=0…3`, автопоказ `?auto`; обзор в начале README, четыре кадра по 3,5 с |
| `docs/gates.md` | чем, когда и на чём падают ворота |
| `docs/gates-examples.md` | примеры вывода самопроверки |
| `docs/release.md` | версия, копия базы, обновление, откат |
| `docs/bug.md` | дефект: сообщение → падающий тест → исправление → версия |
| `docs/1c.md` | что в 1С не ложится на обычный процесс и как решили |
| `docs/adr/README.md` | три решения; полные записи рядом (0001–0003) |

### Спецификация (OpenSpec, `openspec/`)

| Файл | Зачем |
|---|---|
| `config.yaml` | настройки OpenSpec |
| `specs/order-phone/spec.md` | действующее требование со сценариями GIVEN/WHEN/THEN |
| `changes/archive/2026-12-25-add-customer-phone/` | выпущенная доработка: `proposal.md`, `design.md`, `tasks.md`, дельта требования |
| `changes/archive/2026-12-25-fix-phone-length/` | исправление длины телефона (v1.1.1): предложение, дельта, задачи |

### Исходники конфигурации (выгрузка, `src/`)

| Файл | Зачем |
|---|---|
| `Configuration.xml` | свойства конфигурации, версия (`<Version>`) |
| `Languages/Русский.xml` | язык конфигурации |
| `Documents/ЗаказПокупателя.xml` | реквизиты: АдресДоставки, Самовывоз, Телефон |
| `Documents/ЗаказПокупателя/Forms/ФормаДокумента.xml` и `…/Ext/Form.xml` | разметка формы заказа: XML-метаданные и Ext; флаг самовывоза — тег `CheckBoxField` (не `CheckBox`, `AGENTS.md`) |
| `…/Ext/Form/Module.bsl` | вызов правила при записи; в CI только статика |
| `CommonModules/ЗаказыПокупателейКлиентСервер.xml` | свойства модуля, флаг клиент/сервер |
| `CommonModules/ЗаказыПокупателейКлиентСервер/Ext/Module.bsl` | правила предупреждения: адрес и телефон |

### На платформе и ритуал слияния

| Файл | Зачем |
|---|---|
| `storage/` | история хранилища 1С в Git через gitsync |
| `tests/vanessa/` | телефон в форме заказа через Vanessa Automation |
| `tests/platform/` | четыре пробы перед выпуском, от замечаний линтера до действия расширения |
| `check/diagnostics.test.ts` | сравнение замечаний линтера по строкам и тексту с учётом повторов |
| `tests/yaxunit/ОМ_ЗаказПокупателя.bsl` | случаи YAxUnit по обеим функциям; прогон на учебной 1С, не в CI |
| `tests/yaxunit/ОМ_ЗаказПокупателя.xml` | свойства этого модуля: клиент и сервер |
| `tests/yaxunit/README.md` | как подключить и запустить эти тесты |
| `.githooks/pre-commit` | секунды: кодировка и секреты по изменённому |
| `.githooks/commit-msg` | Conventional Commits |
| `.githooks/pre-push` | полный набор ворот и проверки кода ворот; без `npm ci` — отказ |
| `.github/pull_request_template.md` | чек-листы: автор, ревьюер, проверки в 1С |
| `.github/workflows/gates.yml` | ворота на раннере: каждый PR и push в main, по заданию на ворота |
| `.github/workflows/standard.yml` | проверки кода ворот, только кнопкой |
| `.github/workflows/release.yml` | выпуск из тега: ворота, затем архив и страница выпуска на GitHub |
| `.github/actions/tools/` | общий шаг заданий: Node и — по имени ворот — Java, gitleaks и закреплённые инструменты (первым шагом после получения кода) |
| `.github/ISSUE_TEMPLATE/task.yml`, `defect.yml`, `config.yml` | форма задачи; форма ошибки; `config.yml` — пустых issue нет |
| `.github/CODEOWNERS` | обязательный смотритель папки |
| `.github/dependabot.yml` | обновления Actions и npm |
| `.github/release.yml` | разделы списка изменений |
| `CONTRIBUTING.md` | правила команды: роли, когда брать, когда готово, ревью |
| `SECURITY.md` | куда сообщить об уязвимости |

## Как собрать обзорную GIF

Сборка из корня репозитория (Python 3.12.16, Playwright 1.62.0, Chromium 158.0.8127.0, ImageMagick 7.1.1-43; `CHROMIUM` — путь к Chromium вне PATH). Результат — во временной папке:

```sh
frames=$(mktemp -d)
export CHROMIUM="${CHROMIUM:-$(command -v chromium)}"
python3 - "$frames" <<'PY'
import os, sys
from pathlib import Path
from playwright.sync_api import sync_playwright
out = Path(sys.argv[1])
scene = Path("docs/gif/scene.html").resolve().as_uri()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ["CHROMIUM"])
    page = browser.new_page(viewport={"width": 960, "height": 540},
                            device_scale_factor=1)
    for k in range(4):
        page.goto(f"{scene}?k={k}")
        page.evaluate("document.fonts.ready")
        page.screenshot(path=str(out / f"frame-{k}.png"))
    browser.close()
PY
magick -delay 350 -loop 0 "$frames/frame-0.png" "$frames/frame-1.png" "$frames/frame-2.png" "$frames/frame-3.png" "$frames/overview.gif"
file "$frames/overview.gif"
```

## Чего здесь нет — и почему

| Чего нет | Почему |
|---|---|
| сервера SonarQube | сервера нет; направление и подключение — в `docs/gates.md` |
| EDT как обязательного условия | репозиторий живёт из выгрузки; EDT — дело вкуса |
| Coverage41C | вне предмета одной задачи; причины — в `docs/gates.md` |
| платформы 1С в CI | лицензии в CI нет; уровень «выпуск» — руками на учебной базе |
| второй и третьей задач | одна задача через весь цикл полезнее трёх игрушечных |
| папки-заготовки `start/` | практика на копии дерева (`docs/tutorial.md`); `--dir` принимает выгрузку этой конфигурации той же версии; CHANGELOG, теги, `test.os` и `cases.json` — из текущего клона |
| дистрибутивов, образов, снимков | репозиторий хранит текст; бинарное — в `.gitignore` |
| платных сервисов | всё бесплатное или локальное |
