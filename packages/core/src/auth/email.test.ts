import assert from "node:assert";
import test, { mock } from "node:test";
import { AUTH_OTP_EMAIL_FAILED_EVENT, sendAuthOtpEmail } from "./email.ts";

const args = {
  email: "zeiler@example.com",
  otp: "482913",
  expiresInMinutes: 5,
};

function withEnv(values: Record<string, string | undefined>) {
  const previous = Object.fromEntries(
    Object.keys(values).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, values);
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
  }
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

function loggedFailures(calls: { arguments: unknown[] }[]) {
  return calls.map((call) => String(call.arguments[0]));
}

test("a provider error is logged once, with its code and status, without its message", async (t) => {
  const restore = withEnv({
    RESEND_API_KEY: "re_test_key",
    AUTH_EMAIL_FROM: "NWD <inloggen@example.com>",
  });
  t.after(restore);

  const fetchMock = mock.method(globalThis, "fetch", async () =>
    Response.json(
      {
        statusCode: 422,
        name: "validation_error",
        // Quotes what it was sent in a form a search-and-replace misses.
        message: `Invalid \`to\` field: ${args.email.toUpperCase()}, code ${args.otp.split("").join(" ")}`,
      },
      { status: 422 },
    ),
  );
  t.after(() => fetchMock.mock.restore());
  const error = mock.method(console, "error", () => {});
  t.after(() => error.mock.restore());

  // Does not throw: the code request still answers 200.
  assert.strictEqual(await sendAuthOtpEmail(args), false);

  const lines = loggedFailures(error.mock.calls);
  assert.strictEqual(lines.length, 1);
  const line = JSON.parse(lines[0] ?? "");
  assert.deepStrictEqual(line, {
    level: "error",
    event: AUTH_OTP_EMAIL_FAILED_EVENT,
    code: "validation_error",
    status: 422,
  });
});

/** Sends one code with the given settings and returns what the provider was sent. */
async function sentMessage(
  t: { after: (fn: () => void) => void },
  env: Record<string, string | undefined>,
) {
  const restore = withEnv({
    RESEND_API_KEY: "re_test_key",
    AUTH_EMAIL_FROM: "NWD <inloggen@example.com>",
    ...env,
  });
  t.after(restore);
  const fetchMock = mock.method(
    globalThis,
    "fetch",
    async (_input: unknown, _init?: RequestInit) =>
      Response.json({ id: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c" }),
  );
  t.after(() => fetchMock.mock.restore());

  assert.strictEqual(await sendAuthOtpEmail(args), true);

  assert.strictEqual(fetchMock.mock.calls.length, 1);
  const init = fetchMock.mock.calls[0]?.arguments[1];
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

test("the reply address is sent when AUTH_EMAIL_REPLY_TO is set", async (t) => {
  const message = await sentMessage(t, {
    AUTH_EMAIL_REPLY_TO: "info@example.com",
  });

  assert.strictEqual(message.from, "NWD <inloggen@example.com>");
  assert.strictEqual(message.to, args.email);
  assert.strictEqual(message.reply_to, "info@example.com");
});

test("no reply address is sent when AUTH_EMAIL_REPLY_TO is unset or empty", async (t) => {
  for (const value of [undefined, ""]) {
    const message = await sentMessage(t, { AUTH_EMAIL_REPLY_TO: value });

    assert.ok(!("reply_to" in message), JSON.stringify(Object.keys(message)));
    assert.ok(!("replyTo" in message), JSON.stringify(Object.keys(message)));
  }
});

test("a missing mail key in production is logged with its message", async (t) => {
  const restore = withEnv({
    RESEND_API_KEY: undefined,
    NODE_ENV: "production",
  });
  t.after(restore);
  const error = mock.method(console, "error", () => {});
  t.after(() => error.mock.restore());

  assert.strictEqual(await sendAuthOtpEmail(args), false);

  const lines = loggedFailures(error.mock.calls);
  assert.strictEqual(lines.length, 1);
  assert.deepStrictEqual(JSON.parse(lines[0] ?? ""), {
    level: "error",
    event: AUTH_OTP_EMAIL_FAILED_EVENT,
    code: "configuration",
    message: "RESEND_API_KEY is not configured",
  });
});

test("a network failure is logged by class only", async (t) => {
  const restore = withEnv({
    RESEND_API_KEY: "re_test_key",
    AUTH_EMAIL_FROM: "NWD <inloggen@example.com>",
  });
  t.after(restore);
  const fetchMock = mock.method(globalThis, "fetch", async () => {
    throw new TypeError(`fetch failed for ${args.email}`);
  });
  t.after(() => fetchMock.mock.restore());
  const error = mock.method(console, "error", () => {});
  t.after(() => error.mock.restore());

  assert.strictEqual(await sendAuthOtpEmail(args), false);

  const lines = loggedFailures(error.mock.calls);
  assert.strictEqual(lines.length, 1);
  assert.ok(!lines[0]?.includes(args.email), lines[0]);
  assert.strictEqual(
    JSON.parse(lines[0] ?? "").event,
    AUTH_OTP_EMAIL_FAILED_EVENT,
  );
});
