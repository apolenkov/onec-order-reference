import type { Config } from "prettier";

import shared from "./standards/prettier.json" with { type: "json" };

const config: Config = { ...shared };

export default config;
