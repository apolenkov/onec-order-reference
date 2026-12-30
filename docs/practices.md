# Практики репозитория и их источники

«Открыт» — день, когда ссылка открылась. Он не означает, что весь текст источника сверен с репозиторием.

| Практика | Где здесь | Внешний источник | Открыт | Что здесь не проверено |
|---|---|---|---|---|
| Замысел | [intent.md](../intent.md) | [OpenSpec, Concepts: Intent в proposal](https://github.com/Fission-AI/OpenSpec/blob/main/docs/concepts.md) (отдельный файл — соглашение репозитория) | 25.12.2026 | обращение учебное, смысл инициатор не подтверждал; метрика «через месяц» не измерялась |
| Спецификация OpenSpec | [openspec/](../openspec/specs/order-phone/spec.md) | [OpenSpec](https://github.com/Fission-AI/OpenSpec) | 25.12.2026 | `openspec validate` в ворота не входит |
| ADR | [docs/adr/](adr/README.md) | [M. Nygard, Documenting Architecture Decisions](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions) | 25.12.2026 | ворота следят только за частью ADR 0003 (присваивание «Отказ»); 0001 и 0002 — ревью |
| Git-выгрузка конфигурации | [src/](../src/Configuration.xml), [stages.md](stages.md) | [1С: пакетный режим Конфигуратора](https://v8.1c.ru/platforma/zapusk-konfiguratora-v-paketnom-rezhime/) | 25.12.2026 | сравнение повторной выгрузки из базы с `src/` не описано |
| Запрос на слияние и ревью | [шаблон PR](../.github/pull_request_template.md) | [GitHub Docs: pull request reviews](https://docs.github.com/en/pull-requests/reference/pull-request-reviews) | 25.12.2026 | обязательное одобрение вторым человеком не включено: автор один |
| Форматер | [check/format.ts](../check/format.ts) | [BSL Language Server](https://github.com/1c-syntax/bsl-language-server) | 25.12.2026 | проверяет `src/` и `tests/yaxunit/`; `tests/platform/` — нет, там замечания оставлены нарочно |
| Линтер | [check/lint.ts](../check/lint.ts) | [BSL Language Server](https://github.com/1c-syntax/bsl-language-server) | 25.12.2026 | разметку формы не проверяет |
| Тест правила | [test.os](../test.os), [cases.json](../cases.json) | [OneScript](https://github.com/EvilBeaver/OneScript) | 25.12.2026 | метаданные, форма и проведение вне теста |
| YAxUnit | [tests/yaxunit/](../tests/yaxunit/README.md) | [YAxUnit](https://github.com/bia-technologies/yaxunit) | 25.12.2026 | в CI не выполняется; на v1.1.1 модуль в расширении заново не загружался; на `ai/phone` не запускался |
| Хуки | [.githooks/](../.githooks) | [Git: githooks](https://git-scm.com/docs/githooks) | 25.12.2026 | включаются вручную в клоне; включённость никто не проверяет |
| Поиск секретов | [check/gates.ts](../check/gates.ts) | [gitleaks](https://github.com/gitleaks/gitleaks) | 25.12.2026 | локальные хуки смотрят индекс и дерево; задание «Секреты» в CI дополнительно сканирует всю историю |
| Conventional Commits | [commit-msg](../.githooks/commit-msg) | [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/) | 25.12.2026 | проверяется только первая строка, формула упрощённая |
| SemVer | [release.md](release.md), ворота «Версия» | [Semantic Versioning 2.0.0](https://semver.org/lang/ru/) | 25.12.2026 | выбор мажор / минор / патч ворота не оценивают |
| CHANGELOG | [CHANGELOG.md](../CHANGELOG.md) | [Keep a Changelog 1.1.0](https://keepachangelog.com/ru/1.1.0/) | 25.12.2026 | ворота сверяют номер версии, не содержание записей |
| CI без лицензии 1С | [gates.yml](../.github/workflows/gates.yml) | [GitHub Docs: события, запускающие workflow](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows) | 25.12.2026 | каждый PR и push в main; ступень платформы не покрыта — лицензии 1С в CI нет |
| Копия, обновление, откат базы | [release.md](release.md) | 1С: [копия и загрузка](https://v8.1c.ru/platforma/vygruzka-i-zagruzka-informacionnoy-bazy/), [обновление](https://v8.1c.ru/platforma/obnovlenie-konfiguracii/) | 25.12.2026 | прерванное обновление, `/IBRestoreIntegrity`, `/N` и `/P`, клиент-сервер |
| Регрессионный тест на дефект | [bug.md](bug.md), ворота «Длина телефона» | [Википедия: регрессионное тестирование](https://ru.wikipedia.org/wiki/%D0%A0%D0%B5%D0%B3%D1%80%D0%B5%D1%81%D1%81%D0%B8%D0%BE%D0%BD%D0%BD%D0%BE%D0%B5_%D1%82%D0%B5%D1%81%D1%82%D0%B8%D1%80%D0%BE%D0%B2%D0%B0%D0%BD%D0%B8%D0%B5) (вторичный источник) | 25.12.2026 | пример один (issue #4); сохранение номера в базе ворота не проверяют |
| Проверки кода ворот | [standards/](../standards/README.md), [CONTRIBUTING.md](../CONTRIBUTING.md#проверки-кода-ворот) | [общий стандарт](https://github.com/apolenkov/feynman/tree/main/standards) (на английском) | 25.12.2026 | на GitHub запускаются только кнопкой |
| AGENTS.md и CLAUDE.md | [AGENTS.md](../AGENTS.md), [CLAUDE.md](../CLAUDE.md) | [agents.md](https://agents.md/), [Claude Code: память проекта](https://code.claude.com/docs/en/memory) | 25.12.2026 | соблюдает ли агент правила, отдельно не проверяется |

Об уязвимостях сообщайте конфиденциально: [SECURITY.md](../SECURITY.md).

Сами ворота проверяются на намеренных поломках командой `npm run check -- --self-test`,
а код проверок — командой `npm run standard`. См. [таблицу ворот](gates.md).
