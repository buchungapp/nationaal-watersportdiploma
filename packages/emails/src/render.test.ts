import assert from "node:assert";
import test from "node:test";
import { renderOtpCodeEmail } from "./render.ts";

test("renderOtpCodeEmail renders the code in subject, html and text", async () => {
  const email = await renderOtpCodeEmail({
    otp: "123456",
    expiresInMinutes: 5,
  });

  assert.strictEqual(email.subject, "Je NWD-pincode: 123456");
  assert.match(email.html, /^<!DOCTYPE html/);
  assert.match(email.html, /<html[^>]*lang="nl"/);
  assert.match(email.html, />123456</);
  assert.match(email.html, /5 minuten geldig/);
  assert.match(email.text, /123456/);
  assert.match(email.text, /5 minuten geldig/);
  assert.doesNotMatch(email.text, /</);
});

test("the login email has one logo, no links and a complete text alternative", async () => {
  const { html, text } = await renderOtpCodeEmail({
    otp: "012345",
    expiresInMinutes: 1,
  });
  assert.doesNotMatch(html, /<a\b|href=/i);
  assert.deepStrictEqual(html.match(/src="[^"]+"/g), [
    'src="https://www.nationaalwatersportdiploma.nl/email/logo.png"',
  ]);
  assert.match(html, /alt="NWD"/);
  assert.strictEqual(
    text,
    `JE EENMALIGE PINCODE

012345

Vul deze code in om in te loggen.
De code is 1 minuut geldig.

Deel je code met niemand.
Heb je deze code niet aangevraagd?
Dan kun je deze e-mail negeren.

Nationaal
Watersportdiploma`,
  );
});
