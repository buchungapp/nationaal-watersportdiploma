// The rule for an app's redirect addresses, without a database. That the
// provider library agrees with it is in flow.test.ts.

import assert from "node:assert";
import { test } from "node:test";
import {
  isLocalDevelopmentRedirect,
  type RedirectUriProblem,
  redirectUriProblem,
} from "./redirect-uri.ts";

const cases: Array<[string, RedirectUriProblem | null]> = [
  // https on a real host.
  ["https://app.partner.nl/cb", null],
  ["https://app.partner.nl:8443/nwd/callback?tenant=a", null],
  // Plain http on exactly localhost or 127.0.0.1, any port and path.
  ["http://localhost:3000/callback", null],
  ["http://localhost/cb", null],
  ["http://127.0.0.1:8080/cb", null],
  // https on a loopback host: the library refuses it for web clients.
  ["https://localhost/cb", "https_loopback"],
  ["https://localhost:3000/cb", "https_loopback"],
  ["https://localhost./cb", "https_loopback"],
  ["https://127.0.0.1/cb", "https_loopback"],
  ["https://127.4.5.6/cb", "https_loopback"],
  ["https://[::1]/cb", "https_loopback"],
  ["https://[::ffff:127.0.0.1]/cb", "https_loopback"],
  // Plain http anywhere else.
  ["http://[::1]/cb", "not_https"],
  ["http://localhost./cb", "not_https"],
  ["http://127.0.0.2/cb", "not_https"],
  ["http://example.com/cb", "not_https"],
  ["http://app.localhost/cb", "not_https"],
  // Another scheme.
  ["ftp://x/cb", "not_https"],
  ["com.partner.app:/cb", "not_https"],
  // Not an absolute URL, or with a fragment or credentials.
  ["not a url", "invalid"],
  ["/cb", "invalid"],
  ["", "invalid"],
  ["https://app.partner.nl/cb#x", "invalid"],
  ["https://app.partner.nl/cb#", "invalid"],
  ["http://localhost:3000/cb#x", "invalid"],
  ["https://user:pw@app.partner.nl/cb", "invalid"],
  ["https://user@app.partner.nl/cb", "invalid"],
  // An `error` parameter, also on an address that is otherwise accepted.
  ["https://app.partner.nl/cb?error=1", "error_parameter"],
  ["http://localhost:3000/cb?a=1&error", "error_parameter"],
];

test("redirectUriProblem accepts https and http on localhost, and names every refusal", () => {
  for (const [value, expected] of cases) {
    assert.strictEqual(redirectUriProblem(value), expected, value);
  }
});

test("isLocalDevelopmentRedirect allows plain http on exactly localhost and 127.0.0.1", () => {
  for (const value of [
    "http://localhost:3000/callback",
    "http://127.0.0.1:3000/callback",
  ]) {
    assert.strictEqual(isLocalDevelopmentRedirect(new URL(value)), true, value);
  }
  for (const value of [
    "https://localhost/cb",
    "http://localhost./cb",
    "http://[::1]/cb",
    "http://example.com/cb",
    "http://app.localhost/cb",
  ]) {
    assert.strictEqual(
      isLocalDevelopmentRedirect(new URL(value)),
      false,
      value,
    );
  }
});
