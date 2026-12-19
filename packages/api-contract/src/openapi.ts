import { OpenApi } from "effect/http-api";

import { NwdApi } from "./Api.ts";

/** The published OpenAPI 3.1 document of API v1. */
export const makeOpenApiDocument = (): OpenApi.OpenAPISpec =>
  OpenApi.fromApi(NwdApi);

/** The document as written to `openapi.json`: two-space JSON and a final newline. */
export const serializeOpenApiDocument = (): string =>
  `${JSON.stringify(makeOpenApiDocument(), null, 2)}\n`;
