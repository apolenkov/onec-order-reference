// Настройка knip: он ищет файлы, экспорты и пакеты, которыми никто не пользуется.
import type { KnipConfig } from "knip";

const config: KnipConfig = {
  project: ["**/*.ts"],
  // Хук pre-push и команды из tests/vanessa/README.md запускают эти файлы напрямую.
  entry: ["check/push.ts", "tests/vanessa/vanessa.ts", "tests/vanessa/result.test.ts"],
  // Копия стандарта закреплена контрольной суммой: всеми её экспортами пользуется исходный репозиторий.
  ignoreIssues: { "standards/**": ["exports"] },
};

export default config;
