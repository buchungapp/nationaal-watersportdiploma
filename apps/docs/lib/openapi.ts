import document from "@nawadi/api-contract/openapi.json";
import type { Document } from "fumadocs-openapi";
import { createOpenAPI } from "fumadocs-openapi/server";
import { OPENAPI_SCHEMA_ID } from "./reference";

// The committed document of the contract package, imported rather than
// copied: the contract's own test keeps it equal to the generated one.
// JSON imports widen literal types, hence the cast through unknown.
export const openapi = createOpenAPI({
  input: { [OPENAPI_SCHEMA_ID]: document as unknown as Document },
});
