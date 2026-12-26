# 1С: одна задача через весь цикл разработки

[![Ворота](https://github.com/apolenkov/onec-order-reference/actions/workflows/gates.yml/badge.svg?branch=main)](https://github.com/apolenkov/onec-order-reference/actions/workflows/gates.yml)

Ворота — автоматические проверки, без которых правку не принять. В каждом pull request
каждые ворота — отдельная проверка: «Формат», «Линтер», «Тест»,
«Секреты», «Версия», «Исходники», «Самопроверка ворот» — и сводные «Все ворота».

Заказ покупателя получает телефон (до 20 знаков): при проведении без телефона система показывает
«Нет телефона» и не мешает провести. Продукт — конфигурация 1С, процесс — обычный современный:
замысел, спецификация, решения, код через запрос на слияние, ворота (автоматические проверки, не
пускающие поломку дальше), ревью, выпуск и поддержка, плюс [правила для ИИ](AGENTS.md).

![Телефон в заказе 1С: предупреждение не запрещает проведение; тест ловит поломку правила; для команды есть роли, чек-лист готовности и анкета](docs/gif/overview.gif)

![Путь задачи: просьба, постановка и её проверка, разработка, проверка машиной, проверка кода, проверка в 1С, выпуск](docs/task-path.svg)

Кто за что отвечает и когда задача готова — [CONTRIBUTING.md](CONTRIBUTING.md). Как работает
ваша команда сейчас и с чего начать — [анкета на одну встречу](docs/audit.md).

## Старт за 10 минут

Нужны Git, Node 24+ с npm (`engines: ">=24"`; проверено на Node 26.15.1 — она
закреплена в `.node-version`) и Java 21 для форматера и линтера. Любой JDK 21,
например [Temurin](https://adoptium.net/); вместо PATH можно задать переменную среды
`JAVA` с путём к исполняемому файлу Java. Установка OneScript поддерживает Linux x64
(нужен `unzip`), Windows x64 и macOS x64/arm64 (нужен `tar`, а на arm64 ещё
`codesign`). Для остальных сочетаний ОС и архитектуры потребуются отдельно
установленные инструменты.

Установив Git, откройте терминал (на Windows — Git Bash или PowerShell), получите
копию репозитория и перейдите в неё:

```sh
git clone https://github.com/apolenkov/onec-order-reference.git
cd onec-order-reference
```

Все команды ниже выполняйте из этой папки.
Gitleaks (поисковик секретов в файлах) необязателен для учебного прогона, но обязателен перед
отправкой изменений; ставится отдельно от `--install` —
на macOS `brew install gitleaks`,
на Linux и Windows — из выпусков <https://github.com/gitleaks/gitleaks/releases>; без него ворота секретов говорят «не подключены», а итог — «Все ворота зелёные, кроме секретов».

```sh
npm run check -- --install     # один раз: качает закреплённые инструменты в .cache/,
                               # занимает несколько минут; печатает версии и на каждый
                               # файл «sha256 совпал» (sha256 — контрольная сумма файла)
npm run check                  # главной командой: все ворота; кончается строкой
                               # «Все ворота зелёные», код 0
npm run check -- --self-test   # доказательство ворот: каждые падают на своей поломке,
                               # итог — короткий «N из N поломок поймано»
npm run check -- --gate lint   # одни ворота (format, lint, test, secrets, version, source):
                               # так считает их каждый PR на GitHub; `--install --gate lint`
                               # качает только то, что нужно этим воротам
```

Что увидите: по строке на каждые ворота (кодировка, секреты, длина телефона, версия, XML, политика, формат,
линтер, тест; у теста ещё 18 строк `ok`), в финале `Все ворота зелёные` при подключённом gitleaks. У `--self-test` —
«Самопроверка: N из N поломок поймано»; без gitleaks — отдельно указаны пропущенные
случаи, они не входят в счётчик. В исходной самопроверке 25.12.2026 поймано 47 из 47;
новые проверки увеличивают число случаев.

Команды старта проверены запуском 25.12.2026 (Node 26.15.1, Java 21), включая
`--install`. Хуки git включают один раз вручную —
[docs/gates.md](docs/gates.md). Перед push хук требует gitleaks и установленные через `npm ci` пакеты,
сверяет отправляемый SHA с HEAD, индекс, содержимое файлов до и после всех ворот,
включая [проверки кода ворот](CONTRIBUTING.md#проверки-кода-ворот).
Незакоммиченные и скрытые изменения, неотслеживаемые файлы и игнорируемые файлы внутри
`src/`, которые могут влиять на проверки, останавливают отправку. Сами полные ворота
без пропуска проверки секретов можно запустить командой `npm run check -- --require-secrets`.

## Этапы и файлы

Название этапа ведёт на [стандарт разработки 1С](https://apolenkov.github.io/onec-ai-guide-site/): там сказано, как этап делают,
здесь лежит сделанное.

| # | Этап | Файлы | PR |
|---|---|---|---|
| 1 | [Замысел](https://apolenkov.github.io/onec-ai-guide-site/index.html#requirements) | [intent.md](intent.md) | #1 |
| 2 | [Спецификация](https://apolenkov.github.io/onec-ai-guide-site/index.html#requirements) | [действующее требование](openspec/specs/order-phone/spec.md), [доработка](openspec/changes/archive/2026-12-25-add-customer-phone/proposal.md), [исправление](openspec/changes/archive/2026-12-25-fix-phone-length/proposal.md) | #1, #2, #5 |
| 3 | [Решения (ADR)](https://apolenkov.github.io/onec-ai-guide-site/index.html#design) | [0001](docs/adr/0001-phone-in-configuration-not-extension.md), [0002](docs/adr/0002-rule-in-common-module-not-form.md), [0003](docs/adr/0003-warn-not-forbid-posting.md) | #1, #3, #5 |
| 4 | [Код (по шагам)](https://apolenkov.github.io/onec-ai-guide-site/index.html#code) | [правило](<src/CommonModules/ЗаказыПокупателейКлиентСервер/Ext/Module.bsl>), [модуль формы](<src/Documents/ЗаказПокупателя/Forms/ФормаДокумента/Ext/Form/Module.bsl>), [документ](<src/Documents/ЗаказПокупателя.xml>) | #2, #5 |
| 5 | [Ворота и тесты](https://apolenkov.github.io/onec-ai-guide-site/index.html#tests) | [check.ts](check.ts), [cases.json](cases.json), [test.os](test.os), [YAxUnit](tests/yaxunit/README.md), [gates.md](docs/gates.md) | #2, #3, #5 |
| 6 | [Ревью](https://apolenkov.github.io/onec-ai-guide-site/index.html#review) | [шаблон запроса](.github/pull_request_template.md) | #3, #5 |
| 7 | [Выпуск](https://apolenkov.github.io/onec-ai-guide-site/index.html#delivery) и [поддержка](https://apolenkov.github.io/onec-ai-guide-site/index.html#support) | [CHANGELOG.md](CHANGELOG.md), [release.md](docs/release.md), [bug.md](docs/bug.md) | #1, #2, #3, #5 |

Теги `v1.0.0`, `v1.1.0` и `v1.1.1` стоят, ошибка с длиной номера (issue #4) закрыта.

Та же задача одним заданием ИИ — ветка `ai/phone`, #6; сравнение путей — [docs/ai.md](docs/ai.md).

## Что проверено на 1С

25.12.2026, учебная платформа 8.5.4.2072, подробно — [docs/release.md](docs/release.md):

- v1.1.1: обновление с 1.1.0, проверки модулей и конфигурации без ошибок, YAxUnit 18 из 18;
  номер из 16 знаков сохраняется целиком; проведение без телефона — «Нет телефона», заказ
  проводится.
- `ai/phone`, на пустой базе: загрузка, обновление и обе проверки без ошибок; форма и тесты не проверялись.

## GitHub

Workflow [gates.yml](.github/workflows/gates.yml) запускается на каждый pull request,
каждый push в `main` и по кнопке: каждые ворота — своё задание, а «Все ворота» падают,
если хоть одно задание не дошло до зелёного. Чего GitHub не делает: загрузка в 1С,
синтаксическая проверка конфигуратора и YAxUnit требуют платформу и лицензию —
это уровень «выпуск» на учебной базе ([docs/gates.md](docs/gates.md)).
Код самих ворот проверяют отдельно: [CONTRIBUTING.md](CONTRIBUTING.md#проверки-кода-ворот).

## Дальше

- [docs/tutorial.md](docs/tutorial.md) — весь путь за час; [docs/ai.md](docs/ai.md) — два пути.
- [docs/stages.md](docs/stages.md) — этапы подробно.
- [docs/1c.md](docs/1c.md) — чем 1С отличается от обычного процесса.
- [docs/files.md](docs/files.md) — зачем каждый файл и чего здесь нет.
- [docs/practices.md](docs/practices.md) — практики, их источники и что не проверено.

Лицензия — MIT, [LICENSE](LICENSE).
