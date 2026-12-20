import {
  ConnectionHeaders,
  type CurrentPrincipal,
  OPENAPI_CACHE_CONTROL,
  RATE_LIMIT_PER_APP,
  RATE_LIMIT_PER_CONNECTION,
  SCOPE_NAMES,
  type Scope,
} from "@nawadi/api-contract";
import { REQUEST_ID_HEADER } from "@nawadi/api-contract/constants";
import type { Layer } from "effect";
import { Schema } from "effect";

import { type CoreBridge, isDatabaseUnavailable } from "./core-bridge.ts";
import {
  describeFailure,
  errorResponse,
  type Failure,
  schemaDetails,
  TransportFailure,
} from "./envelope.ts";
import { createHttpApi } from "./http-api.ts";
import type { LimitDecision, Limiter } from "./limiter.ts";
import { requestIdOf, standardHeaders } from "./mount.ts";
import type { AdmissionPorts } from "./ports.ts";
import type { RequestAudit, RequestContext } from "./request-context.ts";
import { findRoute } from "./transport-api.ts";

/**
 * The fields of the `api_request` line, and nothing else: an allowlist, so a
 * name, a date of birth, a diploma number, a token or a query string has no
 * way in.
 */
export interface RequestLogFields {
  request_id: string;
  method: string;
  operation?: string;
  status?: number;
  /** The error code of a refusal. */
  code?: string;
  /** Why a token was refused. */
  token_refusal?: string;
  client_id?: string;
  app_id?: string;
  connection_id?: string;
  location_id?: string;
  item_count?: number;
  duration_ms?: number;
  /** Which limit answered 429. */
  rate_limit_scope?: "app" | "connection";
  /** Requests left on the per-connection limit. */
  rate_limit_remaining?: number;
}

export type LogEntry =
  | ({ readonly event: "api_request" } & RequestLogFields)
  | ({
      readonly event: "api_internal_error";
      readonly request_id: string;
      readonly operation?: string;
    } & ReturnType<typeof describeFailure>)
  | ({
      readonly event: "api_touch_failed";
      readonly request_id: string;
      readonly connection_id: string;
    } & ReturnType<typeof describeFailure>);

export type ApiLog = (entry: LogEntry) => void;

export interface TransportOptions {
  readonly ports: AdmissionPorts;
  readonly limiter: Limiter;
  readonly core: Layer.Layer<CoreBridge>;
  readonly log: ApiLog;
  /** The API's host, such as `api.nationaalwatersportdiploma.nl`. */
  readonly apiHost: string;
  /** Development only: accept requests on any host. */
  readonly anyHost: boolean;
  readonly now?: () => number;
}

export interface RequestOptions {
  /** Runs a task after the response is sent: Next's `after()`. */
  readonly defer: (task: () => Promise<void>) => void;
}

export interface Transport {
  readonly handleRequest: (
    request: Request,
    options: RequestOptions,
  ) => Promise<Response>;
  readonly dispose: () => Promise<void>;
}

const decodeConnectionHeaders = Schema.decodeUnknownResult(ConnectionHeaders);

/** The host a request arrived on, lower case, without a port. */
function hostOf(request: Request): string {
  const host = request.headers.get("host") ?? new URL(request.url).host;
  return host.toLowerCase().replace(/:\d+$/, "");
}

/** Effective scopes: in the token, and on the connection, and in the app's current ceiling. */
export function effectiveScopes(
  token: ReadonlyArray<string>,
  connection: ReadonlyArray<string>,
  app: ReadonlyArray<string>,
): ReadonlyArray<Scope> {
  return SCOPE_NAMES.filter(
    (scope) =>
      token.includes(scope) &&
      connection.includes(scope) &&
      app.includes(scope),
  );
}

function limitHeaders(decision: LimitDecision): Record<string, string> {
  return {
    "X-RateLimit-Limit": String(decision.limit),
    "X-RateLimit-Remaining": String(decision.remaining),
    "X-RateLimit-Reset": String(decision.resetAfterSeconds),
  };
}

const refuse = (failure: Failure): never => {
  throw new TransportFailure(failure);
};

/**
 * The transport: admission in the order of `ERROR_PRECEDENCE`, then HttpApi.
 *
 * 1. host, route (404), and the public OpenAPI document;
 * 2. the token (401);
 * 3. the per-app rate limit (429);
 * 4. the connection header (400), then the connection (401 for an inactive
 *    app, 403 otherwise);
 * 5. the per-connection rate limit (429);
 * 6. HttpApi: bearer, scope gate (403), decoding (400), handler;
 * 7. the log line and, deferred, the connection touch.
 *
 * The switch (`API_V1_ENABLED`) is checked by the mount before this package
 * is loaded.
 */
export function createTransport(options: TransportOptions): Transport {
  const { ports, limiter, log } = options;
  const now = options.now ?? Date.now;
  const httpApi = createHttpApi(options.core);

  async function handleRequest(
    request: Request,
    { defer }: RequestOptions,
  ): Promise<Response> {
    const started = now();
    const requestId = requestIdOf(request);
    const fields: RequestLogFields = {
      request_id: requestId,
      method: request.method,
    };
    const audit: RequestAudit = {};
    let rateLimit: Record<string, string> = {};
    let touch: string | undefined;

    const respondToDefect = (error: unknown): Response => {
      audit.code = "internal_error";
      log({
        event: "api_internal_error",
        request_id: requestId,
        ...(fields.operation ? { operation: fields.operation } : {}),
        ...describeFailure(error),
      });
      return errorResponse({ code: "internal_error" }, requestId);
    };

    let response: Response;
    let cacheControl: string | undefined;
    try {
      // 1. Host and route. A request on another host is not ours to answer.
      if (!options.anyHost && hostOf(request) !== options.apiHost)
        refuse({ code: "not_found" });
      const url = new URL(request.url);
      const route = findRoute(request.method, url.pathname);
      if (route === undefined) refuse({ code: "not_found" });
      fields.operation = route?.operation;

      if (route?.secured === false) {
        // The public document: no token, no connection, cacheable.
        response = await httpApi.handle(request, {
          requestId,
          principal: undefined,
          connection: undefined,
          audit,
          respondToDefect,
        });
        if (response.ok) cacheControl = OPENAPI_CACHE_CONTROL;
      } else {
        // 2. The token. Its signature is checked without a database call.
        const authorization = request.headers.get("authorization");
        // One or more spaces after the scheme (RFC 6750 §2.1, `1*SP`).
        if (authorization === null || !/^Bearer +\S/i.test(authorization)) {
          fields.token_refusal = "missing_token";
          refuse({ code: "unauthorized" });
        }
        // Reading the keys can reach the database, rarely: once per key-set
        // lifetime, or for a key id the cached set does not know. A read that
        // fails or does not finish is our outage, not a bad token: 503.
        const principal = await ports
          .resolvePrincipal(request)
          .catch((error: unknown) => {
            if (isDatabaseUnavailable(error))
              refuse({ code: "service_unavailable" });
            throw error;
          });
        if (principal.status === "unavailable")
          return refuse({ code: "service_unavailable" });
        if (principal.status !== "authenticated") {
          fields.token_refusal = principal.reason;
          return refuse({ code: "unauthorized" });
        }
        fields.client_id = principal.clientId;

        // 3. Per app, so a wrong connection id cannot reach the database
        // without a limit.
        const perApp = await limiter.consume(
          `app:${principal.clientId}`,
          RATE_LIMIT_PER_APP,
        );
        if (!perApp.allowed) {
          fields.rate_limit_scope = "app";
          refuse({
            code: "rate_limited",
            headers: { "Retry-After": String(perApp.resetAfterSeconds) },
          });
        }

        // 4. The connection header, then the connection.
        const header = decodeConnectionHeaders({
          "nwd-connection": request.headers.get("nwd-connection") ?? undefined,
        });
        if (header._tag === "Failure")
          refuse({
            code: "validation_failed",
            details: schemaDetails("header", header.failure.issue),
          });
        const connectionId = request.headers.get("nwd-connection") as string;
        fields.connection_id = connectionId;
        const resolution = await ports
          .resolveConnection({ connectionId, clientId: principal.clientId })
          .catch((error: unknown) => {
            if (isDatabaseUnavailable(error))
              refuse({ code: "service_unavailable" });
            throw error;
          });
        if (resolution.status === "app_inactive")
          refuse({ code: "unauthorized" });
        if (resolution.status !== "active")
          return refuse({ code: "connection_inactive" });
        const { connection } = resolution;
        fields.app_id = connection.appId;
        fields.location_id = connection.location.id;
        touch = connection.connectionId;

        // 5. Per connection; these are the limit headers the caller sees.
        const perConnection = await limiter.consume(
          `connection:${connection.connectionId}`,
          RATE_LIMIT_PER_CONNECTION,
        );
        rateLimit = limitHeaders(perConnection);
        fields.rate_limit_remaining = perConnection.remaining;
        if (!perConnection.allowed) {
          fields.rate_limit_scope = "connection";
          refuse({
            code: "rate_limited",
            headers: {
              "Retry-After": String(perConnection.resetAfterSeconds),
            },
          });
        }

        // 6. HttpApi: the scope gate, decoding and the handler.
        const current: CurrentPrincipal["Service"] = {
          appId: connection.appId,
          connectionId: connection.connectionId,
          locationId: connection.location.id,
          scopes: effectiveScopes(
            principal.scopes,
            connection.scopes,
            connection.appScopes,
          ),
        };
        const context: RequestContext["Service"] = {
          requestId,
          principal: current,
          connection: {
            location: {
              id: connection.location.id,
              handle: connection.location.handle,
              name:
                connection.location.name?.trim() || connection.location.handle,
            },
            connectedAt: connection.connectedAt,
          },
          audit,
          respondToDefect,
        };
        response = await httpApi.handle(request, context);
        // Effect rejects undecodable or overlong path parameters before
        // the endpoint middleware runs. A real lookup miss already has an
        // audit code and a JSON envelope from that middleware.
        if (
          route?.operation === "getCurriculum" &&
          response.status === 404 &&
          audit.code === undefined
        ) {
          refuse({
            code: "validation_failed",
            details: [{ path: "path.id", message: "Expected a UUID" }],
          });
        }
      }
    } catch (error) {
      if (error instanceof TransportFailure) {
        audit.code = error.failure.code;
        response = errorResponse(error.failure, requestId);
      } else response = respondToDefect(error);
    }

    // 7. Headers, the log line and the deferred touch.
    const headers = new Headers(response.headers);
    for (const [name, value] of standardHeaders(requestId))
      headers.set(name, value);
    for (const [name, value] of Object.entries(rateLimit))
      headers.set(name, value);
    if (cacheControl !== undefined) {
      headers.set("Cache-Control", cacheControl);
      // A shared cache serves this response to later callers, so it carries
      // no request id: not the caller's own, and not one made for it.
      headers.delete(REQUEST_ID_HEADER);
    }
    const final = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });

    fields.status = final.status;
    if (audit.code !== undefined) fields.code = audit.code;
    if (audit.itemCount !== undefined) fields.item_count = audit.itemCount;
    fields.duration_ms = Math.round(now() - started);
    log({ event: "api_request", ...fields });

    if (touch !== undefined) {
      const connectionId = touch;
      defer(() =>
        ports.touchConnection(connectionId).catch((error: unknown) => {
          log({
            event: "api_touch_failed",
            request_id: requestId,
            connection_id: connectionId,
            ...describeFailure(error),
          });
        }),
      );
    }
    return final;
  }

  return {
    handleRequest,
    dispose: async () => {
      await httpApi.dispose();
      await limiter.dispose();
    },
  };
}
