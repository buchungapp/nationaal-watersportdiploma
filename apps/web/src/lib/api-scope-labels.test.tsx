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
  it("includes the catalogue independently of scopes", () => {
    expect(describeAccess([])).toContain("eisomschrijvingen");
  });

  it("names the certificates for certificates:read", () => {
    expect(describeAccess([SCOPE_CERTIFICATES_READ])).toContain(
      "uitgegeven diploma's van deze locatie inzien, inclusief de behaalde modules op elk diploma",
    );
  });

  it("adds the holder's name and date of birth with certificate_holders:read", () => {
    expect(
      describeAccess([SCOPE_CERTIFICATES_READ, SCOPE_CERTIFICATE_HOLDERS_READ]),
    ).toContain(
      "uitgegeven diploma's van deze locatie inzien, inclusief de behaalde modules op elk diploma, met naam en geboortedatum van de diplomahouder",
    );
  });

  it("promises no certificates for certificate_holders:read alone", () => {
    const sentence = describeAccess([SCOPE_CERTIFICATE_HOLDERS_READ]);
    expect(sentence).toContain("geen diploma's");
    expect(sentence).not.toContain(
      "van deze locatie inzien, inclusief de behaalde modules op elk diploma",
    );
  });
});
