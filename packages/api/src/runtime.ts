import { API_ORIGIN } from "@nawadi/api-contract";
import { Duration, Effect, Layer } from "effect";
import { RateLimiter } from "effect/persistence";
import { Redis } from "ioredis";

import { coreBridgeLayer } from "./core-bridge.ts";
import {
  createLimiter,
  LIMITER_TIMEOUT,
  type LimiterLog,
  redisStoreLayer,
} from "./limiter.ts";
import type { ApiRuntime } from "./mount.ts";
import { type ApiLog, createTransport, type Transport } from "./pipeline.ts";
import type { AdmissionPorts } from "./ports.ts";

/** The API's host, from the contract's origin. */
export const API_HOST = new URL(API_ORIGIN).host;

export interface ApiConfiguration {
  /** `REDIS_URL`: the Redis the app already requires. */
  readonly redisUrl: string | undefined;
  /**
   * `API_V1_ANY_HOST=1`: development only, accept requests on any host. Never
   * honoured on Vercel's production environment.
   */
  readonly anyHost: boolean;
}

export function readConfiguration(
  environment: Readonly<Record<string, string | undefined>>,
): ApiConfiguration {
  const anyHost =
    (environment.API_V1_ANY_HOST === "1" ||
      environment.API_V1_ANY_HOST === "true") &&
    environment.VERCEL_ENV !== "production";
  return { redisUrl: environment.REDIS_URL || undefined, anyHost };
}

/**
 * One JSON line per event on standard output, which Vercel collects. The
 * entries are built from allowlisted fields only (see `RequestLogFields`).
 */
export const consoleLog: ApiLog = (entry) => {
  const line = JSON.stringify({ component: "api-v1", ...entry });
  if (entry.event === "api_request") console.info(line);
  else console.error(line);
};

const limiterLog: LimiterLog = (event, fields) => {
  console.warn(JSON.stringify({ component: "api-v1", event, ...fields }));
};

/** A store that always fails: without `REDIS_URL` every request runs degraded and says so. */
const unavailableStore = Layer.succeed(
  RateLimiter.RateLimiterStore,
  RateLimiter.RateLimiterStore.of({
    fixedWindow: () =>
      Effect.fail(
        new RateLimiter.RateLimiterError({
          reason: new RateLimiter.RateLimitStoreError({
            message: "REDIS_URL is not set",
          }),
        }),
      ),
    tokenBucket: () => Effect.die("unused"),
    adaptiveConsume: () => Effect.die("unused"),
    adaptiveFeedback: () => Effect.die("unused"),
  }),
);

/**
 * Connecting is a few round trips (TCP, TLS, the ready check), each a few
 * milliseconds to a Redis in the same region; one second means it is not
 * there. A new instance waits at most this long, the ready check included,
 * before its first request is counted in memory instead.
 */
export const REDIS_CONNECT_TIMEOUT_MS = 1000;

/**
 * The transport owns one long-lived Redis client per process. Every command
 * is bounded (`commandTimeout`, and the limiter's own timeout) and sent at
 * most once: while the connection is down a command is refused at once
 * instead of queued, and a command in flight when the connection drops is
 * not sent again after the reconnect. The limiter has already counted that
 * request in memory; a replay would count it again in Redis. Core's Redis
 * context is scoped to one job and is not used here.
 */
export function createRedisClient(url: string): Redis {
  const client = new Redis(url, {
    lazyConnect: true,
    connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
    commandTimeout: Duration.toMillis(LIMITER_TIMEOUT),
    enableOfflineQueue: false,
    autoResendUnfulfilledCommands: false,
    connectionName: "nwd-api-v1",
  });
  // Connection errors surface as failed commands, which the limiter turns
  // into `limiter_degraded`. Without a listener ioredis would print every
  // reconnect attempt.
  client.on("error", () => {});
  return client;
}

/** Resolves once `client` is ready, has failed to connect, or the deadline passed. */
async function waitForReady(client: Redis): Promise<void> {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      client.connect().catch(() => {}),
      new Promise<void>((resolve) => {
        deadline = setTimeout(resolve, REDIS_CONNECT_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(deadline);
  }
}

export async function buildTransport(
  ports: AdmissionPorts,
  configuration: ApiConfiguration,
): Promise<Transport> {
  const redis =
    configuration.redisUrl === undefined
      ? undefined
      : createRedisClient(configuration.redisUrl);
  // Commands are refused until the connection is ready, so the first request
  // waits for it, for at most `REDIS_CONNECT_TIMEOUT_MS` in all. ioredis's
  // `connectTimeout` ends once the socket is open, and a server still
  // loading its data answers the ready check with `loading:1` for as long as
  // that takes. When Redis is not ready in time, requests are counted in
  // memory and the client keeps connecting in the background.
  if (redis !== undefined) await waitForReady(redis);
  const limiter = await createLimiter({
    primary: redis === undefined ? unavailableStore : redisStoreLayer(redis),
    log: limiterLog,
  });
  const transport = createTransport({
    ports,
    limiter,
    core: coreBridgeLayer,
    log: consoleLog,
    apiHost: API_HOST,
    anyHost: configuration.anyHost,
  });
  return {
    handleRequest: transport.handleRequest,
    dispose: async () => {
      await transport.dispose();
      redis?.disconnect();
    },
  };
}

// One transport per process, kept across Next's development reloads.
const key = Symbol.for("@nawadi/api/transport");
const globals = globalThis as typeof globalThis & {
  [key]?: Promise<Transport>;
};

/**
 * The runtime the mount loads. The first call builds the transport with the
 * ports and environment it is given; later calls reuse it. The web app
 * passes `admissionPorts()`.
 */
export function createApiRuntime(options: {
  readonly ports: AdmissionPorts;
  readonly environment: Readonly<Record<string, string | undefined>>;
}): ApiRuntime {
  return {
    handleRequest: async (request, requestOptions) => {
      if (globals[key] === undefined)
        globals[key] = buildTransport(
          options.ports,
          readConfiguration(options.environment),
        ).catch((error: unknown) => {
          // Not cached: the next request tries again.
          globals[key] = undefined;
          throw error;
        });
      return (await globals[key]).handleRequest(request, requestOptions);
    },
  };
}
