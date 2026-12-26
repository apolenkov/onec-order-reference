// Настройка knip: он ищет файлы, экспорты и пакеты, которыми никто не пользуется.
import type { KnipConfig } from "knip";

const config: KnipConfig = {
  project: ["**/*.ts"],
  // Git запускает эту точку входа через .githooks/pre-push, а не через npm.
  entry: ["check/push.ts"],
  // Копия стандарта закреплена контрольной суммой: всеми её экспортами пользуется исходный репозиторий.
  ignoreIssues: { "standards/**": ["exports"] },
};

export default config;
