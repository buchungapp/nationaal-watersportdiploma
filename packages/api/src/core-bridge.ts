import type { ServiceUnavailable } from "@nawadi/api-contract";
import { Api, Certificate, withTransaction } from "@nawadi/core";
import { context as otelContext } from "@opentelemetry/api";
import { suppressTracing } from "@opentelemetry/core";
import { Context, Effect, Layer } from "effect";

import { apiError } from "./envelope.ts";
import { RequestContext } from "./request-context.ts";

export type ListIssuedInput = Parameters<typeof Certificate.listIssued>[0];
async function listIssued(input: ListIssuedInput) {
  // Withdrawal removes completion rows and hides the certificate atomically.
  // Read the authorized page and its awards from the same snapshot.
  return withTransaction(
    async () => {
      const page = await Certificate.listIssued(input);
      return { ...page, items: await Api.Catalogue.withModules(page.items) };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
export type IssuedPage = Awaited<ReturnType<typeof listIssued>>;

/**
 * The handlers' only way into core. Each call runs a promise from core inside
 * `Effect.tryPromise` and classifies what it throws: an unreachable database
 * is 503 `service_unavailable`; anything else is a defect (500).
 */
export class CoreBridge extends Context.Service<
  CoreBridge,
  {
    readonly listPrograms: (
      input: Parameters<typeof Api.Catalogue.listPrograms>[0],
    ) => Effect.Effect<
      Awaited<ReturnType<typeof Api.Catalogue.listPrograms>>,
      ServiceUnavailable,
      RequestContext
    >;
    readonly listCurricula: (
      ids: readonly string[],
    ) => Effect.Effect<
      Awaited<ReturnType<typeof Api.Catalogue.listCurricula>>,
      ServiceUnavailable,
      RequestContext
    >;
    readonly getCurriculum: (
      id: string,
    ) => Effect.Effect<
      Awaited<ReturnType<typeof Api.Catalogue.getCurriculum>>,
      ServiceUnavailable,
      RequestContext
    >;
    readonly listIssued: (
      input: ListIssuedInput,
    ) => Effect.Effect<IssuedPage, ServiceUnavailable, RequestContext>;
  }
>()("@nawadi/api/CoreBridge") {}

/** Node system errors of a connection that could not be made or was lost. */
const UNREACHABLE_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "EPIPE",
]);

/**
 * PostgreSQL states that mean the database is not there for us right now:
 * class 08 (connection exception), a cancelled statement (a statement
 * timeout: the database did not answer in time), admin or crash shutdown,
 * cannot connect now, too many connections.
 * https://www.postgresql.org/docs/current/errcodes-appendix.html
 */
const isUnavailableState = (code: string) =>
  code.startsWith("08") ||
  code === "57014" ||
  code === "57P01" ||
  code === "57P02" ||
  code === "57P03" ||
  code === "53300";

/**
 * Messages `pg` uses for a pool that cannot get or keep a connection; these
 * errors carry no code. Read only to classify, never logged.
 */
const UNREACHABLE_MESSAGES = [
  "timeout exceeded when trying to connect",
  "Connection terminated",
];

/** True when an error, or one of its causes, says the database is unreachable. */
export function isDatabaseUnavailable(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current instanceof Error; depth++) {
    const code = (current as { code?: unknown }).code;
    if (
      typeof code === "string" &&
      (UNREACHABLE_CODES.has(code) || isUnavailableState(code))
    )
      return true;
    if (
      UNREACHABLE_MESSAGES.some(
        (text) => current instanceof Error && current.message.includes(text),
      )
    )
      return true;
    current = current.cause;
  }
  return false;
}

/**
 * Runs a core job without tracing. The web app's OpenTelemetry setup records
 * every query's parameter values on its spans (`enhancedDatabaseReporting`)
 * and core records each query's input as span attributes. Neither is a place
 * for this API's request data, so its database work is not traced; the
 * `api_request` log line records the duration instead.
 */
export function untraced<A>(job: () => Promise<A>): Promise<A> {
  return otelContext.with(suppressTracing(otelContext.active()), job);
}

/**
 * Runs a promise from core: an unreachable database fails with 503, any
 * other thrown error becomes a defect, which the envelope answers with 500
 * and logs without its message.
 */
export const runCore = <A>(
  job: () => Promise<A>,
): Effect.Effect<A, ServiceUnavailable, RequestContext> =>
  Effect.gen(function* () {
    const { requestId } = yield* RequestContext;
    return yield* Effect.tryPromise({
      try: () => untraced(job),
      catch: (error) => {
        if (isDatabaseUnavailable(error))
          return apiError({ code: "service_unavailable" }, requestId);
        throw error;
      },
    });
  });

export const coreBridgeLayer = Layer.succeed(
  CoreBridge,
  CoreBridge.of({
    listPrograms: (input) => runCore(() => Api.Catalogue.listPrograms(input)),
    listCurricula: (ids) => runCore(() => Api.Catalogue.listCurricula(ids)),
    getCurriculum: (id) => runCore(() => Api.Catalogue.getCurriculum(id)),
    listIssued: (input) => runCore(() => listIssued(input)),
  }),
);
