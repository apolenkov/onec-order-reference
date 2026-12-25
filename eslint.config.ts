// Настройка ESLint: общий стандарт из standards/ и две вещи, которых он не знает: дерево выгрузки 1С
// и комментарии на русском. Причина каждого отличия записана в standards.local.json.
import { defineConfig } from "eslint/config";

import { standardEslintConfig } from "./standards/eslint.ts";
import { layoutConfig } from "./standards/layout.ts";

export default defineConfig(
  { ignores: ["node_modules/**", ".cache/**", "dist/**"] },
  ...layoutConfig({
    rootDir: import.meta.dirname,
    trees: [
      {
        // Имена папок и файлов внутри src/ задаёт выгрузка Конфигуратора.
        name: "src",
        children: [
          { name: "Configuration.xml" },
          {
            name: "(CommonModules|Documents|Languages)",
            children: [{ name: "*" }, { ruleId: "foreign" }],
          },
        ],
      },
    ],
  }),
  ...standardEslintConfig({ rootDir: import.meta.dirname }),
  {
    files: ["check.ts", "check/**/*.ts", "eslint.config.ts", "knip.ts", ".dependency-cruiser.ts"],
    rules: { "sonarjs/comment-regex": "off" },
  },
);
