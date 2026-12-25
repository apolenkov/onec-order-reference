// Правила импортов между файлами проверок: берём общие слои стандарта.
import type { IConfiguration } from "dependency-cruiser";

import { standardLayerRules } from "./standards/layout.ts";

const config: IConfiguration = {
  forbidden: [...standardLayerRules],
  options: {
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    doNotFollow: { path: "node_modules" },
  },
};

export default config;
