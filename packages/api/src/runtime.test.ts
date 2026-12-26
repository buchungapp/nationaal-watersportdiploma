import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server, type Socket } from "node:net";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Duration } from "effect";

import { createLimiter, LIMITER_TIMEOUT, redisStoreLayer } from "./limiter.ts";
import type { AdmissionPorts } from "./ports.ts";
import {
  API_HOST,
  buildTransport,
  createRedisClient,
  REDIS_CONNECT_TIMEOUT_MS,
} from "./runtime.ts";
import { BOTH_SCOPES } from "./test-harness.ts";

/**
 * A stand-in for Redis that speaks just enough of RESP for ioredis and the
 * rate limiter, and records every `EVALSHA` (one per counted request).
 */
function fakeRedis() {
  const counted: Array<string> = [];
  const sockets = new Set<Socket>();
  let readyAfter = 0;
  let loading = false;
  let swallow = false;
  let server: Server | undefined;

  const reply = (socket: Socket, command: Array<string>) => {
    const name = command[0]?.toUpperCase();
    if (name === "INFO") {
      const info = `# Server\r\nredis_version:7.2.0\r\nloading:${loading ? 1 : 0}\r\nloading_eta_seconds:1\r\n`;
      setTimeout(
        () => socket.write(`$${Buffer.byteLength(info)}\r\n${info}\r\n`),
        readyAfter,
      );
    } else if (name === "SCRIPT") {
      const sha = "0".repeat(40);
      socket.write(`$${sha.length}\r\n${sha}\r\n`);
    } else if (name === "EVALSHA") {
      counted.push(command[3] ?? "");
      if (swallow) {
        swallow = false;
        socket.destroy();
        return;
      }
      // One token used, the window ends in a minute.
      socket.write("*2\r\n$1\r\n1\r\n:60000\r\n");
    } else socket.write("+OK\r\n");
  };

  /** Parses whole RESP arrays of bulk strings off the front of `buffer`. */
  const parse = (buffer: string): [Array<Array<string>>, string] => {
    const commands: Array<Array<string>> = [];
    let rest = buffer;
    for (;;) {
      const match = /^\*(\d+)\r\n/.exec(rest);
      if (!match) break;
      let offset = match[0].length;
      const parts: Array<string> = [];
      for (let index = 0; index < Number(match[1]); index++) {
        const header = /^\$(\d+)\r\n/.exec(rest.slice(offset));
        if (!header) return [commands, rest];
        const start = offset + header[0].length;
        const end = start + Number(header[1]);
        if (rest.length < end + 2) return [commands, rest];
        parts.push(rest.slice(start, end));
        offset = end + 2;
      }
      commands.push(parts);
      rest = rest.slice(offset);
    }
    return [commands, rest];
  };

  const listen = async () => {
    server = createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.on("error", () => {});
      let buffer = "";
      socket.on("data", (data) => {
        const [commands, rest] = parse(buffer + data.toString("latin1"));
        buffer = rest;
        for (const command of commands) reply(socket, command);
      });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    return address.port;
  };

  /** Drops every open connection; the server keeps listening. */
  const drop = () => {
    for (const socket of sockets) socket.destroy();
  };

  const stop = async () => {
    drop();
    const closing = server;
    server = undefined;
    if (closing) await new Promise((resolve) => closing.close(resolve));
  };

  return {
    counted,
    listen,
    drop,
    stop,
    /** Answers the ready check of later connections after `ms`. */
    delayReady: (ms: number) => {
      readyAfter = ms;
    },
    /** Answers every ready check: still loading the data set. */
    stayLoading: () => {
      loading = true;
    },
    /** Leaves the next `EVALSHA` unanswered and drops its connection. */
    swallowNext: () => {
      swallow = true;
    },
  };
}

/** Waits until `ready` holds, checking every 10 ms, for at most two seconds. */
async function until(ready: () => boolean) {
  for (let waited = 0; !ready(); waited += 10) {
    assert.ok(waited < 2000, "timed out");
    await sleep(10);
  }
}

/** A limiter on a client of the fake Redis, connected and with its script loaded. */
async function setup() {
  const redis = fakeRedis();
  const port = await redis.listen();
  const client = createRedisClient(`redis://127.0.0.1:${port}`);
  await client.connect();
  const degraded: Array<string> = [];
  const limiter = await createLimiter({
    primary: redisStoreLayer(client),
    log: (_event, fields) => degraded.push(fields.reason),
  });
  const dispose = async () => {
    await limiter.dispose();
    client.disconnect();
    await redis.stop();
  };
  try {
    assert.equal((await limiter.consume("connection:setup", 60)).allowed, true);
    assert.equal(redis.counted.length, 1);
  } catch (error) {
    // An open client or server keeps the process alive, so the run would hang
    // instead of fail.
    await dispose();
    throw error;
  }
  return { redis, client, limiter, degraded, dispose };
}

test("a request counted in memory while Redis reconnects is not counted again once it is back", async () => {
  const { redis, client, limiter, degraded, dispose } = await setup();
  try {
    // The reconnect's ready check is answered well after the limiter gives
    // up. That check is a command too, so it gets longer than the usual limit.
    const limiterTimeout = Duration.toMillis(LIMITER_TIMEOUT);
    client.options.commandTimeout = 5 * limiterTimeout;
    redis.delayReady(2 * limiterTimeout);
    redis.drop();
    await until(() => client.status !== "ready");
    assert.equal((await limiter.consume("connection:a", 60)).allowed, true);
    // Refused at once, not left waiting for the connection.
    assert.deepEqual(degraded, ["store_error"]);

    await until(() => client.status === "ready");
    await sleep(100);
    assert.equal(redis.counted.length, 1);
  } finally {
    await dispose();
  }
});

test("a command in flight when the connection drops is not sent again", async () => {
  const { redis, client, limiter, dispose } = await setup();
  try {
    redis.swallowNext();
    await limiter.consume("connection:b", 60);
    assert.equal(redis.counted.length, 2);

    await until(() => client.status === "ready");
    await sleep(100);
    assert.equal(redis.counted.length, 2);
  } finally {
    await dispose();
  }
});

test("a Redis that never becomes ready holds the transport back for the connect deadline only, then requests are counted in memory", async () => {
  const redis = fakeRedis();
  const port = await redis.listen();
  redis.stayLoading();
  const connectionId = "4f1b2c3d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
  const ports: AdmissionPorts = {
    resolvePrincipal: async () => ({
      status: "authenticated",
      clientId: "client",
      scopes: BOTH_SCOPES,
    }),
    resolveConnection: async () => ({
      status: "active",
      connection: {
        connectionId,
        appId: "7c8d9e0f-1a2b-4c3d-8e5f-60718293a4b5",
        location: {
          id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
          handle: "school",
          name: null,
        },
        scopes: BOTH_SCOPES,
        appScopes: BOTH_SCOPES,
        connectedAt: "2026-04-01T08:00:00.000000Z",
      },
    }),
    touchConnection: async () => {},
  };
  const started = performance.now();
  const building = buildTransport(ports, {
    redisUrl: `redis://127.0.0.1:${port}`,
    anyHost: false,
  });
  let transport: Awaited<typeof building> | undefined;
  try {
    // The test's own deadline, so that a transport that waits for Redis
    // without a bound fails here instead of hanging the run. 500 ms is the
    // margin the assertion below allows. The signal's timer does not keep
    // the process alive.
    const giveUp = AbortSignal.timeout(REDIS_CONNECT_TIMEOUT_MS + 500);
    transport = await Promise.race([
      building,
      new Promise<undefined>((resolve) => {
        giveUp.addEventListener("abort", () => resolve(undefined));
      }),
    ]);
    const waited = performance.now() - started;
    assert.ok(
      transport,
      `the transport was still waiting for Redis after ${waited} ms`,
    );
    assert.ok(waited < REDIS_CONNECT_TIMEOUT_MS + 500, `waited ${waited} ms`);
    const built = transport;
    const request = (path: string, headers: Record<string, string> = {}) =>
      built.handleRequest(
        new Request(`https://${API_HOST}${path}`, {
          headers: { host: API_HOST, ...headers },
        }),
        { defer: () => {} },
      );
    assert.equal((await request("/v1/openapi.json")).status, 200);
    const counted = await request("/v1/connection", {
      authorization: "Bearer token",
      "nwd-connection": connectionId,
    });
    assert.equal(counted.status, 200, await counted.clone().text());
    assert.ok(counted.headers.get("X-RateLimit-Remaining"));
    assert.equal(redis.counted.length, 0);
  } finally {
    // Stopping the server ends a connect still in progress, so a transport
    // that was still waiting is built now and disposed of as well.
    await redis.stop();
    await (transport ?? (await building.catch(() => undefined)))?.dispose();
  }
});
