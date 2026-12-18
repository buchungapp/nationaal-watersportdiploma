import {
  Cause,
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Result,
  Scope,
} from "effect";
import { RateLimiter, Redis } from "effect/persistence";

/**
 * Rate limit per connection: 60 requests a minute, fixed window. 6,000
 * certificates a minute; a large school issues about 1,000 a season.
 * Section 4 of the build spec.
 */
export const CONNECTION_LIMIT_PER_MINUTE = 60;

/**
 * Rate limit per app: 600 requests a minute, fixed window. Ten connections at
 * full rate at once; a nightly sync of 50 schools is about 500 requests. It
 * exists so requests with a wrong connection id cannot reach the database
 * without a limit. Section 4 of the build spec.
 */
export const APP_LIMIT_PER_MINUTE = 600;

/** Both limits count in windows of one minute. */
export const LIMIT_WINDOW = Duration.minutes(1);

/**
 * Every call to the store is bounded at 200 ms. Redis in the same region
 * answers in single milliseconds; 200 ms means it is down. Section 4.
 */
export const LIMITER_TIMEOUT = Duration.millis(200);

/** The Redis key prefix of this API's counters. */
export const LIMITER_PREFIX = "api-v1:";

export interface LimitDecision {
  readonly allowed: boolean;
  readonly limit: number;
  /** Requests left in the current window, never below 0. */
  readonly remaining: number;
  /** Whole seconds until the current window ends, at least 1. */
  readonly resetAfterSeconds: number;
}

export interface Limiter {
  readonly consume: (key: string, limit: number) => Promise<LimitDecision>;
  readonly dispose: () => Promise<void>;
}

export type LimiterLog = (
  event: "limiter_degraded",
  fields: { readonly reason: string },
) => void;

const seconds = (duration: Duration.Duration) =>
  Math.max(1, Math.ceil(Duration.toMillis(duration) / 1000));

const consumeWith =
  (limiter: RateLimiter.RateLimiter) =>
  (key: string, limit: number): Effect.Effect<LimitDecision, unknown> =>
    limiter
      .consume({
        key,
        limit,
        window: LIMIT_WINDOW,
        algorithm: "fixed-window",
        onExceeded: "fail",
      })
      .pipe(
        Effect.map(
          (result): LimitDecision => ({
            allowed: true,
            limit,
            remaining: Math.max(0, result.remaining),
            resetAfterSeconds: seconds(result.resetAfter),
          }),
        ),
        Effect.catchIf(
          (error) => error.reason._tag === "RateLimitExceeded",
          (error) =>
            Effect.succeed<LimitDecision>({
              allowed: false,
              limit,
              remaining: 0,
              resetAfterSeconds:
                error.reason._tag === "RateLimitExceeded"
                  ? seconds(error.reason.retryAfter)
                  : seconds(LIMIT_WINDOW),
            }),
        ),
      );

/**
 * A limiter over a primary store with a per-instance fallback. When the
 * primary fails or does not answer within {@link LIMITER_TIMEOUT}, the
 * request is counted in this instance's memory instead and
 * `limiter_degraded` is logged, at most once a minute. On serverless
 * instances that is close to no limit while Redis is down; v1 is read-only
 * and every caller is a registered app that can be suspended, so failing open
 * is the smaller harm. The alert on `limiter_degraded` makes it visible.
 */
export async function createLimiter(options: {
  /** The shared store, normally Redis. */
  readonly primary: Layer.Layer<RateLimiter.RateLimiterStore, unknown>;
  readonly log: LimiterLog;
  readonly timeout?: Duration.Input;
  readonly now?: () => number;
}): Promise<Limiter> {
  const scope = Effect.runSync(Scope.make());
  const build = (store: Layer.Layer<RateLimiter.RateLimiterStore, unknown>) =>
    Effect.runPromise(
      Layer.buildWithScope(
        RateLimiter.layer.pipe(Layer.provide(store)),
        scope,
      ).pipe(
        Effect.map((context) =>
          consumeWith(Context.get(context, RateLimiter.RateLimiter)),
        ),
      ),
    );
  const [primary, fallback] = await Promise.all([
    build(options.primary),
    build(RateLimiter.layerStoreMemory),
  ]);
  const timeout = options.timeout ?? LIMITER_TIMEOUT;
  const now = options.now ?? Date.now;
  let degradedLoggedAt = Number.NEGATIVE_INFINITY;

  return {
    consume: (key, limit) =>
      Effect.runPromise(
        primary(key, limit).pipe(
          Effect.timeout(timeout),
          Effect.catchCause((cause) =>
            Effect.suspend(() => {
              if (now() - degradedLoggedAt >= Duration.toMillis(LIMIT_WINDOW)) {
                degradedLoggedAt = now();
                options.log("limiter_degraded", {
                  reason: Result.match(Cause.findError(cause), {
                    onSuccess: (error) =>
                      Cause.isTimeoutError(error) ? "timeout" : "store_error",
                    onFailure: () => "store_error",
                  }),
                });
              }
              return fallback(key, limit);
            }),
          ),
        ),
      ),
    dispose: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  };
}

/** The part of an `ioredis` client the store uses. */
export interface RedisCommandClient {
  call(command: string, ...args: Array<string>): Promise<unknown>;
}

/**
 * Effect's Redis rate-limiter store on an existing client. The store only
 * sends commands (`SCRIPT LOAD`, `EVALSHA`); it never subscribes and never
 * reserves a connection, so both are refused.
 */
export const redisStoreLayer = (
  client: RedisCommandClient,
): Layer.Layer<RateLimiter.RateLimiterStore, unknown> =>
  RateLimiter.layerStoreRedis({ prefix: LIMITER_PREFIX }).pipe(
    Layer.provide(
      Layer.effect(
        Redis.Redis,
        Redis.make({
          send: <A>(command: string, ...args: ReadonlyArray<string>) =>
            Effect.tryPromise({
              try: () => client.call(command, ...args) as Promise<A>,
              catch: (cause) => new Redis.RedisError({ cause }),
            }),
          subscribe: () =>
            Effect.fail(
              new Redis.RedisError({
                cause: "The API rate limiter does not subscribe",
              }),
            ),
          connect: Effect.fail(
            new Redis.RedisError({
              cause: "The API rate limiter does not reserve connections",
            }),
          ),
        }),
      ),
    ),
  );
