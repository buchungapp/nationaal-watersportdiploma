import type { OpenApi } from "effect/http-api";

import {
  AUDIENCE,
  CONNECTION_HEADER,
  CURSOR_MAX_LENGTH,
  OPENAPI_CACHE_CONTROL,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  PAGE_LIMIT_MIN,
  PRIVATE_CACHE_CONTROL,
  REQUEST_ID_HEADER,
  TOKEN_URL,
} from "./constants.ts";
import { connectionInactiveDescription } from "./errors.ts";
import { SCOPES, SECURITY_SCHEME } from "./scopes.ts";

/**
 * Effect's generator writes the bearer middleware as an `http` bearer scheme,
 * which cannot carry scopes. This replaces it with the `oauth2` scheme of the
 * client credentials flow.
 */
export const securityScheme = {
  type: "oauth2",
  description: `An access token from the client credentials grant: POST a form to the token URL with grant_type=client_credentials and resource=${AUDIENCE}, the client id and secret in HTTP Basic authentication, then send the token in the Authorization header with the Bearer scheme. Each operation lists the scope the connection must have.`,
  flows: {
    clientCredentials: {
      tokenUrl: TOKEN_URL,
      scopes: { ...SCOPES },
    },
  },
} as const;

const dateTimeBound = {
  type: "string",
  format: "date-time",
  pattern:
    "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?(Z|[+-]\\d{2}:\\d{2})$",
} as const;

/**
 * Query parameters as a partner writes them. The decoding schemas read
 * strings from the query string, so the generated parameter schemas say only
 * "string"; these state the real type, bounds and meaning.
 */
const queryParameters: Record<
  string,
  { readonly description: string; readonly schema: Record<string, unknown> }
> = {
  limit: {
    description: `Items per page, ${PAGE_LIMIT_MIN} to ${PAGE_LIMIT_MAX}.`,
    schema: {
      type: "integer",
      minimum: PAGE_LIMIT_MIN,
      maximum: PAGE_LIMIT_MAX,
      default: PAGE_LIMIT_DEFAULT,
    },
  },
  cursor: {
    description:
      "nextCursor from the previous page, unchanged. Send the same issuedAfter and issuedBefore as on the first page; a cursor used with other filters is refused with validation_failed.",
    schema: {
      type: "string",
      maxLength: CURSOR_MAX_LENGTH,
      pattern: "^[A-Za-z0-9_-]+$",
    },
  },
  issuedAfter: {
    description:
      "Only certificates issued at or after this instant (inclusive). ISO 8601 with an offset, at most six fractional digits.",
    schema: dateTimeBound,
  },
  issuedBefore: {
    description:
      "Only certificates issued before this instant (exclusive). ISO 8601 with an offset, at most six fractional digits.",
    schema: dateTimeBound,
  },
};

/** Response headers, declared once under `components.headers`. */
export const responseHeaders = {
  [REQUEST_ID_HEADER]: {
    description:
      "The caller's X-Request-Id if it is 1 to 128 characters of [A-Za-z0-9_.-], otherwise a new UUID. Not on the OpenAPI document, which a shared cache serves to every caller.",
    required: true,
    schema: { type: "string" },
  },
  "Cache-Control": {
    description: `${PRIVATE_CACHE_CONTROL} on every response except the OpenAPI document, which is ${OPENAPI_CACHE_CONTROL}.`,
    required: true,
    schema: { type: "string" },
  },
  "WWW-Authenticate": {
    description: "Bearer.",
    required: true,
    schema: { type: "string" },
  },
  "Retry-After": {
    description: "Seconds to wait before the next request.",
    required: true,
    schema: { type: "integer", minimum: 0 },
  },
  "X-RateLimit-Limit": {
    description: "Requests allowed per minute on this connection.",
    required: true,
    schema: { type: "integer", minimum: 0 },
  },
  "X-RateLimit-Remaining": {
    description: "Requests left in the current window on this connection.",
    required: true,
    schema: { type: "integer", minimum: 0 },
  },
  "X-RateLimit-Reset": {
    description: "Seconds until the current window ends.",
    required: true,
    schema: { type: "integer", minimum: 0 },
  },
} as const;

type HeaderName = keyof typeof responseHeaders;

const headerRef = (name: HeaderName) => ({
  $ref: `#/components/headers/${name}`,
});

const RATE_LIMIT_HEADERS = [
  "X-RateLimit-Limit",
  "X-RateLimit-Remaining",
  "X-RateLimit-Reset",
] as const;

/**
 * A rate-limit header on an error. The connection's limit is counted once
 * the connection is found active, so an error after that carries the
 * headers and one before it does not. A curriculum lookup can return 404 after admission.
 */
const optionalRateLimitHeader = (
  name: (typeof RATE_LIMIT_HEADERS)[number],
) => ({
  ...responseHeaders[name],
  description: `${responseHeaders[name].description} Present when the connection was found active before the request was refused.`,
  required: false,
});

const headersFor = (status: string, secured: boolean, detail: boolean) => {
  // The public document may be cached, so it carries no request id.
  const names: Array<HeaderName> =
    !secured && status === "200"
      ? ["Cache-Control"]
      : [REQUEST_ID_HEADER, "Cache-Control"];
  if (status === "401") names.push("WWW-Authenticate");
  if (status === "429") names.push("Retry-After");
  const headers: Record<string, unknown> = Object.fromEntries(
    names.map((name) => [name, headerRef(name)]),
  );
  if (secured && status === "200")
    for (const name of RATE_LIMIT_HEADERS) headers[name] = headerRef(name);
  else if (secured && status !== "401" && (status !== "404" || detail))
    for (const name of RATE_LIMIT_HEADERS)
      headers[name] = optionalRateLimitHeader(name);
  return headers;
};

const methods = ["get", "put", "post", "delete", "patch"] as const;

// V1 clients must tolerate added response fields. Only walk published
// response schemas, leaving query validation and the strict export alone.
function openResponses(spec: OpenApi.OpenAPISpec) {
  const seen = new Set<object>();
  function visit(value: unknown): void {
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (
      "$ref" in value &&
      typeof value.$ref === "string" &&
      value.$ref.startsWith("#/components/schemas/")
    ) {
      visit(
        spec.components.schemas[
          value.$ref.slice("#/components/schemas/".length)
        ],
      );
    }
    if (
      "additionalProperties" in value &&
      value.additionalProperties === false
    ) {
      Reflect.deleteProperty(value, "additionalProperties");
    }
    for (const child of Object.values(value)) visit(child);
  }
  for (const path of Object.values(spec.paths)) {
    for (const method of methods) visit(path[method]?.responses);
  }
  // These are known, scope-gated fields. A malformed full certificate
  // must not validate as a lean one just because other fields are allowed.
  for (const [name, keys] of [
    ["CertificateWithoutHolder", ["number"]],
    [
      "HolderWithoutDetails",
      ["firstName", "lastNamePrefix", "lastName", "dateOfBirth"],
    ],
  ] as const) {
    const schema = spec.components.schemas[name];
    if (schema)
      Object.assign(schema, {
        not: { anyOf: keys.map((key) => ({ required: [key] })) },
      });
  }
}

/**
 * Turns the generated document into the published one. Kept to what the
 * generator cannot express: the oauth2 scheme, the canonical header name, the
 * query parameters as written, and the response headers.
 */
export const transformOpenApi = (
  document: Record<string, unknown>,
): Record<string, unknown> => {
  const spec = document as unknown as OpenApi.OpenAPISpec;
  const components = spec.components as OpenApi.OpenAPIComponents & {
    headers?: Record<string, unknown>;
  };
  components.securitySchemes = {
    [SECURITY_SCHEME]: securityScheme as never,
  };
  components.headers = responseHeaders;

  for (const pathItem of Object.values(spec.paths)) {
    for (const method of methods) {
      const operation = pathItem[method];
      if (operation === undefined) continue;
      const secured = operation.security.length > 0;
      for (const parameter of operation.parameters) {
        if (
          parameter.in === "header" &&
          parameter.name.toLowerCase() === CONNECTION_HEADER.toLowerCase()
        ) {
          parameter.name = CONNECTION_HEADER;
          parameter.required = true;
          parameter.schema = { $ref: "#/components/schemas/Uuid" } as never;
          parameter.description =
            "The connection the request acts for: the connection id the app received when the location connected.";
        }
        const query =
          parameter.in === "query"
            ? queryParameters[parameter.name]
            : undefined;
        if (query !== undefined) {
          parameter.description =
            parameter.name === "cursor" &&
            operation.operationId === "listPrograms"
              ? "Use nextCursor from the preceding programme page with the same course filter."
              : query.description;
          parameter.schema = query.schema as never;
        }
      }
      for (const [status, response] of Object.entries(operation.responses)) {
        // The group middleware declares Forbidden even for endpoints that
        // require only an active connection. Their only 403 precedes counting.
        const inactiveOnly =
          status === "403" &&
          operation.security.some(
            (entry) => entry[SECURITY_SCHEME]?.length === 0,
          );
        if (inactiveOnly) {
          response.description = connectionInactiveDescription;
          response.content = {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/ConnectionInactiveEncoded",
              },
            },
          };
        }
        response.headers = Object.assign(
          response.headers ?? {},
          headersFor(
            status,
            secured && !inactiveOnly,
            operation.operationId === "getCurriculum",
          ),
        );
      }
    }
  }

  // The query parameters now carry their own schemas; drop the components
  // that only the replaced string schemas referred to.
  const text = JSON.stringify({
    ...spec,
    components: { ...components, schemas: {} },
  });
  for (const name of Object.keys(components.schemas)) {
    const referenced =
      text.includes(`"#/components/schemas/${name}"`) ||
      Object.entries(components.schemas).some(
        ([other, schema]) =>
          other !== name &&
          JSON.stringify(schema).includes(`"#/components/schemas/${name}"`),
      );
    if (!referenced) delete components.schemas[name];
  }
  openResponses(spec);
  return spec as unknown as Record<string, unknown>;
};
