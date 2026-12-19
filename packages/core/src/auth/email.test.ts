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
