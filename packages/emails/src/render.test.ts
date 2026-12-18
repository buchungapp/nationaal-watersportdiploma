import assert from "node:assert";
import test from "node:test";
import { renderOtpCodeEmail } from "./render.ts";

test("renderOtpCodeEmail renders the code in subject, html and text", async () => {
  const email = await renderOtpCodeEmail({
    otp: "123456",
    expiresInMinutes: 5,
  });

  assert.strictEqual(email.subject, "Je NWD-inlogcode: 123456");
  assert.match(email.html, /^<!DOCTYPE html/);
  assert.match(email.html, /<html[^>]*lang="nl"/);
  assert.match(email.html, />123456</);
  assert.match(email.html, /5 minuten geldig/);
  assert.match(email.text, /123456/);
  assert.match(email.text, /5 minuten geldig/);
  assert.doesNotMatch(email.text, /</);
});
