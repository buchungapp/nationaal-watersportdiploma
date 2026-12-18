// Runs the transport against the database (PGURI), with the real core
// bridge and fakes only for the token and connection ports.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import {
  CertificatePage,
  CertificateWithHolder,
  filterHash,
} from "@nawadi/api-contract";
import { withTestTransaction } from "@nawadi/core";
import { Schema } from "effect";

import { coreBridgeLayer } from "./core-bridge.ts";
import type { ResolvedConnection } from "./ports.ts";
import { seedCertificates as seed } from "./test-database.ts";
import {
  BOTH_SCOPES,
  createHarness,
  disposeHarnesses,
} from "./test-harness.ts";

after(disposeHarnesses);

function connection(
  connectionId: string,
  location: { id: string; handle: string },
): ResolvedConnection {
  return {
    connectionId,
    appId: "7c8d9e0f-1a2b-4c3d-8e5f-60718293a4b5",
    location: { ...location, name: null },
    scopes: BOTH_SCOPES,
    appScopes: BOTH_SCOPES,
    connectedAt: "2026-04-01T08:00:00.000000Z",
  };
}

test("a location never sees another location's certificates, page after page", () =>
  withTestTransaction(async () => {
    const { locationA, locationB, certificates } = await seed();
    const connectionA = randomUUID();
    const connectionB = randomUUID();
    const records = new Map<string, ResolvedConnection>([
      [
        connectionA,
        connection(connectionA, { id: locationA, handle: "api-school-a" }),
      ],
      [
        connectionB,
        connection(connectionB, { id: locationB, handle: "api-school-b" }),
      ],
    ]);
    const harness = await createHarness({
      core: coreBridgeLayer,
      ports: {
        resolveConnection: async ({ connectionId }) => {
          const record = records.get(connectionId);
          return record
            ? { status: "active", connection: record }
            : { status: "connection_inactive" };
        },
      },
    });

    async function readAll(connectionId: string) {
      const items: Array<typeof CertificateWithHolder.Type> = [];
      let cursor: string | null = null;
      do {
        const response = await harness.request(
          `/v1/certificates?limit=2${cursor ? `&cursor=${cursor}` : ""}`,
          { connection: connectionId },
        );
        assert.equal(response.status, 200, await response.clone().text());
        const page = Schema.decodeUnknownSync(CertificatePage)(
          await response.json(),
        );
        for (const item of page.items)
          items.push(Schema.decodeUnknownSync(CertificateWithHolder)(item));
        cursor = page.nextCursor;
      } while (cursor !== null);
      return items;
    }

    const seenByA = await readAll(connectionA);
    assert.deepEqual(
      seenByA.map((item) => item.number),
      ["APIA000001", "APIA000002", "APIA000003"],
    );
    assert.ok(seenByA.every((item) => item.location.id === locationA));
    assert.equal(seenByA[0]?.holder.firstName, "Sanne");

    const seenByB = await readAll(connectionB);
    assert.deepEqual(
      seenByB.map((item) => item.id),
      certificates.filter((c) => c.locationId === locationB).map((c) => c.id),
    );

    // A query string cannot name a location: it is an unknown parameter.
    const named = await harness.request(
      `/v1/certificates?locationId=${locationB}`,
      { connection: connectionA },
    );
    assert.equal(named.status, 400);

    // A well-formed cursor with a date that does not exist is refused like
    // any other bad cursor, before core (which would throw on it).
    const impossible = Buffer.from(
      JSON.stringify({
        v: 1,
        issuedAt: "2026-02-31T09:30:00.000000Z",
        id: randomUUID(),
        f: filterHash({}),
      }),
    ).toString("base64url");
    const refused = await harness.request(
      `/v1/certificates?cursor=${impossible}`,
      { connection: connectionA },
    );
    assert.equal(refused.status, 400, await refused.clone().text());
    assert.equal(
      ((await refused.json()) as { error?: { code?: string } }).error?.code,
      "validation_failed",
    );
  }));
