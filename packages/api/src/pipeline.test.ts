import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import {
  CertificatePage,
  CertificateWithHolder,
  CertificateWithoutHolder,
  Connection,
  ERROR_PRECEDENCE,
  ERROR_STATUS,
  encodeCursor,
  filterHash,
} from "@nawadi/api-contract";
import { Schema } from "effect";

import {
  certificate,
  createHarness,
  disposeHarnesses,
  ids,
  PERSONAL,
  readError,
} from "./test-harness.ts";

after(disposeHarnesses);

const CERTIFICATES = "/v1/certificates";

const certificatesA = [
  certificate(
    "0b7f8a46-2f0c-4b8e-9d1a-3c5e7f9a1b21",
    ids.locationA,
    "2026-05-01T09:30:00.000001Z",
  ),
  certificate(
    "0b7f8a46-2f0c-4b8e-9d1a-3c5e7f9a1b22",
    ids.locationA,
    "2026-05-01T09:30:00.000002Z",
  ),
  certificate(
    "0b7f8a46-2f0c-4b8e-9d1a-3c5e7f9a1b23",
    ids.locationA,
    "2026-05-01T09:30:00.000003Z",
  ),
];
const certificatesB = [
  certificate("0b7f8a46-2f0c-4b8e-9d1a-3c5e7f9a1bb1", ids.locationB),
];

async function expectError(response: Response, status: number, code: string) {
  const body = await readError(response);
  assert.equal(response.status, status, JSON.stringify(body));
  assert.equal(body.code, code);
  assert.equal(body.requestId, response.headers.get("X-Request-Id"));
  return body;
}

/** Spends a whole minute's budget of one limit. */
async function exhaust(
  harness: Awaited<ReturnType<typeof createHarness>>,
  times: number,
  options: Parameters<
    Awaited<ReturnType<typeof createHarness>>["request"]
  >[1] = {},
) {
  for (let i = 0; i < times; i++)
    await harness.request("/v1/connection", options);
}

// ---------------------------------------------------------------------------
// The error table, row by row

test("404 not_found: unknown route, other method, other host", async () => {
  const harness = await createHarness();
  await expectError(await harness.request("/v1/nothing"), 404, "not_found");
  await expectError(
    await harness.request("/v1/certificates/"),
    404,
    "not_found",
  );
  await expectError(await harness.request("/certificates"), 404, "not_found");
  await expectError(
    await harness.request(CERTIFICATES, { method: "POST" }),
    404,
    "not_found",
  );
  await expectError(
    await harness.request(CERTIFICATES, {
      host: "www.nationaalwatersportdiploma.nl",
    }),
    404,
    "not_found",
  );
  // A host that merely starts with the API host is another host.
  await expectError(
    await harness.request(CERTIFICATES, {
      host: "api.nationaalwatersportdiploma.nl.example.com",
    }),
    404,
    "not_found",
  );
  assert.equal(harness.coreCalls.length, 0);
});

test("the development setting accepts any host", async () => {
  const harness = await createHarness({ anyHost: true });
  const response = await harness.request(CERTIFICATES, {
    host: "localhost:3000",
  });
  assert.equal(response.status, 200);
});

test("401 unauthorized: no token, bad token, a user's token, a suspended app", async () => {
  const harness = await createHarness();
  for (const token of [null, "", "not-a-known-token", "user-token"]) {
    const response = await harness.request(CERTIFICATES, {
      token,
      ...(token === "" ? { headers: { authorization: "Basic abc" } } : {}),
    });
    await expectError(response, 401, "unauthorized");
    assert.equal(response.headers.get("WWW-Authenticate"), "Bearer");
  }
  const suspended = await harness.request(CERTIFICATES, {
    token: "app-suspended",
    connection: ids.connectionSuspendedApp,
  });
  await expectError(suspended, 401, "unauthorized");
  assert.equal(suspended.headers.get("WWW-Authenticate"), "Bearer");
  assert.deepEqual(
    harness.logs.map((entry) =>
      "token_refusal" in entry ? entry.token_refusal : undefined,
    ),
    [
      "missing_token",
      "missing_token",
      "invalid_token",
      "user_token",
      undefined,
    ],
  );
});

test("more than one space after Bearer is still a token (RFC 6750 §2.1)", async () => {
  const harness = await createHarness();
  const response = await harness.request(CERTIFICATES, {
    token: null,
    headers: { authorization: "Bearer   app-a" },
  });
  assert.equal(response.status, 200);
});

test("400 validation_failed: missing or malformed NWD-Connection", async () => {
  const harness = await createHarness();
  const missing = await expectError(
    await harness.request(CERTIFICATES, { connection: null }),
    400,
    "validation_failed",
  );
  assert.equal(missing.details?.[0]?.path, "header.nwd-connection");
  const malformed = await expectError(
    await harness.request(CERTIFICATES, { connection: "not-a-uuid" }),
    400,
    "validation_failed",
  );
  assert.equal(malformed.details?.[0]?.path, "header.nwd-connection");
  assert.deepEqual(harness.resolveCalls, []);
});

/** A cursor as a client could send it, built without the schema's checks. */
function rawCursor(issuedAt: string) {
  return Buffer.from(
    JSON.stringify({ v: 1, issuedAt, id: randomUUID(), f: filterHash({}) }),
  ).toString("base64url");
}

test("400 validation_failed: bad query values, unknown parameters, bad or mismatched cursors", async () => {
  const harness = await createHarness({ certificates: certificatesA });
  const cases: Array<[string, string]> = [
    ["?limit=0", "query.limit"],
    ["?limit=101", "query.limit"],
    ["?limit=ten", "query.limit"],
    ["?issuedAfter=yesterday", "query.issuedAfter"],
    ["?issuedBefore=2026-05-01", "query.issuedBefore"],
    ["?cursor=!!!", "query.cursor"],
    [`?cursor=${"a".repeat(4097)}`, "query.cursor"],
    ["?unknown=1", "query.unknown"],
    ["?issuedAfter=2026-02-31T00:00:00Z", "query.issuedAfter"],
    ["?issuedBefore=2026-05-01T24:00:00Z", "query.issuedBefore"],
    // Well-formed cursors whose timestamp is not a real date or time.
    [`?cursor=${rawCursor("2026-02-31T09:30:00.000001Z")}`, "query.cursor"],
    [`?cursor=${rawCursor("2026-05-01T24:00:00.000000Z")}`, "query.cursor"],
    [`?cursor=${rawCursor("2026-05-01T09:60:00.000000Z")}`, "query.cursor"],
    [
      `?issuedAfter=2026-01-01T00:00:00Z&cursor=${encodeCursor({
        v: 1,
        issuedAt: "2026-05-01T09:30:00.000001Z",
        id: randomUUID(),
        f: filterHash({}),
      })}`,
      "query.cursor",
    ],
  ];
  for (const [query, path] of cases) {
    const body = await expectError(
      await harness.request(`${CERTIFICATES}${query}`),
      400,
      "validation_failed",
    );
    assert.ok(
      body.details?.some(
        (detail) => detail.path === path || detail.path?.startsWith(`${path}.`),
      ),
      `${query}: ${JSON.stringify(body.details)}`,
    );
  }
  assert.equal(harness.coreCalls.length, 0);
});

test("details are cut to 20, each message to 200 characters", async () => {
  const harness = await createHarness();
  const query = Array.from(
    { length: 30 },
    (_, i) => `p${i}=${"x".repeat(300)}`,
  ).join("&");
  const body = await expectError(
    await harness.request(`${CERTIFICATES}?${query}`),
    400,
    "validation_failed",
  );
  assert.ok(body.details && body.details.length <= 20);
  for (const detail of body.details ?? [])
    assert.ok(detail.message.length <= 200);
});

test("403 connection_inactive: unknown, another app's, revoked", async () => {
  const harness = await createHarness();
  for (const connection of [
    randomUUID(),
    ids.connectionOtherApp,
    ids.connectionRevoked,
  ])
    await expectError(
      await harness.request(CERTIFICATES, { connection }),
      403,
      "connection_inactive",
    );
  assert.equal(harness.coreCalls.length, 0);
});

test("403 forbidden: the connection lacks the scope", async () => {
  const harness = await createHarness();
  const body = await expectError(
    await harness.request(CERTIFICATES, { connection: ids.connectionNoScope }),
    403,
    "forbidden",
  );
  assert.match(body.message, /certificates:read/);
  // getConnection needs no scope beyond a live connection.
  const connection = await harness.request("/v1/connection", {
    connection: ids.connectionNoScope,
  });
  assert.equal(connection.status, 200);
});

test("429 rate_limited per connection: the 61st request in a minute, with Retry-After", async () => {
  const harness = await createHarness();
  for (let i = 1; i <= 60; i++) {
    const response = await harness.request("/v1/connection");
    assert.equal(response.status, 200, `request ${i}`);
    assert.equal(response.headers.get("X-RateLimit-Limit"), "60");
    assert.equal(response.headers.get("X-RateLimit-Remaining"), String(60 - i));
    const reset = Number(response.headers.get("X-RateLimit-Reset"));
    assert.ok(reset >= 1 && reset <= 60);
  }
  const limited = await harness.request("/v1/connection");
  await expectError(limited, 429, "rate_limited");
  const retryAfter = Number(limited.headers.get("Retry-After"));
  assert.ok(retryAfter >= 1 && retryAfter <= 60, String(retryAfter));
  assert.equal(limited.headers.get("X-RateLimit-Remaining"), "0");
  // Another connection of the same app has its own budget.
  const other = await harness.request("/v1/connection", {
    connection: ids.connectionB,
  });
  assert.equal(other.status, 200);
  const last = harness.logs.at(-2);
  assert.ok(
    last?.event === "api_request" && last.rate_limit_scope === "connection",
  );
});

test("429 rate_limited per app: 600 requests a minute across connections", async () => {
  const harness = await createHarness();
  // Unknown connections are refused, but each one still counts for the app.
  for (let i = 0; i < 600; i++) {
    const response = await harness.request("/v1/connection", {
      connection: randomUUID(),
    });
    assert.equal(response.status, 403);
  }
  const limited = await harness.request("/v1/connection");
  await expectError(limited, 429, "rate_limited");
  assert.ok(Number(limited.headers.get("Retry-After")) >= 1);
  // The per-app refusal carries no per-connection headers.
  assert.equal(limited.headers.get("X-RateLimit-Limit"), null);
  assert.equal(harness.resolveCalls.length, 600);
});

test("500 internal_error: an unexpected failure is logged without its message", async () => {
  const secret = `${PERSONAL.firstName} ${PERSONAL.lastName}`;
  const harness = await createHarness({
    listIssued: async () => {
      throw new TypeError(`row for ${secret} is broken`);
    },
  });
  const response = await harness.request(CERTIFICATES);
  const body = await expectError(response, 500, "internal_error");
  assert.doesNotMatch(body.message, /Sanne/);
  const internal = harness.logs.find(
    (entry) => entry.event === "api_internal_error",
  );
  assert.ok(internal && "error_class" in internal);
  assert.equal(internal.error_class, "TypeError");
  assert.ok(!JSON.stringify(harness.logs).includes(PERSONAL.firstName));
});

test("500 internal_error: a port that throws", async () => {
  const harness = await createHarness({
    ports: {
      resolvePrincipal: async () => {
        throw new Error("verifier crashed");
      },
    },
  });
  await expectError(await harness.request(CERTIFICATES), 500, "internal_error");
  assert.ok(!JSON.stringify(harness.logs).includes("verifier crashed"));
});

test("503 service_unavailable: the database is unreachable", async () => {
  const unreachable = () =>
    Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), {
      code: "ECONNREFUSED",
    });
  const inCore = await createHarness({
    listIssued: async () => {
      throw new Error("wrapped", { cause: unreachable() });
    },
  });
  await expectError(
    await inCore.request(CERTIFICATES),
    503,
    "service_unavailable",
  );
  const inConnection = await createHarness({
    ports: {
      resolveConnection: async () => {
        throw unreachable();
      },
    },
  });
  await expectError(
    await inConnection.request(CERTIFICATES),
    503,
    "service_unavailable",
  );
  // Reading the signing keys when none are cached.
  const inToken = await createHarness({
    ports: {
      resolvePrincipal: async () => {
        throw unreachable();
      },
    },
  });
  await expectError(
    await inToken.request(CERTIFICATES),
    503,
    "service_unavailable",
  );
  // The keys could not be read in time.
  const keysUnavailable = await createHarness({
    ports: { resolvePrincipal: async () => ({ status: "unavailable" }) },
  });
  await expectError(
    await keysUnavailable.request(CERTIFICATES),
    503,
    "service_unavailable",
  );
  // A statement timeout while reading them: the database did not answer.
  const timedOut = await createHarness({
    ports: {
      resolvePrincipal: async () => {
        throw new Error("Failed query", {
          cause: Object.assign(
            new Error("canceling statement due to statement timeout"),
            { code: "57014" },
          ),
        });
      },
    },
  });
  await expectError(
    await timedOut.request(CERTIFICATES),
    503,
    "service_unavailable",
  );
});

test("every error code of the contract is produced by some request above", () => {
  // The tests above cover each code; this pins the table they follow.
  assert.deepEqual(Object.keys(ERROR_STATUS).sort(), [
    "connection_inactive",
    "forbidden",
    "internal_error",
    "not_found",
    "rate_limited",
    "service_unavailable",
    "unauthorized",
    "validation_failed",
  ]);
});

// ---------------------------------------------------------------------------
// Precedence: checks that can apply together on a route

test("the precedence list is the one the transport follows", () => {
  assert.deepEqual(
    ERROR_PRECEDENCE.map(({ code }) => code),
    [
      "not_found",
      "not_found",
      "unauthorized",
      "rate_limited",
      "validation_failed",
      "connection_inactive",
      "rate_limited",
      "forbidden",
      "validation_failed",
      "validation_failed",
    ],
  );
});

test("precedence: wrong host before unknown route and before the token", async () => {
  const harness = await createHarness();
  const response = await harness.request("/v1/nothing", {
    host: "www.nationaalwatersportdiploma.nl",
    token: null,
  });
  await expectError(response, 404, "not_found");
  assert.equal(response.headers.get("WWW-Authenticate"), null);
});

test("precedence: unknown route before the token", async () => {
  const harness = await createHarness();
  await expectError(
    await harness.request("/v1/nothing", { token: null }),
    404,
    "not_found",
  );
});

test("precedence: the token before the per-app rate limit", async () => {
  const harness = await createHarness();
  for (let i = 0; i < 600; i++)
    await harness.request("/v1/connection", { connection: randomUUID() });
  await expectError(await harness.request(CERTIFICATES), 429, "rate_limited");
  await expectError(
    await harness.request(CERTIFICATES, { token: "bad" }),
    401,
    "unauthorized",
  );
  await expectError(
    await harness.request(CERTIFICATES, { token: null }),
    401,
    "unauthorized",
  );
});

test("precedence: the per-app rate limit before the connection header", async () => {
  const harness = await createHarness();
  for (let i = 0; i < 600; i++)
    await harness.request("/v1/connection", { connection: randomUUID() });
  await expectError(
    await harness.request(CERTIFICATES, { connection: "malformed" }),
    429,
    "rate_limited",
  );
});

test("precedence: the connection header before the connection", async () => {
  const harness = await createHarness();
  await expectError(
    await harness.request(CERTIFICATES, { connection: "malformed" }),
    400,
    "validation_failed",
  );
  assert.deepEqual(harness.resolveCalls, []);
});

test("precedence: the connection before the per-connection rate limit", async () => {
  const harness = await createHarness();
  await exhaust(harness, 60);
  await expectError(
    await harness.request("/v1/connection"),
    429,
    "rate_limited",
  );
  harness.revoked.add(ids.connectionA);
  await expectError(
    await harness.request("/v1/connection"),
    403,
    "connection_inactive",
  );
});

test("precedence: the per-connection rate limit before the scope", async () => {
  const harness = await createHarness();
  await exhaust(harness, 60, { connection: ids.connectionNoScope });
  await expectError(
    await harness.request(CERTIFICATES, { connection: ids.connectionNoScope }),
    429,
    "rate_limited",
  );
});

test("curriculum batches require one list of 1 to 50 UUIDs", async () => {
  const harness = await createHarness();
  const id = "00000000-0000-4000-8000-000000000001";
  const path = "/v1/curricula";
  await expectError(
    await harness.request(path, { token: "unknown-token" }),
    401,
    "unauthorized",
  );
  await expectError(
    await harness.request(`${path}?ids=${id}`, {
      connection: ids.connectionOtherApp,
    }),
    403,
    "connection_inactive",
  );
  for (const [query, field] of [
    ["", "ids"],
    ["?ids=", "ids"],
    ["?ids=bad", "ids"],
    [`?ids=${id},`, "ids"],
    [`?ids=${id}&ids=${id}`, "ids"],
    [`?ids=${id}&limit=1`, "limit"],
    [`?ids=${Array(51).fill(id).join(",")}`, "ids"],
  ]) {
    const error = await expectError(
      await harness.request(path + query),
      400,
      "validation_failed",
    );
    assert.equal(error.details?.[0]?.path, `query.${field}`);
  }
  const response = await harness.request(
    `${path}?ids=${Array(50).fill(id).join(",")}`,
    { connection: ids.connectionNoScope },
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-RateLimit-Remaining"), "59");
  assert.deepEqual(await response.json(), { items: [], nextCursor: null });
});

test("precedence: path validation before query validation", async () => {
  const harness = await createHarness();
  const error = await expectError(
    await harness.request("/v1/curricula/bad?typo=1"),
    400,
    "validation_failed",
  );
  assert.equal(error.details?.[0]?.path, "path.id");
});

test("precedence: the scope gate answers 403 before the query is decoded", async () => {
  const harness = await createHarness();
  await expectError(
    await harness.request(`${CERTIFICATES}?limit=0&unknown=1`, {
      connection: ids.connectionNoScope,
    }),
    403,
    "forbidden",
  );
});

// ---------------------------------------------------------------------------
// Data

test("holder data and number are present with certificate_holders:read", async () => {
  const harness = await createHarness({ certificates: certificatesA });
  const response = await harness.request(CERTIFICATES);
  assert.equal(response.status, 200);
  const page = Schema.decodeUnknownSync(CertificatePage)(await response.json());
  assert.equal(page.items.length, 3);
  for (const item of page.items) {
    Schema.decodeUnknownSync(CertificateWithHolder)(item);
    assert.equal(
      (item as typeof CertificateWithHolder.Type).number,
      PERSONAL.number,
    );
  }
});

test("holder data and number are absent, not null, without certificate_holders:read", async () => {
  const harness = await createHarness({ certificates: certificatesA });
  // The token lacks the holder scope; the connection has it. Effective
  // scopes are the intersection.
  const response = await harness.request(CERTIFICATES, {
    token: "app-a-narrow",
  });
  assert.equal(response.status, 200);
  const text = await response.text();
  for (const value of Object.values(PERSONAL))
    assert.ok(!text.includes(value), value);
  const page = JSON.parse(text) as { items: Array<Record<string, unknown>> };
  for (const item of page.items) {
    Schema.decodeUnknownSync(CertificateWithoutHolder)(item);
    assert.deepEqual(Object.keys(item.holder as object), ["id"]);
    assert.ok(!("number" in item));
  }
});

test("a location never sees another location's certificates", async () => {
  const harness = await createHarness({
    certificates: [...certificatesA, ...certificatesB],
  });
  const a = (await (await harness.request(CERTIFICATES)).json()) as {
    items: Array<{ location: { id: string } }>;
  };
  assert.deepEqual(
    new Set(a.items.map((item) => item.location.id)),
    new Set([ids.locationA]),
  );
  const b = (await (
    await harness.request(CERTIFICATES, { connection: ids.connectionB })
  ).json()) as { items: Array<{ location: { id: string } }> };
  assert.deepEqual(
    b.items.map((item) => item.location.id),
    [ids.locationB],
  );
  // The location comes from the connection only.
  assert.deepEqual(
    harness.coreCalls.map((call) => call.locationIds),
    [[ids.locationA], [ids.locationB]],
  );
});

test("paging hands out a cursor bound to the filters", async () => {
  const harness = await createHarness({ certificates: certificatesA });
  const seen: Array<string> = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const query: string = `?limit=2&issuedAfter=2026-01-01T00:00:00%2B01:00${cursor ? `&cursor=${cursor}` : ""}`;
    const response = await harness.request(`${CERTIFICATES}${query}`);
    assert.equal(response.status, 200);
    const page = Schema.decodeUnknownSync(CertificatePage)(
      await response.json(),
    );
    seen.push(...page.items.map((item) => item.id));
    cursor = page.nextCursor;
    pages++;
  } while (cursor !== null);
  assert.equal(pages, 2);
  assert.deepEqual(
    seen,
    certificatesA.map((item) => item.id),
  );
  assert.equal(
    harness.coreCalls[0]?.issuedAfter,
    "2025-12-31T23:00:00.000000Z",
  );
  assert.equal(harness.coreCalls[0]?.limit, 2);
});

test("getConnection describes the connection with its effective scopes", async () => {
  const harness = await createHarness();
  const response = await harness.request("/v1/connection", {
    token: "app-a-narrow",
  });
  assert.equal(response.status, 200);
  const connection = Schema.decodeUnknownSync(Connection)(
    await response.json(),
  );
  assert.equal(connection.id, ids.connectionA);
  assert.equal(connection.location.id, ids.locationA);
  // The stored name is blank, so it falls back to the handle.
  assert.equal(connection.location.name, connection.location.handle);
  assert.deepEqual(connection.scopes, ["certificates:read"]);
});

// ---------------------------------------------------------------------------
// Headers, the document, the log line and the touch

test("every response carries the request id, nosniff and private no-store, and no CORS headers", async () => {
  const harness = await createHarness();
  const kept = await harness.request("/v1/connection", {
    headers: { "X-Request-Id": "trace.abc-123_X" },
  });
  assert.equal(kept.headers.get("X-Request-Id"), "trace.abc-123_X");
  const replaced = await harness.request("/v1/nothing", {
    headers: { "X-Request-Id": "has spaces" },
  });
  assert.match(replaced.headers.get("X-Request-Id") ?? "", /^[0-9a-f-]{36}$/);
  const tooLong = await harness.request("/v1/connection", {
    headers: { "X-Request-Id": "a".repeat(129) },
  });
  assert.notEqual(tooLong.headers.get("X-Request-Id"), "a".repeat(129));
  for (const response of [kept, replaced, tooLong]) {
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
  }
});

test("the OpenAPI document needs no token and may be cached", async () => {
  const harness = await createHarness();
  const response = await harness.request("/v1/openapi.json", {
    token: null,
    connection: null,
    headers: { "X-Request-Id": "caller-chosen-id" },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=300");
  // A shared cache would hand it to the next caller.
  assert.equal(response.headers.get("X-Request-Id"), null);
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  const document = (await response.json()) as {
    openapi: string;
    paths: object;
  };
  assert.equal(document.openapi, "3.1.0");
  assert.ok("/v1/certificates" in document.paths);
  // Still only on the API host.
  await expectError(
    await harness.request("/v1/openapi.json", {
      host: "www.nationaalwatersportdiploma.nl",
    }),
    404,
    "not_found",
  );
});

test("the log line never contains a name, a date of birth, a number, a token or a query string", async () => {
  const lines: Array<string> = [];
  const harness = await createHarness({
    certificates: certificatesA,
    log: (entry) => lines.push(JSON.stringify(entry)),
  });
  const query = "?limit=2&issuedAfter=2026-01-01T00:00:00Z";
  const response = await harness.request(`${CERTIFICATES}${query}`);
  const body = await response.text();
  // The response does contain all of them.
  for (const value of Object.values(PERSONAL)) assert.ok(body.includes(value));
  await harness.request(`${CERTIFICATES}?limit=0`);
  await harness.request(CERTIFICATES, { token: "user-token" });
  assert.equal(lines.length, 3);
  for (const line of lines) {
    for (const value of [
      ...Object.values(PERSONAL),
      "app-a",
      "user-token",
      "Bearer",
      "limit=",
      "issuedAfter",
      "2026-01-01",
      "?",
    ])
      assert.ok(!line.includes(value), `${value} in ${line}`);
  }
  const first = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
  assert.deepEqual(Object.keys(first).sort(), [
    "app_id",
    "client_id",
    "connection_id",
    "duration_ms",
    "event",
    "item_count",
    "location_id",
    "method",
    "operation",
    "rate_limit_remaining",
    "request_id",
    "status",
  ]);
  assert.equal(first.item_count, 2);
});

test("the connection is touched after the response, only once admitted", async () => {
  const harness = await createHarness();
  await harness.request("/v1/connection");
  await harness.request(CERTIFICATES, { connection: ids.connectionNoScope });
  await harness.request(CERTIFICATES, { token: null });
  await harness.request(CERTIFICATES, { connection: randomUUID() });
  assert.deepEqual(harness.touched, []);
  await harness.flushDeferred();
  assert.deepEqual(harness.touched, [ids.connectionA, ids.connectionNoScope]);
});

test("a failing touch is logged and does not affect the response", async () => {
  const harness = await createHarness({
    ports: {
      touchConnection: async () => {
        throw new Error("database gone");
      },
    },
  });
  const response = await harness.request("/v1/connection");
  assert.equal(response.status, 200);
  await harness.flushDeferred();
  const failed = harness.logs.find(
    (entry) => entry.event === "api_touch_failed",
  );
  assert.ok(failed);
  assert.ok(!JSON.stringify(failed).includes("database gone"));
});
