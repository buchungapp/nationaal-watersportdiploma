import assert from "node:assert/strict";
import test from "node:test";

import { Effect, Layer } from "effect";
import { RateLimiter } from "effect/persistence";

import { createLimiter, LIMITER_PREFIX, redisStoreLayer } from "./limiter.ts";

/** A store whose every call is answered by `answer`. */
function fakeStore(
  answer: () => Effect.Effect<
    readonly [number, number],
    RateLimiter.RateLimiterError
  >,
) {
  return Layer.succeed(
    RateLimiter.RateLimiterStore,
    RateLimiter.RateLimiterStore.of({
      fixedWindow: answer,
      tokenBucket: () => Effect.die("unused"),
      adaptiveConsume: () => Effect.die("unused"),
      adaptiveFeedback: () => Effect.die("unused"),
    }),
  );
}

test("a fixed window: the limit, then refusals with the time to the window's end", async () => {
  const limiter = await createLimiter({
    primary: RateLimiter.layerStoreMemory,
    log: () => assert.fail("not degraded"),
  });
  try {
    for (let i = 1; i <= 3; i++) {
      const decision = await limiter.consume("connection:x", 3);
      assert.deepEqual(
        { allowed: decision.allowed, remaining: decision.remaining },
        { allowed: true, remaining: 3 - i },
      );
      assert.ok(
        decision.resetAfterSeconds >= 1 && decision.resetAfterSeconds <= 60,
      );
    }
    const refused = await limiter.consume("connection:x", 3);
    assert.equal(refused.allowed, false);
    assert.equal(refused.remaining, 0);
    assert.ok(
      refused.resetAfterSeconds >= 1 && refused.resetAfterSeconds <= 60,
    );
    // Keys count separately.
    assert.equal((await limiter.consume("connection:y", 3)).allowed, true);
  } finally {
    await limiter.dispose();
  }
});

test("a store that does not answer within the timeout falls back to this instance's counter", async () => {
  const logs: Array<string> = [];
  let now = 0;
  const limiter = await createLimiter({
    primary: fakeStore(() => Effect.never),
    log: (event, fields) => logs.push(`${event}:${fields.reason}`),
    timeout: "20 millis",
    now: () => now,
  });
  try {
    const started = Date.now();
    const first = await limiter.consume("app:a", 2);
    assert.ok(Date.now() - started < 1000);
    assert.equal(first.allowed, true);
    assert.equal((await limiter.consume("app:a", 2)).allowed, true);
    // The fallback still limits within this instance.
    assert.equal((await limiter.consume("app:a", 2)).allowed, false);
    // Logged once per minute, not per request.
    assert.deepEqual(logs, ["limiter_degraded:timeout"]);
    now += 60_000;
    await limiter.consume("app:b", 2);
    assert.deepEqual(logs, [
      "limiter_degraded:timeout",
      "limiter_degraded:timeout",
    ]);
  } finally {
    await limiter.dispose();
  }
});

test("a store error falls back too, and a working store is used again at once", async () => {
  const logs: Array<string> = [];
  let failing = true;
  const limiter = await createLimiter({
    primary: fakeStore(() =>
      failing
        ? Effect.fail(
            new RateLimiter.RateLimiterError({
              reason: new RateLimiter.RateLimitStoreError({ message: "down" }),
            }),
          )
        : Effect.succeed([1, 30_000] as const),
    ),
    log: (event, fields) => logs.push(`${event}:${fields.reason}`),
  });
  try {
    assert.equal((await limiter.consume("app:a", 5)).allowed, true);
    assert.deepEqual(logs, ["limiter_degraded:store_error"]);
    failing = false;
    const decision = await limiter.consume("app:a", 5);
    assert.deepEqual(decision, {
      allowed: true,
      limit: 5,
      remaining: 4,
      resetAfterSeconds: 30,
    });
  } finally {
    await limiter.dispose();
  }
});

test("the Redis store sends its commands through the client, under the api-v1 prefix", async () => {
  const sent: Array<Array<string>> = [];
  const client = {
    call: async (command: string, ...args: Array<string>) => {
      sent.push([command, ...args]);
      if (command === "SCRIPT") return "sha1";
      // EVALSHA of the fixed-window script: [count, ttl in ms].
      return [1, 60_000];
    },
  };
  const limiter = await createLimiter({
    primary: redisStoreLayer(client),
    log: () => assert.fail("not degraded"),
  });
  try {
    const decision = await limiter.consume("connection:abc", 60);
    assert.deepEqual(decision, {
      allowed: true,
      limit: 60,
      remaining: 59,
      resetAfterSeconds: 60,
    });
    const evalsha = sent.find(([command]) => command === "EVALSHA");
    assert.ok(
      evalsha?.some((arg) => arg.startsWith(`${LIMITER_PREFIX}connection`)),
    );
  } finally {
    await limiter.dispose();
  }
});

test("a Redis client that rejects degrades instead of failing the request", async () => {
  const logs: Array<string> = [];
  const limiter = await createLimiter({
    primary: redisStoreLayer({
      call: async () => {
        throw new Error("Connection is closed.");
      },
    }),
    log: (event, fields) => logs.push(`${event}:${fields.reason}`),
  });
  try {
    assert.equal((await limiter.consume("connection:abc", 60)).allowed, true);
    assert.deepEqual(logs, ["limiter_degraded:store_error"]);
  } finally {
    await limiter.dispose();
  }
});
