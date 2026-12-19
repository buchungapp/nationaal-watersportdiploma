import assert from "node:assert/strict";
import { test } from "node:test";

import { Context, Schema } from "effect";
import { HttpApi } from "effect/http-api";

import { NwdApi } from "./Api.ts";
import {
  CertificatePage,
  CertificateWithHolder,
  CertificateWithoutHolder,
  Connection,
  ConnectionHeaders,
  type CursorPayload,
  decodeCursor,
  encodeCursor,
  filterHash,
  ListCertificatesQuery,
  normalizeInstant,
} from "./schemas.ts";
import {
  certificateId,
  certificateWithHolder,
  certificateWithoutHolder,
  connection,
  connectionId,
} from "./test-fixtures.ts";

// Decode the query the way HttpApiBuilder does: raw query-string values,
// a repeated key as an array, and the API's query parse options.
const queryOptions = Context.getUnsafe(
  NwdApi.annotations,
  HttpApi.QueryParseOptions,
);
const decodeQuery = Schema.decodeUnknownSync(
  Schema.toCodecArrayFromSingle(ListCertificatesQuery),
  queryOptions,
);

test("normalizeInstant keeps microseconds and converts offsets to UTC", () => {
  assert.equal(
    normalizeInstant("2026-05-01T11:30:00+02:00"),
    "2026-05-01T09:30:00.000000Z",
  );
  assert.equal(
    normalizeInstant("2026-05-01T09:30:00.123456Z"),
    "2026-05-01T09:30:00.123456Z",
  );
  assert.equal(
    normalizeInstant("2026-01-01T00:30:00.5-01:00"),
    "2026-01-01T01:30:00.500000Z",
  );
  assert.equal(
    normalizeInstant("2026-01-01T00:30:00+01:00"),
    "2025-12-31T23:30:00.000000Z",
  );
  // The first century is not read as the twentieth.
  assert.equal(
    normalizeInstant("0050-06-01T00:00:00Z"),
    "0050-06-01T00:00:00.000000Z",
  );
  assert.equal(
    normalizeInstant("0001-01-01T00:00:00Z"),
    "0001-01-01T00:00:00.000000Z",
  );
  for (const bad of [
    "0000-12-31T23:59:59Z",
    "2026-05-01",
    "2026-05-01T09:30:00",
    "2026-05-01T09:30Z",
    "2026-05-01 09:30:00Z",
    "2026-02-30T00:00:00Z",
    "2026-05-01T24:00:00Z",
    "2026-05-01T09:60:00Z",
    "2026-05-01T09:30:60Z",
    "2026-05-01T09:30:00.1234567Z",
    "2026-05-01T09:30:00+24:00",
    "2026-05-01T09:30:00+0200",
    "",
  ])
    assert.equal(normalizeInstant(bad), undefined, bad);
});

test("the certificates query applies defaults and bounds", () => {
  assert.deepEqual(decodeQuery({}), { limit: 20 });
  assert.deepEqual(decodeQuery({ limit: "1" }), { limit: 1 });
  assert.deepEqual(decodeQuery({ limit: "100" }), { limit: 100 });
  for (const limit of ["0", "101", "-1", "1.5", "abc", "", ["1", "2"]])
    assert.throws(() => decodeQuery({ limit }), `limit ${String(limit)}`);
  assert.deepEqual(
    decodeQuery({
      issuedAfter: "2026-05-01T11:30:00+02:00",
      issuedBefore: "2026-06-01T00:00:00.000001Z",
    }),
    {
      limit: 20,
      issuedAfter: "2026-05-01T09:30:00.000000Z",
      issuedBefore: "2026-06-01T00:00:00.000001Z",
    },
  );
  for (const issuedAfter of ["2026-05-01", "yesterday", "2026-05-01T09:30:00"])
    assert.throws(() => decodeQuery({ issuedAfter }), issuedAfter);
  assert.throws(() => decodeQuery({ unknown: "1" }), "unknown parameter");
});

const payload = (filters: Parameters<typeof filterHash>[0]): CursorPayload => ({
  v: 1,
  issuedAt: "2026-05-01T09:30:00.123456Z",
  id: certificateId,
  f: filterHash(filters),
});

test("a cursor round-trips with all six fractional digits", () => {
  const cursor = encodeCursor(payload({}));
  assert.match(cursor, /^[A-Za-z0-9_-]+$/);
  assert.ok(cursor.length < 200);
  assert.deepEqual(decodeCursor(cursor), payload({}));
  assert.deepEqual(decodeQuery({ cursor }).cursor, payload({}));
});

test("a bad cursor is refused", () => {
  const json = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  for (const cursor of [
    "",
    "not a cursor",
    "a".repeat(4097),
    json({ ...payload({}), v: 2 }),
    json({ ...payload({}), issuedAt: "2026-05-01T09:30:00.123Z" }),
    json({ ...payload({}), id: "x" }),
    json("text"),
    Buffer.from("{").toString("base64url"),
  ]) {
    assert.equal(decodeCursor(cursor), undefined, cursor.slice(0, 40));
    assert.throws(() => decodeQuery({ cursor }), cursor.slice(0, 40));
  }
});

test("a cursor is bound to its filters in canonical form", () => {
  const issuedAfter = "2026-05-01T09:30:00.000000Z";
  const cursor = encodeCursor(payload({ issuedAfter }));
  // The same instant written with another offset is the same filter.
  assert.ok(
    decodeQuery({ cursor, issuedAfter: "2026-05-01T11:30:00+02:00" }).cursor,
  );
  // A different limit is allowed: it is not a filter.
  assert.ok(decodeQuery({ cursor, issuedAfter, limit: "5" }).cursor);
  assert.throws(() => decodeQuery({ cursor }), /other filters/);
  assert.throws(
    () => decodeQuery({ cursor, issuedAfter, issuedBefore: issuedAfter }),
    /other filters/,
  );
  // Bounds are not interchangeable.
  assert.notEqual(
    filterHash({ issuedAfter }),
    filterHash({ issuedBefore: issuedAfter }),
  );
});

test("the connection header is a required uuid", () => {
  const decode = Schema.decodeUnknownSync(ConnectionHeaders);
  assert.deepEqual(decode({ "nwd-connection": connectionId }), {
    "nwd-connection": connectionId,
  });
  for (const headers of [
    {},
    { "nwd-connection": "" },
    { "nwd-connection": "42" },
  ])
    assert.throws(() => decode(headers));
});

test("both certificate variants round-trip", () => {
  for (const [schema, value] of [
    [CertificateWithHolder, certificateWithHolder],
    [CertificateWithoutHolder, certificateWithoutHolder],
  ] as const) {
    const options = { onExcessProperty: "error" } as const;
    const decoded = Schema.decodeUnknownSync(schema, options)(value);
    assert.deepEqual(decoded, value);
    assert.deepEqual(Schema.encodeUnknownSync(schema, options)(decoded), value);
  }
  const page = { items: [certificateWithoutHolder], nextCursor: null };
  assert.deepEqual(Schema.decodeUnknownSync(CertificatePage)(page), page);
  assert.deepEqual(
    Schema.decodeUnknownSync(Connection)(connection),
    connection,
  );
});

test("the lean variant has no holder data and no number", () => {
  const strict = { onExcessProperty: "error" } as const;
  assert.throws(() =>
    Schema.decodeUnknownSync(
      CertificateWithoutHolder,
      strict,
    )(certificateWithHolder),
  );
  for (const field of [
    "firstName",
    "lastNamePrefix",
    "lastName",
    "dateOfBirth",
  ])
    assert.throws(
      () =>
        Schema.decodeUnknownSync(
          CertificateWithoutHolder,
          strict,
        )({
          ...certificateWithoutHolder,
          holder: {
            id: certificateWithoutHolder.holder.id,
            [field]: null,
          },
        }),
      field,
    );
  // Encoding the lean variant drops holder data that is present by mistake.
  const encoded = Schema.encodeUnknownSync(CertificateWithoutHolder)(
    certificateWithHolder,
  );
  assert.deepEqual(encoded, certificateWithoutHolder);
  // The full variant needs every holder field and the number.
  assert.throws(() =>
    Schema.decodeUnknownSync(CertificateWithHolder)(certificateWithoutHolder),
  );
});

test("certificate fields are checked", () => {
  const decode = Schema.decodeUnknownSync(CertificateWithHolder);
  const invalid: Array<Record<string, unknown>> = [
    { issuedAt: "2026-05-01T09:30:00Z" },
    { issuedAt: "2026-05-01T09:30:00.123456+02:00" },
    { title: "" },
    { number: "AB12" },
    { categories: undefined },
    { categories: null },
    { categories: [{ type: null, handle: "zee", title: "" }] },
    { categories: [{ handle: "zee", title: "Zee" }] },
    {
      categories: [
        {
          type: { handle: "vaarwater", title: "" },
          handle: "zee",
          title: "Zee",
        },
      ],
    },
    { degree: { handle: "basis", title: "Basis", rank: 1.5 } },
    { location: { id: "x", handle: "a", name: "A" } },
    { holder: { ...certificateWithHolder.holder, lastName: "" } },
    { holder: { ...certificateWithHolder.holder, dateOfBirth: "09-03-2014" } },
  ];
  for (const change of invalid)
    assert.throws(
      () => decode({ ...certificateWithHolder, ...change }),
      JSON.stringify(change),
    );
  assert.deepEqual(
    decode({ ...certificateWithHolder, categories: [] }).categories,
    [],
  );
  const withoutType = { type: null, handle: "zee", title: "Zee" };
  assert.deepEqual(
    decode({ ...certificateWithHolder, categories: [withoutType] }).categories,
    [withoutType],
  );
  const nullable = decode({
    ...certificateWithHolder,
    holder: {
      ...certificateWithHolder.holder,
      lastNamePrefix: null,
      lastName: null,
      dateOfBirth: null,
    },
  });
  assert.equal(nullable.holder.lastName, null);
});
