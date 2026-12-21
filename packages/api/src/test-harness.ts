// Fakes and helpers for the tests. Not exported from the package.
import {
  API_ERRORS,
  type ErrorCode,
  SCOPE_CERTIFICATE_HOLDERS_READ,
  SCOPE_CERTIFICATES_READ,
} from "@nawadi/api-contract";
import { Layer, Schema } from "effect";
import { RateLimiter } from "effect/persistence";

import {
  CoreBridge,
  type IssuedPage,
  type ListIssuedInput,
  runCore,
} from "./core-bridge.ts";
import { createLimiter, type LimiterLog } from "./limiter.ts";
import {
  type ApiLog,
  createTransport,
  type LogEntry,
  type Transport,
} from "./pipeline.ts";
import type {
  AdmissionPorts,
  PrincipalResolution,
  ResolvedConnection,
} from "./ports.ts";
import { API_HOST } from "./runtime.ts";

export const BOTH_SCOPES = [
  SCOPE_CERTIFICATES_READ,
  SCOPE_CERTIFICATE_HOLDERS_READ,
] as const;

export const ids = {
  locationA: "9e8d7c6b-5a49-4382-a716-1504f3e2d1c0",
  locationB: "0f1e2d3c-4b5a-4968-8776-655443322110",
  connectionA: "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
  connectionB: "2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f60",
  connectionNoScope: "3e4f5a6b-7c8d-4e9f-8a1b-2c3d4e5f6071",
  connectionOtherApp: "4f5a6b7c-8d9e-4f0a-9b2c-3d4e5f607182",
  connectionRevoked: "5a6b7c8d-9e0f-4a1b-8c3d-4e5f60718293",
  connectionSuspendedApp: "6b7c8d9e-0f1a-4b2c-9d4e-5f60718293a4",
  appA: "7c8d9e0f-1a2b-4c3d-8e5f-60718293a4b5",
  appOther: "8d9e0f1a-2b3c-4d4e-9f60-718293a4b5c6",
  appSuspended: "9e0f1a2b-3c4d-4e5f-8071-8293a4b5c6d7",
  holder: "6a1d3e5f-7b9c-4d2e-8f1a-2b3c4d5e6f70",
};

/** Personal data the log must never carry. */
export const PERSONAL = {
  firstName: "Sanne",
  lastName: "Bergkamp",
  dateOfBirth: "2014-03-09",
  number: "AB12CD34EF",
};

export function certificate(
  id: string,
  locationId: string,
  issuedAt = "2026-05-01T09:30:00.123456Z",
): IssuedPage["items"][number] {
  return {
    id,
    issuedAt,
    curriculumId: "00000000-0000-4000-8000-000000000010",
    moduleIds: [],
    title: "Zwaardboot 1-mans Basis",
    location: { id: locationId, handle: "jachthaven", name: "Jachthaven" },
    course: { handle: "zwaardboot-1-mans", title: "Zwaardboot 1-mans" },
    discipline: { handle: "zwaardboot", title: "Zwaardboot" },
    gearType: { handle: "optimist", title: "Optimist" },
    degree: { handle: "basis", title: "Basis", rank: 1 },
    categories: [
      {
        type: { handle: "leeftijdscategorie", title: "Leeftijdscategorie" },
        handle: "jeugd",
        title: "Jeugd",
      },
      {
        type: { handle: "vaarwater", title: "Vaarwater" },
        handle: "zee",
        title: "Zee",
      },
    ],
    holder: {
      id: ids.holder,
      firstName: PERSONAL.firstName,
      lastNamePrefix: "van der",
      lastName: PERSONAL.lastName,
      dateOfBirth: PERSONAL.dateOfBirth,
    },
    number: PERSONAL.number,
  };
}

/** Tokens the fake principal port knows: the token text is the key. */
const TOKENS: Record<string, PrincipalResolution> = {
  "app-a": {
    status: "authenticated",
    clientId: "client-a",
    scopes: BOTH_SCOPES,
  },
  "app-a-narrow": {
    status: "authenticated",
    clientId: "client-a",
    scopes: [SCOPE_CERTIFICATES_READ],
  },
  "app-suspended": {
    status: "authenticated",
    clientId: "client-suspended",
    scopes: BOTH_SCOPES,
  },
  "user-token": { status: "refused", reason: "user_token" },
};

function connectionRecord(
  connectionId: string,
  locationId: string,
  scopes: ReadonlyArray<string>,
  appId = ids.appA,
): ResolvedConnection {
  return {
    connectionId,
    appId,
    location: {
      id: locationId,
      handle: `school-${locationId.slice(0, 4)}`,
      name: " ",
    },
    scopes,
    appScopes: BOTH_SCOPES,
    connectedAt: "2026-04-01T08:00:00.000000Z",
  };
}

const open: Array<Transport> = [];

/** Closes every harness's transport, so the limiter's sweep does not keep the test process alive. */
export async function disposeHarnesses(): Promise<void> {
  await Promise.all(open.splice(0).map((transport) => transport.dispose()));
}

export interface Harness {
  readonly transport: Transport;
  readonly logs: Array<LogEntry>;
  readonly limiterLogs: Array<string>;
  readonly touched: Array<string>;
  readonly coreCalls: Array<ListIssuedInput>;
  /** Calls to the connection port, in order. */
  readonly resolveCalls: Array<string>;
  /** Connections that are revoked from now on. */
  readonly revoked: Set<string>;
  /** Runs the deferred tasks, as Next's `after()` would after the response. */
  readonly flushDeferred: () => Promise<void>;
  readonly request: (
    path: string,
    options?: {
      readonly token?: string | null;
      readonly connection?: string | null;
      readonly host?: string;
      readonly method?: string;
      readonly headers?: Record<string, string>;
    },
  ) => Promise<Response>;
}

export async function createHarness(
  options: {
    /** Certificates in the fake core, by location. */
    readonly certificates?: ReadonlyArray<IssuedPage["items"][number]>;
    /** Replaces the fake core's listIssued. */
    readonly listIssued?: (input: ListIssuedInput) => Promise<IssuedPage>;
    /** Replaces the fake core bridge entirely (the database test passes the real one). */
    readonly core?: Layer.Layer<CoreBridge>;
    readonly ports?: Partial<AdmissionPorts>;
    readonly anyHost?: boolean;
    readonly log?: ApiLog;
  } = {},
): Promise<Harness> {
  const logs: Array<LogEntry> = [];
  const limiterLogs: Array<string> = [];
  const touched: Array<string> = [];
  const coreCalls: Array<ListIssuedInput> = [];
  const resolveCalls: Array<string> = [];
  const revoked = new Set<string>();
  const deferred: Array<() => Promise<void>> = [];

  const connections = new Map<string, ResolvedConnection>([
    [
      ids.connectionA,
      connectionRecord(ids.connectionA, ids.locationA, BOTH_SCOPES),
    ],
    [
      ids.connectionB,
      connectionRecord(ids.connectionB, ids.locationB, BOTH_SCOPES),
    ],
    [
      ids.connectionNoScope,
      connectionRecord(ids.connectionNoScope, ids.locationA, []),
    ],
    [
      ids.connectionOtherApp,
      connectionRecord(
        ids.connectionOtherApp,
        ids.locationA,
        BOTH_SCOPES,
        ids.appOther,
      ),
    ],
    [
      ids.connectionRevoked,
      connectionRecord(ids.connectionRevoked, ids.locationA, BOTH_SCOPES),
    ],
    [
      ids.connectionSuspendedApp,
      connectionRecord(
        ids.connectionSuspendedApp,
        ids.locationA,
        BOTH_SCOPES,
        ids.appSuspended,
      ),
    ],
  ]);
  revoked.add(ids.connectionRevoked);
  const clientOfApp: Record<string, string> = {
    [ids.appA]: "client-a",
    [ids.appOther]: "client-other",
    [ids.appSuspended]: "client-suspended",
  };

  const ports: AdmissionPorts = {
    resolvePrincipal: async (request) => {
      const token =
        request.headers.get("authorization")?.replace(/^Bearer +/i, "") ?? "";
      return TOKENS[token] ?? { status: "refused", reason: "invalid_token" };
    },
    resolveConnection: async ({ connectionId, clientId }) => {
      resolveCalls.push(connectionId);
      const record = connections.get(connectionId);
      if (record === undefined || clientOfApp[record.appId] !== clientId)
        return { status: "connection_inactive" };
      if (record.appId === ids.appSuspended) return { status: "app_inactive" };
      if (revoked.has(connectionId)) return { status: "connection_inactive" };
      return { status: "active", connection: record };
    },
    touchConnection: async (connectionId) => {
      touched.push(connectionId);
    },
    ...options.ports,
  };

  const certificates = options.certificates ?? [];
  const listIssued =
    options.listIssued ??
    (async (input: ListIssuedInput): Promise<IssuedPage> => {
      const matching = certificates.filter((item) =>
        input.locationIds.includes(item.location.id),
      );
      const start =
        input.after === undefined
          ? 0
          : matching.findIndex((item) => item.id === input.after?.id) + 1;
      const page = matching.slice(start, start + input.limit + 1);
      const items = page.slice(0, input.limit);
      const last = items.at(-1);
      return {
        items,
        nextAfter:
          page.length > input.limit && last
            ? { issuedAt: last.issuedAt, id: last.id }
            : null,
      };
    });
  const core =
    options.core ??
    Layer.succeed(
      CoreBridge,
      CoreBridge.of({
        listPrograms: () =>
          runCore(async () => ({ items: [], nextAfter: null })),
        listCurricula: () => runCore(async () => []),
        getCurriculum: () => runCore(async () => undefined),
        // The real classification, around a fake query.
        listIssued: (input) =>
          runCore(() => {
            coreCalls.push(input);
            return listIssued(input);
          }),
      }),
    );

  const limiterLog: LimiterLog = (event) => {
    limiterLogs.push(event);
  };
  const limiter = await createLimiter({
    primary: RateLimiter.layerStoreMemory,
    log: limiterLog,
  });
  const transport = createTransport({
    ports,
    limiter,
    core,
    log: options.log ?? ((entry) => logs.push(entry)),
    apiHost: API_HOST,
    anyHost: options.anyHost ?? false,
  });
  open.push(transport);

  return {
    transport,
    logs,
    limiterLogs,
    touched,
    coreCalls,
    resolveCalls,
    revoked,
    flushDeferred: async () => {
      for (const task of deferred.splice(0)) await task();
    },
    request: (path, requestOptions = {}) => {
      const headers = new Headers(requestOptions.headers);
      headers.set("host", requestOptions.host ?? API_HOST);
      const token =
        requestOptions.token === undefined ? "app-a" : requestOptions.token;
      if (token !== null) headers.set("authorization", `Bearer ${token}`);
      const connection =
        requestOptions.connection === undefined
          ? ids.connectionA
          : requestOptions.connection;
      if (connection !== null) headers.set("nwd-connection", connection);
      return transport.handleRequest(
        new Request(`https://${requestOptions.host ?? API_HOST}${path}`, {
          method: requestOptions.method ?? "GET",
          headers,
        }),
        { defer: (task) => deferred.push(task) },
      );
    },
  };
}

/** Reads an error response and checks it against the contract's schema for its code. */
export async function readError(response: Response) {
  const body = (await response.json()) as {
    error: {
      code: ErrorCode;
      message: string;
      docUrl: string;
      requestId: string;
      details?: Array<{ path: string; message: string }>;
    };
  };
  const ErrorClass = API_ERRORS.find((candidate) => {
    try {
      Schema.decodeUnknownSync(candidate as Schema.Decoder<unknown>)(body);
      return true;
    } catch {
      return false;
    }
  });
  if (ErrorClass === undefined)
    // Only the field names: the body may hold personal data.
    throw new Error(
      `Not a contract envelope (fields: ${typeof body === "object" && body !== null ? Object.keys(body).join(", ") : typeof body})`,
    );
  return body.error;
}
