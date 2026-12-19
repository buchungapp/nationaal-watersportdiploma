import assert from "node:assert/strict";
import test from "node:test";
import {
  assertDisposableDatabase,
  callbackMessage,
  callbackPage,
  readCallback,
} from "./oauth-test-client.ts";

const LOCAL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

test("fixtures refuse a database that is not confirmed disposable", () => {
  assert.throws(
    () => assertDisposableDatabase(LOCAL, {}),
    /OAUTH_TEST_FIXTURES=1/,
  );
  assert.throws(
    () => assertDisposableDatabase(LOCAL, { OAUTH_TEST_FIXTURES: "true" }),
    /OAUTH_TEST_FIXTURES=1/,
  );
});

test("fixtures refuse a database on another host, also when confirmed", () => {
  for (const uri of [
    "postgresql://postgres:secret@db.example.com:5432/postgres",
    "postgresql://postgres@10.0.0.5/postgres",
    "postgresql:///postgres?host=/var/run/postgresql",
    "not a uri",
  ]) {
    assert.throws(() =>
      assertDisposableDatabase(uri, { OAUTH_TEST_FIXTURES: "1" }),
    );
  }
});

test("fixtures accept a confirmed local database", () => {
  for (const uri of [
    LOCAL,
    "postgresql://postgres@localhost:5432/postgres",
    "postgresql://postgres@[::1]:5432/postgres",
  ]) {
    assert.doesNotThrow(() =>
      assertDisposableDatabase(uri, { OAUTH_TEST_FIXTURES: "1" }),
    );
  }
});

test("a code with another state is not used", () => {
  const outcome = readCallback(
    new URLSearchParams({ code: "c0de", state: "other" }),
    "mine",
  );
  assert.deepEqual(outcome, { kind: "state_mismatch" });
  assert.match(callbackMessage(outcome), /niet ingewisseld/);
});

test("a code with this client's state is used", () => {
  assert.deepEqual(
    readCallback(new URLSearchParams({ code: "c0de", state: "mine" }), "mine"),
    { kind: "code", code: "c0de" },
  );
});

test("the page says exchanged only when the token answer is 200", () => {
  const outcome = { kind: "code", code: "c0de" } as const;
  assert.equal(callbackMessage(outcome, 200), "Code ontvangen en ingewisseld.");
  assert.match(callbackMessage(outcome, 400), /mislukt \(status 400\)/);
});

test("the error parameter reaches the page as text", () => {
  const outcome = readCallback(
    new URLSearchParams({ error: "<script>x</script>", state: "mine" }),
    "mine",
  );
  const page = callbackPage(callbackMessage(outcome));
  assert.ok(!page.includes("<script>"));
  assert.ok(page.includes("&lt;script&gt;x&lt;/script&gt;"));
});
