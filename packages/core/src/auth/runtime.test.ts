import assert from "node:assert";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import { createDatabase, schema as s } from "@nawadi/db";
import { betterAuth } from "better-auth/minimal";
import { eq, sql } from "drizzle-orm";
import { useQuery, withTestTransaction } from "../contexts/index.ts";
import { otpCooldownKey } from "./otp-cooldown.ts";
import {
  createBetterAuthOptions,
  getBetterAuth,
  resolveAuthBaseUrl,
  resolveAuthSecret,
  resolveTrustedAuthOrigins,
} from "./runtime.ts";

// Test-only values; the runtime reads them when an instance is created.
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.BETTER_AUTH_SECRET ??= "test-secret-for-the-auth-runtime-tests";
delete process.env.RESEND_API_KEY;

test("getBetterAuth returns one instance per database handle", () =>
  withTestTransaction(async () => {
    assert.strictEqual(getBetterAuth(), getBetterAuth());
  }));

test("signing in with a code creates both user rows with one id", () =>
  withTestTransaction(async () => {
    const email = `nieuw.${randomUUID()}@example.com`;
    const auth = getBetterAuth();

    // Without RESEND_API_KEY outside production the code goes to the log.
    const info = mock.method(console, "info", () => {});
    try {
      await auth.api.sendVerificationOTP({
        body: { email: email.toUpperCase(), type: "sign-in" },
      });
    } finally {
      info.mock.restore();
    }
    const logged = String(info.mock.calls.at(-1)?.arguments[0]);
    const otp = /: (\d{6})$/.exec(logged)?.[1];
    assert.ok(otp, `no login code in the log line: ${logged}`);

    const result = await auth.api.signInEmailOTP({ body: { email, otp } });
    assert.ok(result.token);

    const query = useQuery();
    const [betterAuthUser] = await query
      .select()
      .from(s.betterAuthUser)
      .where(eq(s.betterAuthUser.email, email));
    assert.ok(betterAuthUser);
    assert.strictEqual(result.user.id, betterAuthUser.id);

    const publicUsers = await query
      .select()
      .from(s.user)
      .where(eq(s.user.authUserId, betterAuthUser.id));
    assert.deepStrictEqual(
      publicUsers.map(({ authUserId, email, displayName }) => ({
        authUserId,
        email,
        displayName,
      })),
      [{ authUserId: betterAuthUser.id, email, displayName: null }],
    );

    const session = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${result.token}` }),
    });
    // No bearer plugin: a session token in a header is not a session.
    assert.strictEqual(session, null);
  }));

test("three wrong codes invalidate the code", () =>
  withTestTransaction(async () => {
    const email = `fout.${randomUUID()}@example.com`;
    const auth = getBetterAuth();

    const info = mock.method(console, "info", () => {});
    try {
      await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    } finally {
      info.mock.restore();
    }

    const otp = /: (\d{6})$/.exec(
      String(info.mock.calls.at(-1)?.arguments[0]),
    )?.[1];
    assert.ok(otp);
    const wrong = otp === "000000" ? "111111" : "000000";

    for (let attempt = 1; attempt <= 3; attempt++) {
      await assert.rejects(
        auth.api.signInEmailOTP({ body: { email, otp: wrong } }),
      );
    }
    await assert.rejects(auth.api.signInEmailOTP({ body: { email, otp } }));
  }));

// Helpers for the HTTP handler, which is where the rate limiter runs.
const BASE = "http://localhost:3000/api/auth";

function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return getBetterAuth().handler(
    new Request(`${BASE}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        "x-forwarded-for": "203.0.113.7",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
}

/** Requests a code through the API and returns the code from the log. */
async function requestCode(email: string) {
  const info = mock.method(console, "info", () => {});
  try {
    await getBetterAuth().api.sendVerificationOTP({
      body: { email, type: "sign-in" },
    });
  } finally {
    info.mock.restore();
  }
  return info.mock.calls.map(
    (call) => /: (\d{6})$/.exec(String(call.arguments[0]))?.[1],
  );
}

/** Moves the last code request for this address `seconds` into the past. */
async function moveCooldownBack(email: string, seconds: number) {
  const moved = await useQuery()
    .update(s.betterAuthRateLimit)
    .set({
      lastRequest: sql`${s.betterAuthRateLimit.lastRequest} - ${seconds * 1000}`,
    })
    .where(eq(s.betterAuthRateLimit.key, otpCooldownKey(email)))
    .returning();
  assert.strictEqual(moved.length, 1);
}

/** The login codes mailed while `job` runs (the log, without a mail key). */
async function mailedCodes(job: () => Promise<unknown>) {
  const info = mock.method(console, "info", () => {});
  try {
    await job();
  } finally {
    info.mock.restore();
  }
  return info.mock.calls.flatMap((call) => {
    const otp = /: (\d{6})$/.exec(String(call.arguments[0]))?.[1];
    return otp ? [otp] : [];
  });
}

test("a second code request within a minute sends nothing and keeps the code", () =>
  withTestTransaction(async () => {
    const email = `wacht.${randomUUID()}@example.com`;

    const [first] = await requestCode(email);
    assert.ok(first);
    const second = await requestCode(email);
    assert.deepStrictEqual(second, [], "no second mail inside the cooldown");

    const result = await getBetterAuth().api.signInEmailOTP({
      body: { email, otp: first },
    });
    assert.ok(result.token);
  }));

test("after the cooldown a request re-sends the same code", () =>
  withTestTransaction(async () => {
    const email = `opnieuw.${randomUUID()}@example.com`;

    const [first] = await requestCode(email);
    assert.ok(first);
    await moveCooldownBack(email, 61);
    const [second] = await requestCode(email);
    assert.strictEqual(second, first);

    const result = await getBetterAuth().api.signInEmailOTP({
      body: { email, otp: first },
    });
    assert.ok(result.token);
  }));

test("four wrong attempts and then a new request inside the minute send nothing", () =>
  withTestTransaction(async () => {
    const email = `uitgeput.${randomUUID()}@example.com`;
    const auth = getBetterAuth();

    const codeRows = () =>
      useQuery()
        .select({ id: s.betterAuthVerification.id })
        .from(s.betterAuthVerification)
        .where(eq(s.betterAuthVerification.identifier, `sign-in-otp-${email}`));

    const [otp] = await requestCode(email);
    assert.ok(otp);
    assert.strictEqual((await codeRows()).length, 1, "the mailed code");
    const wrong = otp === "000000" ? "111111" : "000000";
    // Three wrong guesses, then the attempt that finds the code used up.
    for (let attempt = 1; attempt <= 4; attempt++) {
      await assert.rejects(
        auth.api.signInEmailOTP({ body: { email, otp: wrong } }),
      );
    }
    assert.deepStrictEqual(await codeRows(), [], "the used-up code is gone");

    const sent = await mailedCodes(() =>
      auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } }),
    );
    assert.deepStrictEqual(sent, [], "no new code inside the minute");
    // Nor was a code created that could be guessed without a mail.
    assert.deepStrictEqual(await codeRows(), [], "no code without a mail");

    await moveCooldownBack(email, 61);
    const [fresh] = await requestCode(email);
    assert.ok(fresh, "a new code once the minute has passed");
  }));

test("logging in does not start a new minute for the next code", () =>
  withTestTransaction(async () => {
    const email = `gelukt.${randomUUID()}@example.com`;
    const auth = getBetterAuth();

    const [otp] = await requestCode(email);
    assert.ok(otp);
    assert.ok((await auth.api.signInEmailOTP({ body: { email, otp } })).token);

    assert.deepStrictEqual(await requestCode(email), []);
  }));

// Two instances on two connections and no surrounding transaction, as two
// simultaneous requests have. Inside one test transaction both requests would
// share one connection and run their statements one after the other. The rows
// this test writes are removed at the end.
test("of two simultaneous code requests one creates a code, and that code is mailed", async (t) => {
  const pgUri =
    process.env.PGURI ??
    "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
  const connections = [
    createDatabase({ connectionString: pgUri, max: 1 }),
    createDatabase({ connectionString: pgUri, max: 1 }),
  ] as const;
  const [query] = connections;
  const email = `tegelijk.${randomUUID()}@example.com`;
  const identifier = `sign-in-otp-${email}`;
  t.after(async () => {
    // The user row first: it refers to the login account.
    const users = await query
      .select({ id: s.betterAuthUser.id })
      .from(s.betterAuthUser)
      .where(eq(s.betterAuthUser.email, email));
    for (const { id } of users) {
      await query.delete(s.user).where(eq(s.user.authUserId, id));
    }
    await query
      .delete(s.betterAuthUser)
      .where(eq(s.betterAuthUser.email, email));
    await query
      .delete(s.betterAuthVerification)
      .where(eq(s.betterAuthVerification.identifier, identifier));
    await query
      .delete(s.betterAuthRateLimit)
      .where(eq(s.betterAuthRateLimit.key, otpCooldownKey(email)));
    for (const connection of connections) await connection.$client.end();
  });

  const auths = connections.map((connection) =>
    betterAuth(createBetterAuthOptions({ query: connection })),
  );
  const sent = await mailedCodes(() =>
    Promise.all(
      auths.map((auth) =>
        auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } }),
      ),
    ),
  );
  assert.strictEqual(sent.length, 1, "one mail");

  const codes = await query
    .select({ id: s.betterAuthVerification.id })
    .from(s.betterAuthVerification)
    .where(eq(s.betterAuthVerification.identifier, identifier));
  assert.strictEqual(codes.length, 1, "one code");

  const result = await auths[1]?.api.signInEmailOTP({
    body: { email, otp: sent[0] ?? "" },
  });
  assert.ok(result?.token, "the mailed code logs in");
});

test("a request the route refuses does not hold the address", () =>
  withTestTransaction(async () => {
    const email = `geweigerd.${randomUUID()}@example.com`;

    // An untrusted origin without a cookie passes Better Auth's router and
    // is refused by the route itself (its form check), after the hooks ran.
    const error = mock.method(console, "error", () => {});
    let status: number;
    try {
      const response = await post(
        "/email-otp/send-verification-otp",
        { email, type: "sign-in" },
        { origin: "https://elders.example", "x-forwarded-for": "203.0.113.21" },
      );
      status = response.status;
    } finally {
      error.mock.restore();
    }
    assert.strictEqual(status, 403);

    const [otp] = await requestCode(email);
    assert.ok(otp, "the next request sends the code");
  }));

test("with the OAuth provider on, a request its check refuses does not hold the address", () =>
  withTestTransaction(async () => {
    const email = `ongetekend.${randomUUID()}@example.com`;
    process.env.OAUTH_PROVIDER_ENABLED = "1";
    try {
      // The provider's before hook refuses a badly signed `oauth_query` by
      // throwing, before the route and without any after hook.
      const refused = await mailedCodes(async () => {
        const response = await post(
          "/email-otp/send-verification-otp",
          { email, type: "sign-in", oauth_query: "client_id=x&sig=nep" },
          { "x-forwarded-for": "203.0.113.31" },
        );
        assert.strictEqual(response.status, 400);
      });
      assert.deepStrictEqual(refused, [], "no mail for the refused request");

      const [otp] = await requestCode(email);
      assert.ok(otp, "the next request sends the code");
      // The cooldown itself still holds with the provider on.
      assert.deepStrictEqual(await requestCode(email), []);
    } finally {
      delete process.env.OAUTH_PROVIDER_ENABLED;
    }
  }));

test("a failed mail does not hold up the next request", () =>
  withTestTransaction(async () => {
    const email = `mislukt.${randomUUID()}@example.com`;
    const auth = getBetterAuth();

    // A mail key without a sender address: the send fails before any network.
    const previous = {
      RESEND_API_KEY: process.env.RESEND_API_KEY,
      AUTH_EMAIL_FROM: process.env.AUTH_EMAIL_FROM,
    };
    process.env.RESEND_API_KEY = "re_test_key";
    delete process.env.AUTH_EMAIL_FROM;
    const error = mock.method(console, "error", () => {});
    try {
      const response = await auth.api.sendVerificationOTP({
        body: { email, type: "sign-in" },
      });
      assert.deepStrictEqual(response, { success: true });
    } finally {
      error.mock.restore();
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    assert.strictEqual(error.mock.callCount(), 1, "the failure is logged");

    const [otp] = await requestCode(email);
    assert.ok(otp, "the retry sends the code");
    assert.ok((await auth.api.signInEmailOTP({ body: { email, otp } })).token);
  }));

test("ten code requests a minute per address, and submitting has its own limit", () =>
  withTestTransaction(async () => {
    const email = `school.${randomUUID()}@example.com`;
    const ip = `198.51.100.${Math.floor(Math.random() * 250) + 1}`;

    const info = mock.method(console, "info", () => {});
    const statuses: number[] = [];
    try {
      for (let i = 0; i < 11; i++) {
        const response = await post(
          "/email-otp/send-verification-otp",
          { email, type: "sign-in" },
          { "x-forwarded-for": ip },
        );
        statuses.push(response.status);
      }
    } finally {
      info.mock.restore();
    }
    assert.deepStrictEqual(statuses, [...Array(10).fill(200), 429]);
    // The cooldown: one mail for the ten accepted requests.
    assert.strictEqual(info.mock.callCount(), 1);

    const otp = /: (\d{6})$/.exec(
      String(info.mock.calls[0]?.arguments[0]),
    )?.[1];
    const signIn = await post(
      "/sign-in/email-otp",
      { email, otp },
      { "x-forwarded-for": ip },
    );
    assert.strictEqual(signIn.status, 200);
  }));

test("an old session is renewed, with a new cookie, by the browser's session request", () =>
  withTestTransaction(async () => {
    const email = `sessie.${randomUUID()}@example.com`;
    const [otp] = await requestCode(email);
    assert.ok(otp);

    const signIn = await post("/sign-in/email-otp", { email, otp });
    assert.strictEqual(signIn.status, 200);
    const cookie = signIn.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    assert.match(cookie, /session_token=/);

    // Two days old: past Better Auth's one-day `updateAge`.
    const query = useQuery();
    const twoDays = 2 * 24 * 60 * 60 * 1000;
    const [session] = await query
      .select()
      .from(s.betterAuthSession)
      .where(
        eq(
          s.betterAuthSession.userId,
          (
            await query
              .select({ id: s.betterAuthUser.id })
              .from(s.betterAuthUser)
              .where(eq(s.betterAuthUser.email, email))
          )[0]?.id ?? "",
        ),
      );
    assert.ok(session);
    const oldExpiresAt = new Date(session.expiresAt.getTime() - twoDays);
    await query
      .update(s.betterAuthSession)
      .set({
        expiresAt: oldExpiresAt,
        updatedAt: new Date(session.updatedAt.getTime() - twoDays),
      })
      .where(eq(s.betterAuthSession.id, session.id));

    // A server-side read (pages, the proxy) writes nothing.
    const serverRead = await getBetterAuth().api.getSession({
      headers: new Headers({ cookie }),
    });
    assert.ok(serverRead);
    assert.strictEqual(
      serverRead.session.expiresAt.getTime(),
      oldExpiresAt.getTime(),
    );

    // The browser's GET reports that a renewal is due...
    const get = await getBetterAuth().handler(
      new Request(`${BASE}/get-session`, { headers: { cookie } }),
    );
    const body = (await get.json()) as { needsRefresh?: boolean };
    assert.strictEqual(body.needsRefresh, true);

    // ...and its POST renews the session and sends a new cookie.
    const refresh = await post("/get-session", {}, { cookie });
    assert.strictEqual(refresh.status, 200);
    assert.ok(
      refresh.headers
        .getSetCookie()
        .some(
          (value) =>
            /session_token=/.test(value) && /Max-Age=2592000/.test(value),
        ),
      "the renewal sets the session cookie for another 30 days",
    );
    const [renewed] = await query
      .select()
      .from(s.betterAuthSession)
      .where(eq(s.betterAuthSession.id, session.id));
    assert.ok(renewed && renewed.expiresAt > session.expiresAt);
  }));

test("the base URL comes from BETTER_AUTH_URL, except on a Vercel preview", () => {
  const production = {
    VERCEL_ENV: "production",
    BETTER_AUTH_URL: "https://www.nwd.nl",
    VERCEL_URL: "nwd-abc123.vercel.app",
    VERCEL_BRANCH_URL: "nwd-git-main.vercel.app",
  };
  assert.strictEqual(resolveAuthBaseUrl(production), "https://www.nwd.nl");
  assert.deepStrictEqual(resolveTrustedAuthOrigins(production), [
    "https://www.nwd.nl",
  ]);
  assert.throws(() =>
    resolveAuthBaseUrl({ ...production, BETTER_AUTH_URL: undefined }),
  );

  const preview = {
    VERCEL_ENV: "preview",
    // Set for all environments by mistake: not used on a preview.
    BETTER_AUTH_URL: "https://www.nwd.nl",
    VERCEL_URL: "nwd-abc123.vercel.app",
    VERCEL_BRANCH_URL: "nwd-git-feature.vercel.app",
  };
  assert.strictEqual(
    resolveAuthBaseUrl(preview),
    "https://nwd-git-feature.vercel.app",
  );
  assert.deepStrictEqual(resolveTrustedAuthOrigins(preview), [
    "https://nwd-git-feature.vercel.app",
    "https://nwd-abc123.vercel.app",
  ]);
  assert.strictEqual(
    resolveAuthBaseUrl({
      VERCEL_ENV: "preview",
      VERCEL_URL: "nwd-x.vercel.app",
    }),
    "https://nwd-x.vercel.app",
  );
  assert.throws(() => resolveAuthBaseUrl({ VERCEL_ENV: "preview" }));

  const local = {
    BETTER_AUTH_URL: "http://localhost:3000",
    AUTH_TRUSTED_ORIGINS: "http://localhost:3001, http://127.0.0.1:3000",
  };
  assert.strictEqual(resolveAuthBaseUrl(local), "http://localhost:3000");
  assert.deepStrictEqual(resolveTrustedAuthOrigins(local), [
    "http://localhost:3000",
    "http://localhost:3001",
    "http://127.0.0.1:3000",
  ]);
  assert.throws(() => resolveAuthBaseUrl({}));
});

test("the auth secret must be set and must not be the published example", () => {
  assert.throws(() => resolveAuthSecret({}), /not configured/);
  assert.throws(
    () =>
      resolveAuthSecret({
        BETTER_AUTH_SECRET: `node -e "console.log(crypto.randomBytes(32).toString('base64url'))"`,
      }),
    /not configured/,
  );
  assert.strictEqual(
    resolveAuthSecret({ BETTER_AUTH_SECRET: "a-generated-secret" }),
    "a-generated-secret",
  );
});

test("session requests have a limit above the general one", () =>
  withTestTransaction(async () => {
    const statuses = new Set<number>();
    for (let i = 0; i < 101; i++) {
      const response = await getBetterAuth().handler(
        new Request(`${BASE}/get-session`, {
          headers: { "x-forwarded-for": "192.0.2.44" },
        }),
      );
      statuses.add(response.status);
    }
    assert.deepStrictEqual([...statuses], [200]);
  }));

test("a refused origin is logged without the address it was sent from", () =>
  withTestTransaction(async () => {
    const email = `herkomst.${randomUUID()}@example.com`;
    const referer = `https://evil.example/login/code?email=${email}`;
    const written: unknown[][] = [];
    const record = (...args: unknown[]) => {
      written.push(args);
    };
    const spies = [
      mock.method(console, "error", record),
      mock.method(console, "warn", record),
      mock.method(console, "info", record),
    ];
    let status: number;
    try {
      // A cookie makes Better Auth check the origin; without an origin
      // header it checks the referer, which is a full address.
      const response = await getBetterAuth().handler(
        new Request(`${BASE}/sign-out`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: "better-auth.session_token=x",
            referer,
            "x-forwarded-for": "203.0.113.9",
          },
          body: "{}",
        }),
      );
      status = response.status;
    } finally {
      for (const spy of spies) spy.mock.restore();
    }

    assert.strictEqual(status, 403);
    assert.ok(written.length > 0, "the refusal is logged");
    const text = JSON.stringify(written);
    assert.ok(!text.includes("evil.example"), text);
    assert.ok(!text.includes(email), text);
  }));
