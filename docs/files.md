# Каждый файл и зачем он

Корень:

| Файл | Зачем |
|---|---|
| `README.md` | первая страница: что это, картинка пути, старт, таблица этапов |
| `intent.md` | проблема, результат, метрика успеха; без решений |
| `CHANGELOG.md` | история версий; первая запись с номером сверяется с версией |
| `AGENTS.md` | правила для ИИ: можно, нельзя, чем проверить себя |
| `CLAUDE.md` | импорт `AGENTS.md` (строка `@AGENTS.md`) |
| `check.ts` | единственная команда проверок, точка входа с ключами |
| `cases.json` | таблица случаев правила (`warning-only`) — мера поведения |
| `test.os` | прогон функций модуля по `cases.json` на OneScript, без 1С |
| `package.json` | скрипты: `check`, `check:fast`, `selftest`, `release:files` и проверки кода ворот; ограничение Node |
| `.node-version` | закрепляемая версия Node |
| `LICENSE` | MIT |
| `.gitignore` | `.cache/` и базы (`*.1CD`, `*.dt`, `*.cf`) не в git |
| `.gitleaksignore` | одна разрешённая находка в истории: выдуманный ключ самопроверки |
| `.gitattributes` | текст с LF (LF — юниксный конец строки, оконных CRLF в репозитории нет); `src/` байт в байт, как выгружено |
| `.editorconfig` | подсказка редактору: кодировка, отступ и концы строк, чтобы он не испортил выгрузку |

Проверки (`check/`):

| Файл | Зачем |
|---|---|
| `args.ts` | разбор ключей `check.ts` и отказ от лишних |
| `core.ts` | пути, версии инструментов, запуск процессов |
| `install.ts` | `--install`: скачивание закреплённых версий, sha256; с `--gate <имя>` — только то, что нужно этим воротам |
| `gates.ts` | ворота: кодировка (`.bsl` — UTF-8 с BOM; BOM — метка начала файла, без неё Конфигуратор читает их иначе; концы LF), секреты, длина телефона, версия, сообщение коммита |
| `source.ts` | проверка UTF-8 и построения XML, политика предупреждения (ADR 0003) |
| `identity.ts` | сверка uuid одноимённых объектов с локальной основной веткой origin/main |
| `format.ts` | ворота формата BSL |
| `lint.ts` | ворота линтера BSL |
| `test.ts` | ворота теста: OneScript по `cases.json` |
| `release.ts` | файлы выпуска из тега: архив `src/`, sha256, текст выпуска |
| `self-test/self-test.ts` | доказательство ворот: каждая падает на своей поломке |
| `self-test/self-test-repo.ts` | поломки, которым нужен репозиторий: индекс git, теги, сообщение коммита, урезанные тесты |
| `self-test/self-test-repo-tools.ts` | одноразовая копия репозитория, запуск ворот, результаты самопроверки |
| `self-test/self-test-commit.ts` | настоящий коммит через `.githooks/pre-commit`: чистый проходит, с токеном или без gitleaks — отказ |
| `self-test/self-test-unit.ts` | поломки модулей YAxUnit и полной команды: каждый отказ виден, исправные файлы проходят |
| `self-test/self-test-source.ts` | самопроверка XML, идентификаторов и политики записи |
| `self-test/self-test-cli.ts` | самопроверка запуска: неверные и несовместимые аргументы, падение каждых `--gate` на своей поломке, причина падения `test.os` |
| `push.ts` | проверяет SHA отправки, индекс и реальное содержимое до и после ворот, требует gitleaks |
| `push-tree.ts` | сверяет индекс, содержимое файлов и режимы с отправляемым деревом Git |
| `self-test/self-test-push.ts` | проверяет контрольные отправки и отказы в изолированном репозитории |
| `self-test/coverage.ts` | ручной запуск самопроверки с покрытием и проверка порога |
| `self-test/coverage-data.ts` | сводит покрытие исходников из дочерних процессов и копий |
| `self-test/coverage-lines.ts` | считает строки с исполняемыми токенами |
| `self-test/coverage-manifest.ts` | сохраняет идентичность копий перед удалением |
| `self-test/coverage.test.ts` | проверяет учёт копий, исключение заглушки и отказ при низком покрытии |

Проверки кода ворот — нужны, только если правите `check/` ([CONTRIBUTING.md](../CONTRIBUTING.md#проверки-кода-ворот)):

| Файл | Зачем |
|---|---|
| `standards/` | копия общего стандарта, на английском; руками не правят |
| `standards.local.json` | чем этот репозиторий отличается от стандарта и почему |
| `package-lock.json` | точные версии пакетов для `npm ci` |
| `eslint.config.ts`, `tsconfig.json`, `prettier.config.ts`, `.prettierignore` | линтер, типы и формат TypeScript; файлы 1С форматер не трогает |
| `.ls-lint.yml`, `cspell.json`, `cspell-words.txt` | имена файлов и правописание английских слов |
| `.dependency-cruiser.ts`, `knip.ts` | связи между файлами и неиспользуемый код |

Документация:

| Файл | Зачем |
|---|---|
| `docs/tutorial.md` | путь за час: по шагам, затем те же шаги запросами к ИИ |
| `docs/ai.md` | сравнение двух путей: по шагам и одним заданием ИИ |
| `docs/stages.md` | этапы подробно, где что запускается, второй взгляд |
| `docs/files.md` | эта справка |
| `docs/practices.md` | практики репозитория: где, внешний источник, что не проверено |
| `docs/task-path.svg` | картинка пути задачи из README |
| `docs/gif/scene.html` | кадры обзорной гифки: 3 кадра 960×540, выбор кадра `?k=0…2` |
| `docs/gif/overview.gif` | обзор в начале README: три кадра по 3,4 с; собирается из `docs/gif/scene.html` |
| `docs/gates.md` | чем, когда и на чём падают ворота |
| `docs/gates-examples.md` | примеры вывода самопроверки |
| `docs/release.md` | версия, копия базы, обновление, откат |
| `docs/bug.md` | дефект: сообщение → падающий тест → исправление → версия |
| `docs/1c.md` | что в 1С не ложится на обычный процесс и как решили |
| `docs/adr/README.md` | три решения; полные записи рядом (0001–0003) |

<details>
<summary>Как собрать обзорную GIF</summary>

Сборка обзорной GIF из корня репозитория (Python 3.12.16 с Playwright 1.62.0,
Chromium 158.0.8127.0, ImageMagick 7.1.1-43; укажите путь к своему Chromium
в `CHROMIUM`, если его нет в PATH). Результат остаётся в новой временной папке:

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
    for k in range(3):
        page.goto(f"{scene}?k={k}")
        page.evaluate("document.fonts.ready")
        page.screenshot(path=str(out / f"frame-{k}.png"))
    browser.close()
PY
magick -delay 340 -loop 0 "$frames/frame-0.png" "$frames/frame-1.png" "$frames/frame-2.png" "$frames/overview.gif"
file "$frames/overview.gif"
```

</details>

Спецификация (OpenSpec, `openspec/`):

| Файл | Зачем |
|---|---|
| `config.yaml` | настройки OpenSpec |
| `specs/order-phone/spec.md` | действующее требование со сценариями GIVEN/WHEN/THEN |
| `changes/archive/2026-12-25-add-customer-phone/` | выпущенная доработка: `proposal.md`, `design.md`, `tasks.md`, дельта требования |
| `changes/archive/2026-12-25-fix-phone-length/` | исправление длины телефона (v1.1.1): предложение, дельта, задачи |

Исходники конфигурации (выгрузка, `src/`):

| Файл | Зачем |
|---|---|
| `Configuration.xml` | свойства конфигурации, версия (`<Version>`) |
| `Languages/Русский.xml` | язык конфигурации |
| `Documents/ЗаказПокупателя.xml` | реквизиты: АдресДоставки, Самовывоз, Телефон |
| `Documents/ЗаказПокупателя/Forms/ФормаДокумента.xml`, `…/Ext/Form.xml` | форма заказа: XML-разметка; флаг самовывоза — тег `CheckBoxField` (не `CheckBox`, см. `AGENTS.md`) |
| `…/Ext/Form/Module.bsl` | вызов правила при записи; в CI только статика |
| `CommonModules/ЗаказыПокупателейКлиентСервер.xml` | свойства модуля, флаг клиент/сервер |
| `CommonModules/ЗаказыПокупателейКлиентСервер/Ext/Module.bsl` | правила предупреждения: адрес и телефон |

На платформе и ритуал слияния:

| Файл | Зачем |
|---|---|
| `storage/` | перенос истории хранилища 1С в Git через gitsync |
| `tests/vanessa/` | проверка телефона в форме заказа через Vanessa Automation |
| `tests/platform/` | четыре пробы перед выпуском, от замечаний линтера до действия расширения |
| `check/diagnostics.test.ts` | сравнение замечаний линтера по строкам и по тексту с учётом повторов |
| `tests/yaxunit/ОМ_ЗаказПокупателя.bsl` | случаи YAxUnit по обеим функциям; прогон на учебной 1С, CI не выполняет |
| `tests/yaxunit/ОМ_ЗаказПокупателя.xml` | свойства этого модуля: клиент и сервер |
| `.githooks/pre-commit` | секунды: кодировка и секреты по изменённому |
| `.githooks/commit-msg` | Conventional Commits |
| `.githooks/pre-push` | полный набор ворот и проверки кода ворот перед отправкой; без `npm ci` отправка отклоняется |
| `tests/yaxunit/README.md` | как подключить и запустить эти тесты |
| `.github/pull_request_template.md` | чек-листы автора, ревьюера и проверки в 1С |
| `.github/workflows/gates.yml` | те же ворота на раннере: каждый PR и push в main, каждые ворота — своё задание |
| `.github/workflows/standard.yml` | проверки кода ворот; запускается только кнопкой |
| `.github/workflows/release.yml` | выпуск из тега: сначала все ворота, потом архив и страница выпуска на GitHub |
| `.github/actions/tools/` | общий шаг заданий: Node и — по имени ворот — Java, gitleaks и закреплённые инструменты (код выкачан первым шагом задания) |
| `.github/ISSUE_TEMPLATE/task.yml`, `defect.yml`, `config.yml` | формы задач и ошибок, пустых issue нет |
| `.github/CODEOWNERS` | кто обязан посмотреть правку в каждой папке |
| `.github/dependabot.yml`, `.github/release.yml` | обновления действий GitHub и пакетов npm, разделы списка изменений |
| `CONTRIBUTING.md`, `SECURITY.md` | правила команды: роли, когда брать, когда готово, ревью; куда сообщить об уязвимости |
| `docs/audit.md` | анкета: как команда работает сейчас и что поменять первым |

## Чего здесь нет — и почему

| Чего нет | Почему |
|---|---|
| сервера SonarQube | сервера нет; направление, подключение — в `docs/gates.md` |
| EDT как обязательного условия | репозиторий живёт из выгрузки; EDT — дело вкуса |
| Coverage41C | вне предмета одной задачи; причины — в `docs/gates.md` |
| платформы 1С в CI | лицензии в CI нет; уровень «выпуск» — руками на учебной базе |
| второй и третьей задач | одна задача через весь цикл полезнее трёх игрушечных |
| папки-заготовки `start/` | практика на копии дерева (`docs/tutorial.md`); `--dir` принимает совместимую выгрузку этой конфигурации той же версии; CHANGELOG, теги, `test.os` и `cases.json` берутся из текущего клона |
| дистрибутивов, образов, снимков | репозиторий хранит текст; бинарное в `.gitignore` |
| платных сервисов | всё бесплатное или локальное |
