// The consent sentence on the connect page must say what a grant gives: the
// certificates endpoint needs `certificates:read`, and
// `certificate_holders:read` only adds fields to it.
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { describe, expect, it } from "vitest";
import {
  describeAccess,
  SCOPE_CERTIFICATE_HOLDERS_READ,
  SCOPE_CERTIFICATES_READ,
} from "./api-scope-labels";

describe("describeAccess", () => {
  it("names the certificates for certificates:read", () => {
    expect(describeAccess([SCOPE_CERTIFICATES_READ])).toBe(
      "uitgegeven diploma's van deze locatie inzien",
    );
  });

  it("adds the holder's name and date of birth with certificate_holders:read", () => {
    expect(
      describeAccess([SCOPE_CERTIFICATES_READ, SCOPE_CERTIFICATE_HOLDERS_READ]),
    ).toBe(
      "uitgegeven diploma's van deze locatie inzien, met naam en geboortedatum van de diplomahouder",
    );
  });

  it("promises no certificates for certificate_holders:read alone", () => {
    const sentence = describeAccess([SCOPE_CERTIFICATE_HOLDERS_READ]);
    expect(sentence).toMatch(/^nog niets inzien/);
    expect(sentence).not.toContain("van deze locatie inzien");
  });
});
