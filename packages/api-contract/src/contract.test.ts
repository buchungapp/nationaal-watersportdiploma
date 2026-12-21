import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, test } from "node:test";

import { Effect, Layer, Redacted } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder, OpenApi } from "effect/http-api";
import ts from "typescript";

import { NwdApi } from "./Api.ts";
import { errorDocUrl, Forbidden, Unauthorized } from "./errors.ts";
import { makeOpenApiDocument } from "./openapi.ts";
import { encodeCursor, filterHash } from "./schemas.ts";
import { getRequiredScope, type Scope } from "./scopes.ts";
import {
  AppBearer,
  CurrentPrincipal,
  ScopeGate,
} from "./security/AppBearer.ts";
import {
  certificateId,
  certificateWithoutHolder,
  connection,
  connectionId,
  locationId,
} from "./test-fixtures.ts";

const getOperation = (spec: OpenApi.OpenAPISpec, path: string) => {
  const operation = spec.paths[path]?.get;
  assert.ok(operation, path);
  return operation;
};

const dateTimeBound = {
  type: "string",
  format: "date-time",
  pattern:
    "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?(Z|[+-]\\d{2}:\\d{2})$",
};

test("the committed openapi.json equals the generated document", () => {
  const committed = readFileSync(
    new URL("../openapi.json", import.meta.url),
    "utf8",
  );
  // Deep equality: the file is formatted by Biome after it is written.
  assert.deepEqual(JSON.parse(committed), makeOpenApiDocument());
});

test("response objects allow future fields while lean certificates exclude protected fields", () => {
  const { schemas } = makeOpenApiDocument().components;
  for (const name of [
    "CertificatePage",
    "CertificateWithHolder",
    "CertificateWithoutHolder",
    "HolderWithDetails",
    "HolderWithoutDetails",
    "Curriculum",
    "Connection",
  ]) {
    const schema = schemas[name];
    assert.ok(schema, name);
    assert.doesNotMatch(
      JSON.stringify(schema),
      /"additionalProperties":false/,
      name,
    );
  }
  assert.deepStrictEqual(schemas.CertificateWithoutHolder?.not, {
    anyOf: [{ required: ["number"] }],
  });
  assert.deepStrictEqual(schemas.HolderWithoutDetails?.not, {
    anyOf: ["firstName", "lastNamePrefix", "lastName", "dateOfBirth"].map(
      (key) => ({ required: [key] }),
    ),
  });
});

test("the document declares the oauth2 client credentials scheme", () => {
  const spec = makeOpenApiDocument();
  assert.equal(spec.openapi, "3.1.0");
  assert.deepEqual(spec.components.securitySchemes, {
    oauth2: {
      type: "oauth2",
      description:
        "An access token from the client credentials grant: POST a form to the token URL with grant_type=client_credentials and resource=https://api.nationaalwatersportdiploma.nl, the client id and secret in HTTP Basic authentication, then send the token in the Authorization header with the Bearer scheme. Each operation lists the scope the connection must have.",
      flows: {
        clientCredentials: {
          tokenUrl:
            "https://www.nationaalwatersportdiploma.nl/api/auth/oauth2/token",
          scopes: {
            "certificates:read":
              "Read the issued certificates of the connected location, including the modules on each certificate.",
            "certificate_holders:read":
              "Also read the holder's first name, last name, date of birth and the certificate number.",
          },
        },
      },
    },
  });
});

test("each operation lists its scope and the connection header", () => {
  const spec = makeOpenApiDocument();
  assert.deepEqual(Object.keys(spec.paths).sort(), [
    "/v1/certificates",
    "/v1/connection",
    "/v1/curricula",
    "/v1/curricula/{id}",
    "/v1/openapi.json",
    "/v1/programs",
  ]);
  const listCertificates = getOperation(spec, "/v1/certificates");
  const getConnection = getOperation(spec, "/v1/connection");
  const getDocument = getOperation(spec, "/v1/openapi.json");
  assert.deepEqual(listCertificates.security, [
    { oauth2: ["certificates:read"] },
  ]);
  assert.deepEqual(getConnection.security, [{ oauth2: [] }]);
  assert.deepEqual(getDocument.security, []);
  assert.deepEqual(spec.security, []);
  const catalogue = [
    getOperation(spec, "/v1/programs"),
    getOperation(spec, "/v1/curricula"),
    getOperation(spec, "/v1/curricula/{id}"),
  ];
  for (const operation of catalogue)
    assert.deepEqual(operation.security, [{ oauth2: [] }]);
  for (const operation of [listCertificates, getConnection, ...catalogue]) {
    const header = operation.parameters.filter((p) => p.in === "header");
    assert.deepEqual(
      header.map((p) => [p.name, p.required]),
      [["NWD-Connection", true]],
    );
  }
  assert.deepEqual(getDocument.parameters, []);
  assert.deepEqual(
    getOperation(spec, "/v1/curricula")
      .parameters.filter((p) => p.in === "query")
      .map((p) => [p.name, p.required]),
    [["ids", true]],
  );
  assert.deepEqual(
    listCertificates.parameters
      .filter((p) => p.in === "query")
      .map((p) => [p.name, p.required, p.schema]),
    [
      [
        "limit",
        false,
        { type: "integer", minimum: 1, maximum: 100, default: 20 },
      ],
      [
        "cursor",
        false,
        { type: "string", maxLength: 4096, pattern: "^[A-Za-z0-9_-]+$" },
      ],
      ["issuedAfter", false, dateTimeBound],
      ["issuedBefore", false, dateTimeBound],
    ],
  );
  // Every schema reference resolves.
  const text = JSON.stringify(spec);
  const components = spec.components as unknown as Record<
    string,
    Record<string, unknown>
  >;
  for (const [, kind = "", name = ""] of text.matchAll(
    /"#\/components\/(schemas|headers)\/([^"]+)"/g,
  ))
    assert.ok(components[kind]?.[name], `${kind}/${name}`);
});

test("only scoped operations advertise a missing-scope refusal", () => {
  const spec = makeOpenApiDocument();
  for (const path of Object.keys(spec.paths)) {
    const operation = getOperation(spec, path);
    if (!operation.security.length) continue;
    const refusal = operation.responses[403];
    assert.ok(refusal);
    const response = JSON.stringify(refusal);
    assert.match(response, /ConnectionInactiveEncoded/);
    assert.equal(
      response.includes("ForbiddenEncoded"),
      path === "/v1/certificates",
    );
  }
});

test("responses document the request id, cache and limit headers", () => {
  const spec = makeOpenApiDocument();
  const responses = getOperation(spec, "/v1/certificates").responses;
  const names = (status: number) =>
    Object.keys(responses[status]?.headers ?? {}).sort();
  assert.deepEqual(names(200), [
    "Cache-Control",
    "X-RateLimit-Limit",
    "X-RateLimit-Remaining",
    "X-RateLimit-Reset",
    "X-Request-Id",
  ]);
  assert.deepEqual(names(401), [
    "Cache-Control",
    "WWW-Authenticate",
    "X-Request-Id",
  ]);
  // Errors after the connection's limit was counted carry the limit too.
  for (const status of [400, 403, 429, 500, 503]) {
    const headers = responses[status]?.headers as
      | Record<string, { required?: boolean }>
      | undefined;
    assert.deepEqual(
      Object.keys(headers ?? {})
        .filter((name) => name.startsWith("X-RateLimit-"))
        .sort(),
      ["X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Reset"],
      `${status}`,
    );
    assert.equal(headers?.["X-RateLimit-Limit"]?.required, false);
  }
  assert.deepEqual(names(429), [
    "Cache-Control",
    "Retry-After",
    "X-RateLimit-Limit",
    "X-RateLimit-Remaining",
    "X-RateLimit-Reset",
    "X-Request-Id",
  ]);
  assert.deepEqual(names(404), ["Cache-Control", "X-Request-Id"]);
  assert.deepEqual(Object.keys(responses).sort(), [
    "200",
    "400",
    "401",
    "403",
    "404",
    "429",
    "500",
    "503",
  ]);
  // The public document may be cached, so its 200 carries no request id.
  const document = getOperation(spec, "/v1/openapi.json").responses;
  assert.deepEqual(Object.keys(document[200]?.headers ?? {}), [
    "Cache-Control",
  ]);
  assert.deepEqual(Object.keys(document[500]?.headers ?? {}).sort(), [
    "Cache-Control",
    "X-Request-Id",
  ]);
});

test("every endpoint behind the bearer carries a scope requirement", () => {
  const required: Record<string, Scope | null> = {};
  for (const group of Object.values(NwdApi.groups)) {
    for (const endpoint of Object.values(group.endpoints)) {
      const scope = getRequiredScope(endpoint);
      if (!endpoint.middlewares.has(AppBearer)) {
        assert.equal(scope, undefined, endpoint.identifier);
        continue;
      }
      assert.ok(endpoint.middlewares.has(ScopeGate), endpoint.identifier);
      assert.notEqual(scope, undefined, endpoint.identifier);
      required[endpoint.identifier] = scope ?? null;
    }
  }
  assert.deepEqual(required, {
    listCertificates: "certificates:read",
    getCurriculum: null,
    listCurricula: null,
    listPrograms: null,
    getConnection: null,
  });
});

test("the contract source imports only effect and its own files", () => {
  const directory = new URL("./", import.meta.url);
  const files = readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts"))
    // Tests and the script that writes openapi.json run in Node and are not
    // part of the contract.
    .filter((file) => !file.endsWith(".test.ts"))
    .filter((file) => file !== "generate-openapi.ts");
  assert.ok(files.length >= 8, files.join());
  const checked = new Set(files.map((file) => new URL(file, directory).href));
  for (const file of files) {
    const url = new URL(file, directory);
    for (const specifier of moduleSpecifiers(readFileSync(url, "utf8"), file)) {
      if (specifier === "effect" || specifier.startsWith("effect/")) continue;
      // A relative import must name a file checked here: inside this
      // package's source, and not a test or the script.
      assert.ok(
        specifier.startsWith(".") && checked.has(new URL(specifier, url).href),
        `${file} imports ${specifier}`,
      );
    }
  }
});

/**
 * Every module a source file names, read from its syntax tree: static
 * imports and exports, `import()` and `import x = require()`. A computed
 * specifier or a `require()` call fails the test, since neither can be
 * checked.
 */
function moduleSpecifiers(source: string, file: string): Array<string> {
  const specifiers: Array<string> = [];
  const literal = (node: ts.Node | undefined, what: string) => {
    assert.ok(
      node !== undefined && ts.isStringLiteralLike(node),
      `${file}: ${what} with a computed specifier`,
    );
    specifiers.push(node.text);
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier !== undefined)
        literal(node.moduleSpecifier, "import");
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      literal(node.moduleReference.expression, "import = require");
    } else if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "require"
    ) {
      assert.fail(`${file} calls require`);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      literal(node.arguments[0], "a dynamic import");
    } else if (ts.isImportTypeNode(node)) {
      const argument = node.argument;
      literal(
        ts.isLiteralTypeNode(argument) ? argument.literal : undefined,
        "import()",
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
  return specifiers;
}

// ---------------------------------------------------------------------------
// The contract served by Effect's own builder, with fake middleware: checks
// the routes, the decoding of real requests and that the scope gate runs
// before the query is decoded.

const tokens: Record<string, ReadonlyArray<Scope>> = {
  "token-certificates": ["certificates:read"],
  "token-none": [],
};

const envelope = <Code extends string>(code: Code) => ({
  code,
  message: code,
  docUrl: errorDocUrl(code),
  requestId: "test",
});

const AppBearerLive = Layer.succeed(AppBearer, {
  oauth2: (effect, { credential }) => {
    const scopes = tokens[Redacted.value(credential)];
    return scopes === undefined
      ? Effect.fail(new Unauthorized({ error: envelope("unauthorized") }))
      : Effect.provideService(effect, CurrentPrincipal, {
          appId: "app",
          connectionId,
          locationId,
          scopes,
        });
  },
});

const ScopeGateLive = Layer.succeed(ScopeGate, (effect, { endpoint }) =>
  Effect.gen(function* () {
    const scope = getRequiredScope(endpoint);
    if (scope === undefined) return yield* Effect.die("no scope annotation");
    const principal = yield* CurrentPrincipal;
    if (scope !== null && !principal.scopes.includes(scope))
      return yield* new Forbidden({ error: envelope("forbidden") });
    return yield* effect;
  }),
);

const seen: Array<unknown> = [];

const PartnerLive = HttpApiBuilder.group(NwdApi, "partner", (handlers) =>
  handlers
    .handle("listCertificates", ({ query }) => {
      seen.push(query);
      return Effect.succeed({
        items: [certificateWithoutHolder],
        nextCursor: null,
      });
    })
    .handle("getCurriculum", () => Effect.die("unused"))
    .handle("listCurricula", () =>
      Effect.succeed({ items: [], nextCursor: null }),
    )
    .handle("listPrograms", () =>
      Effect.succeed({ items: [], nextCursor: null }),
    )
    .handle("getConnection", () =>
      Effect.succeed({ ...connection, scopes: ["certificates:read" as const] }),
    ),
).pipe(Layer.provide([AppBearerLive, ScopeGateLive]));

const DocumentLive = HttpApiBuilder.group(NwdApi, "document", (handlers) =>
  handlers.handle("getOpenApiDocument", () =>
    Effect.succeed(makeOpenApiDocument() as unknown as Record<string, unknown>),
  ),
);

const { handler, dispose } = HttpRouter.toWebHandler(
  HttpApiBuilder.layer(NwdApi).pipe(
    Layer.provide([PartnerLive, DocumentLive]),
    Layer.provide(HttpServer.layerServices),
  ),
  // The assertions cover every response; request logs are only noise here.
  { disableLogger: true },
);
after(() => dispose());

const call = async (
  path: string,
  options: { token?: string; connection?: string | null } = {},
) => {
  const headers = new Headers();
  if (options.token !== undefined)
    headers.set("authorization", `Bearer ${options.token}`);
  if (options.connection !== null)
    headers.set("NWD-Connection", options.connection ?? connectionId);
  const response = await handler(
    new Request(`https://api.nationaalwatersportdiploma.nl${path}`, {
      headers,
    }),
  );
  const body = await response.text();
  return { status: response.status, body: body ? JSON.parse(body) : null };
};

test("routes decode real requests", async () => {
  seen.length = 0;
  const list = await call("/v1/certificates?limit=5", {
    token: "token-certificates",
  });
  assert.equal(list.status, 200);
  assert.deepEqual(list.body, {
    items: [certificateWithoutHolder],
    nextCursor: null,
  });
  const issuedAfter = "2026-05-01T09:30:00.000000Z";
  const cursor = encodeCursor({
    v: 1,
    issuedAt: "2026-05-01T09:30:00.123456Z",
    id: certificateId,
    f: filterHash({ issuedAfter }),
  });
  const next = await call(
    `/v1/certificates?cursor=${cursor}&issuedAfter=${encodeURIComponent("2026-05-01T11:30:00+02:00")}`,
    { token: "token-certificates" },
  );
  assert.equal(next.status, 200);
  assert.deepEqual(seen, [
    { limit: 5 },
    {
      limit: 20,
      issuedAfter,
      cursor: {
        v: 1,
        issuedAt: "2026-05-01T09:30:00.123456Z",
        id: certificateId,
        f: filterHash({ issuedAfter }),
      },
    },
  ]);

  const conn = await call("/v1/connection", { token: "token-none" });
  assert.equal(conn.status, 200);
  assert.deepEqual(conn.body, connection);

  const document = await call("/v1/openapi.json", { connection: null });
  assert.equal(document.status, 200);
  assert.deepEqual(document.body, makeOpenApiDocument());
});

test("routes refuse bad requests with the documented status", async () => {
  const token = "token-certificates";
  const cases: Array<[string, Parameters<typeof call>[1], number]> = [
    ["/v1/certificates?limit=101", { token }, 400],
    ["/v1/certificates?limit=5&limit=6", { token }, 400],
    ["/v1/certificates?cursor=abc", { token }, 400],
    ["/v1/certificates?other=1", { token }, 400],
    ["/v1/certificates", { token, connection: null }, 400],
    ["/v1/certificates", { token, connection: "not-a-uuid" }, 400],
    ["/v1/certificates", {}, 401],
    ["/v1/certificates", { token: "wrong" }, 401],
    // The gate answers before the query is decoded.
    ["/v1/certificates", { token: "token-none" }, 403],
    ["/v1/certificates?limit=999", { token: "token-none" }, 403],
    ["/v1/connection", {}, 401],
  ];
  for (const [path, options, status] of cases) {
    const response = await call(path, options);
    assert.equal(response.status, status, `${path} ${JSON.stringify(options)}`);
  }
  const forbidden = await call("/v1/certificates", { token: "token-none" });
  assert.deepEqual(forbidden.body, { error: envelope("forbidden") });
});

test("OpenAPI generation is deterministic", () => {
  // Effect caches the document per options object; a new one each time
  // builds it again.
  const built = OpenApi.fromApi(NwdApi, {});
  assert.notEqual(built, OpenApi.fromApi(NwdApi, {}));
  assert.equal(
    JSON.stringify(OpenApi.fromApi(NwdApi, {})),
    JSON.stringify(built),
  );
  assert.equal(JSON.stringify(makeOpenApiDocument()), JSON.stringify(built));
});
