// Настройка knip: он ищет файлы, экспорты и пакеты, которыми никто не пользуется.
import type { KnipConfig } from "knip";

const config: KnipConfig = {
  project: ["**/*.ts"],
  // Копия стандарта закреплена контрольной суммой: всеми её экспортами пользуется исходный репозиторий.
  ignoreIssues: { "standards/**": ["exports"] },
};

export default config;
