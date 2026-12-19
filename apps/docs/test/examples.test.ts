import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import {
  ACCESS_TOKEN_LIFETIME_SECONDS,
  API_BASE_URL,
  API_ERRORS,
  API_ORIGIN,
  AUDIENCE,
  AUTHORIZATION_CODE_LIFETIME_SECONDS,
  CertificatePage,
  CertificateWithHolder,
  CertificateWithoutHolder,
  CONNECT_REQUEST_LIFETIME_SECONDS,
  CONNECTION_HEADER,
  Connection,
  CURSOR_MAX_LENGTH,
  ERROR_STATUS,
  errorDocUrl,
  ISSUER,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  PAGE_LIMIT_MIN,
  RATE_LIMIT_PER_APP,
  RATE_LIMIT_PER_CONNECTION,
  RATE_LIMIT_WINDOW_SECONDS,
  SCOPE_NAMES,
  TOKEN_URL,
  Uuid,
} from "@nawadi/api-contract";
import { Schema } from "effect";
import { contentDir, loadPages } from "./content.ts";
import { referenceOperations } from "./reference.ts";

const apiPages = loadPages(path.join(contentDir, "api"));

// Excess properties fail too, so a misspelt field in an example is caught.
const strict = { onExcessProperty: "error" } as const;

const contractSchemas: Record<string, Schema.Top> = {
  CertificatePage,
  CertificateWithHolder,
  CertificateWithoutHolder,
  Connection,
  ...Object.fromEntries(
    API_ERRORS.map((ErrorClass) => [ErrorClass.name, ErrorClass]),
  ),
};

/**
 * Token responses come from the OAuth server, not from the API contract. The
 * examples show what the token endpoint sends (the flow test in
 * packages/core/src/models/api/flow.test.ts): the RFC 6749 fields,
 * `expires_at`, and `connection_id` after a school connects.
 */
function checkTokenResponse(value: unknown, withConnection: boolean) {
  assert.ok(typeof value === "object" && value !== null);
  const body = value as Record<string, unknown>;
  const keys = [
    "access_token",
    "token_type",
    "expires_in",
    "expires_at",
    "scope",
  ];
  if (withConnection) keys.push("connection_id");
  assert.deepEqual(Object.keys(body).sort(), keys.sort());
  assert.equal(typeof body.access_token, "string");
  assert.equal(body.token_type, "Bearer");
  assert.equal(body.expires_in, ACCESS_TOKEN_LIFETIME_SECONDS);
  assert.ok(
    Number.isSafeInteger(body.expires_at) && Number(body.expires_at) > 0,
  );
  for (const scope of String(body.scope).split(" ")) {
    assert.ok(SCOPE_NAMES.includes(scope as never), scope);
  }
  if (withConnection) Schema.decodeUnknownSync(Uuid)(body.connection_id);
}

/** The error codes of RFC 6749 section 5.2 that the token endpoint answers with. */
const OAUTH_TOKEN_ERRORS = [
  "invalid_request",
  "invalid_client",
  "invalid_grant",
  "unauthorized_client",
  "unsupported_grant_type",
  "invalid_scope",
  // RFC 8707 section 2: a `resource` the server does not serve.
  "invalid_target",
];

function checkOAuthError(value: unknown) {
  assert.ok(typeof value === "object" && value !== null);
  const body = value as Record<string, unknown>;
  assert.deepEqual(Object.keys(body).sort(), ["error", "error_description"]);
  assert.ok(
    OAUTH_TOKEN_ERRORS.includes(String(body.error)),
    String(body.error),
  );
  assert.equal(typeof body.error_description, "string");
}

const blocks = apiPages.flatMap((page) =>
  page.codeBlocks.map((block) => ({ page, block })),
);

test("the guides have JSON examples", () => {
  assert.ok(blocks.filter(({ block }) => block.lang === "json").length >= 10);
});

test("every JSON example in the guides decodes with the contract", () => {
  for (const { page, block } of blocks) {
    if (block.lang !== "json") continue;
    const where = `${page.url}, line ${block.line}`;
    assert.ok(
      block.schema,
      `${where}: put {/* schema: Name */} before the block`,
    );
    const value: unknown = JSON.parse(block.code);
    if (block.schema === "oauth-token") checkTokenResponse(value, false);
    else if (block.schema === "oauth-error") checkOAuthError(value);
    else if (block.schema === "oauth-token-with-connection")
      checkTokenResponse(value, true);
    else {
      const schema = contractSchemas[block.schema];
      assert.ok(schema, `${where}: unknown schema ${block.schema}`);
      assert.doesNotThrow(
        () => Schema.decodeUnknownSync(schema as never, strict)(value),
        where,
      );
    }
  }
});

test("the error examples link the documentation of their own code", () => {
  for (const { block } of blocks) {
    if (block.lang !== "json" || !block.schema) continue;
    const value = JSON.parse(block.code) as {
      error?: { code?: string; docUrl?: string };
    };
    const code = value.error?.code;
    if (code === undefined) continue;
    assert.ok(code in ERROR_STATUS, code);
    assert.equal(value.error?.docUrl, errorDocUrl(code));
  }
});

// RFC 8414 section 3.1: the metadata lives at the origin's well-known path
// with the issuer's path appended (apps/web/src/app/.well-known/).
const issuer = new URL(ISSUER);
const METADATA_URL = `${issuer.origin}/.well-known/oauth-authorization-server${issuer.pathname}`;

// Addresses of NWD the guides may use: the contract's constants, plus the
// authorize endpoint, the metadata and the contact page from the build spec.
const knownExact = new Set([
  ISSUER,
  AUDIENCE,
  TOKEN_URL,
  API_BASE_URL,
  METADATA_URL,
  `${ISSUER}/oauth2/authorize`,
  "https://www.nationaalwatersportdiploma.nl/contact",
]);
const errorUrls = new Set<string>(
  Object.keys(ERROR_STATUS).map((code) => errorDocUrl(code)),
);
const apiPaths = new Set(
  referenceOperations.map((operation) => operation.path),
);

test("every NWD address in the guides is a known one", () => {
  for (const page of apiPages) {
    for (const [raw] of page.source.matchAll(/https?:\/\/[^\s"'`)<>|\\]+/g)) {
      const url = new URL(raw);
      if (!url.hostname.endsWith("nationaalwatersportdiploma.nl")) continue;
      const base = raw.split(/[?#]/)[0] ?? raw;
      if (knownExact.has(base) || errorUrls.has(raw)) continue;
      // Any other address on the API host is an operation of the API.
      assert.equal(url.origin, API_ORIGIN, `${page.url}: ${raw}`);
      assert.ok(apiPaths.has(url.pathname), `${page.url}: ${raw}`);
    }
  }
});

test("the guides name only scopes the contract knows", () => {
  for (const page of apiPages) {
    for (const [scope] of page.source.matchAll(/\b[a-z_]+:read\b/g)) {
      assert.ok(SCOPE_NAMES.includes(scope as never), `${page.url}: ${scope}`);
    }
  }
});

test("requests in the guides spell the connection header as the contract does", () => {
  for (const { page, block } of blocks) {
    for (const [name] of block.code.matchAll(/nwd-connection/gi)) {
      assert.equal(name, CONNECTION_HEADER, `${page.url}, line ${block.line}`);
    }
  }
});

test("the paging limits in the guides are the contract's", () => {
  const pagination = apiPages.find(
    (page) => page.url === "/docs/api/pagination",
  );
  assert.ok(pagination);
  assert.match(
    pagination.prose,
    new RegExp(
      `${PAGE_LIMIT_MIN} to ${PAGE_LIMIT_MAX}\\. Default ${PAGE_LIMIT_DEFAULT}\\.`,
    ),
  );
  assert.match(
    pagination.prose,
    new RegExp(CURSOR_MAX_LENGTH.toLocaleString("en-US")),
  );
});

function pageAt(url: string) {
  const page = apiPages.find((candidate) => candidate.url === url);
  assert.ok(page, `no page at ${url}`);
  return page;
}

/** The single match of `pattern` in `text`, as numbers (thousands separators removed). */
function numbersIn(text: string, pattern: RegExp, where: string) {
  const matches = [
    ...text.matchAll(new RegExp(pattern.source, `${pattern.flags}g`)),
  ];
  assert.equal(matches.length, 1, `${where}: expected one match of ${pattern}`);
  return (matches[0] ?? [])
    .slice(1)
    .map((group) => Number(group.replace(/,/g, "")));
}

test("the token lifetime in the guides is the contract's", () => {
  const authenticate = pageAt("/docs/api/authenticate");
  const [stated] = numbersIn(
    authenticate.prose,
    /`expires_in` is the lifetime of the token in seconds: (\d+)/,
    authenticate.url,
  );
  assert.equal(stated, ACCESS_TOKEN_LIFETIME_SECONDS);
  // Every `expires_in` in a JSON example is checked in checkTokenResponse.
});

test("the lifetimes of a connect request and a code in the guides are the contract's", () => {
  const connect = pageAt("/docs/api/connect");
  const [request] = numbersIn(
    connect.prose,
    /The request is valid for (\d+) minutes from the moment your app sends the administrator to NWD/,
    connect.url,
  );
  assert.equal(request, CONNECT_REQUEST_LIFETIME_SECONDS / 60);
  const [code] = numbersIn(
    connect.prose,
    /A code is valid for (\d+) minutes and works once/,
    connect.url,
  );
  assert.equal(code, AUTHORIZATION_CODE_LIFETIME_SECONDS / 60);
});

test("the rate limits in the guides are the contract's", () => {
  const page = pageAt("/docs/api/rate-limits");
  const where = page.url;
  assert.deepEqual(
    numbersIn(page.prose, /^\| Per connection \| ([\d,]+) \|$/m, where),
    [RATE_LIMIT_PER_CONNECTION],
  );
  assert.deepEqual(
    numbersIn(
      page.prose,
      /^\| Per app, across all its connections \| ([\d,]+) \|$/m,
      where,
    ),
    [RATE_LIMIT_PER_APP],
  );
  const window =
    RATE_LIMIT_WINDOW_SECONDS === 60
      ? "one minute"
      : `${RATE_LIMIT_WINDOW_SECONDS} seconds`;
  assert.match(page.prose, new RegExp(`fixed windows of ${window}`));
  const [perConnection, certificates, pageSize] = numbersIn(
    page.prose,
    /([\d,]+) requests a minute is up to ([\d,]+) certificates a minute at (\d+) per page/,
    where,
  );
  assert.equal(perConnection, RATE_LIMIT_PER_CONNECTION);
  assert.equal(pageSize, PAGE_LIMIT_MAX);
  assert.equal(certificates, RATE_LIMIT_PER_CONNECTION * PAGE_LIMIT_MAX);

  // The example headers.
  const headers = page.codeBlocks.map((block) => block.code).join("\n");
  assert.deepEqual(numbersIn(headers, /^X-RateLimit-Limit: (\d+)$/m, where), [
    RATE_LIMIT_PER_CONNECTION,
  ]);
  const [remaining] = numbersIn(
    headers,
    /^X-RateLimit-Remaining: (\d+)$/m,
    where,
  );
  assert.ok(remaining !== undefined && remaining < RATE_LIMIT_PER_CONNECTION);
  // One example of each, between 1 second and one window.
  for (const header of ["X-RateLimit-Reset", "Retry-After"]) {
    const [seconds] = numbersIn(
      headers,
      new RegExp(`^${header}: (\\d+)$`, "m"),
      where,
    );
    assert.ok(seconds !== undefined && seconds >= 1, `${header} is at least 1`);
    assert.ok(
      seconds <= RATE_LIMIT_WINDOW_SECONDS,
      `${header} is at most the window`,
    );
  }
});
