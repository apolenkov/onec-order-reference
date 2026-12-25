# Тесты YAxUnit правила order-phone

[`ОМ_ЗаказПокупателя.bsl`](ОМ_ЗаказПокупателя.bsl) — тесты обеих функций общего модуля
`ЗаказыПокупателейКлиентСервер` на платформе 1С. Кодировка файла — UTF-8 с BOM, убирать её
нельзя. CI этот файл не выполняет.

## Подключить модуль расширением

Модуль добавляется в само расширение YAxUnit (`YAXUNIT`; в прогоне — версия 25.12). Выгрузите
расширение в файлы и добавьте в эту папку:

| Файл в папке расширения | Откуда взять |
|---|---|
| `CommonModules/ОМ_ЗаказПокупателя.xml` | копия [`ОМ_ЗаказПокупателя.xml`](ОМ_ЗаказПокупателя.xml): модуль для клиента и сервера |
| `CommonModules/ОМ_ЗаказПокупателя/Ext/Module.bsl` | [`ОМ_ЗаказПокупателя.bsl`](ОМ_ЗаказПокупателя.bsl) под именем `Module.bsl` |
| `Configuration.xml` расширения | строка `<CommonModule>ОМ_ЗаказПокупателя</CommonModule>` в `ChildObjects`, рядом с другими общими модулями |

Затем загрузите расширение в базу с конфигурацией 1.1.0 (`<1cv8>` — конфигуратор учебной
платформы `1cv8t`):

```text
<1cv8> DESIGNER /F "<база>" /DisableStartupDialogs /DumpConfigToFiles "<папка расширения>" -Extension YAXUNIT
<1cv8> DESIGNER /F "<база>" /DisableStartupDialogs /LoadConfigFromFiles "<папка расширения>" -Extension YAXUNIT
<1cv8> DESIGNER /F "<база>" /DisableStartupDialogs /UpdateDBCfg -Extension YAXUNIT
```

Первая команда — выгрузка до добавления файлов. Для расширения снимается безопасный режим
(в свойствах расширения на платформе). После обновления самого YAxUnit файлы добавляют заново.

## Запустить

Параметры запуска — файл `run.json`; `<каталог>` замените своим:

```json
{
  "filter": {
    "extensions": ["YAXUNIT"],
    "modules": ["ОМ_ЗаказПокупателя"]
  },
  "reportFormat": "jUnit",
  "reportPath": "<каталог>/junit.xml",
  "closeAfterTests": true,
  "showReport": false,
  "exitCode": "<каталог>/yax-exit.txt",
  "logging": {
    "file": "<каталог>/yax.log",
    "level": "info"
  }
}
```

```text
<1cv8> ENTERPRISE /F "<база>" /DisableStartupDialogs /C "RunUnitTests=<каталог>/run.json"
```

Прогон прошёл, если в файле `yax-exit.txt` записан 0. Прогон 25.12.2026 на платформе 8.5.4.2072 и
конфигурации 1.1.0: 18 тестов (9 клиент + 9 сервер), 0 ошибок, 0 падений, код 0.
