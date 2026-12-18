// Writes openapi.json at the package root. Run: pnpm openapi:generate
import { writeFileSync } from "node:fs";

import { serializeOpenApiDocument } from "./openapi.ts";

writeFileSync(
  new URL("../openapi.json", import.meta.url),
  serializeOpenApiDocument(),
);
