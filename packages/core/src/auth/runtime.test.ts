import assert from "node:assert";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import { schema as s } from "@nawadi/db";
import { eq } from "drizzle-orm";
import { useQuery, withTestTransaction } from "../contexts/index.ts";
import { getBetterAuth } from "./runtime.ts";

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
