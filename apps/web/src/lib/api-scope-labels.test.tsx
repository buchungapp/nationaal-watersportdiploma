// The consent sentence on the connect page must say what a grant gives: the
// certificates endpoint needs `certificates:read`, and
// `certificate_holders:read` only adds fields to it.
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { describe, expect, it } from "vitest";
import {
  describeAccess,
  describeGrant,
  SCOPE_CERTIFICATE_HOLDERS_READ,
  SCOPE_CERTIFICATES_READ,
} from "./api-scope-labels";

describe("describeAccess", () => {
  const catalogue =
    "de volledige NWD-diplomalijn bekijken, inclusief de eisomschrijvingen.";
  const noCertificates = `${catalogue} De app kan geen diploma's of gegevens van diplomahouders inzien`;
  const certificates = `${catalogue} De app kan de uitgegeven diploma's van deze locatie inzien, inclusief de behaalde modules op elk diploma`;

  it("only grants catalogue access without scopes", () => {
    expect(describeAccess([])).toBe(noCertificates);
  });

  it("only grants catalogue access with the holder scope alone", () => {
    expect(describeAccess([SCOPE_CERTIFICATE_HOLDERS_READ])).toBe(
      noCertificates,
    );
  });

  it("includes awarded modules without naming the holder for certificates:read", () => {
    expect(describeAccess([SCOPE_CERTIFICATES_READ])).toBe(certificates);
  });

  it("adds the number, name and date of birth with both scopes", () => {
    expect(
      describeAccess([SCOPE_CERTIFICATES_READ, SCOPE_CERTIFICATE_HOLDERS_READ]),
    ).toBe(
      `${certificates}, met het diplomanummer en de naam en geboortedatum van de diplomahouder`,
    );
  });
});

describe("describeGrant", () => {
  it("reports the school approval independently of the app's current access", () => {
    const full = describeGrant([
      SCOPE_CERTIFICATES_READ,
      SCOPE_CERTIFICATE_HOLDERS_READ,
    ]);
    expect(full).toContain("De toestemming geldt voor de uitgegeven diploma's");
    expect(full).toContain("met het diplomanummer en de naam en geboortedatum");
    expect(full).not.toContain("De app kan");
    expect(describeGrant([SCOPE_CERTIFICATES_READ])).not.toContain(
      "met het diplomanummer en de naam en geboortedatum",
    );
    const holderOnly = describeGrant([SCOPE_CERTIFICATE_HOLDERS_READ]);
    expect(holderOnly).toContain("het diplomanummer");
    expect(holderOnly).toContain("Zonder toestemming voor diploma's");
    expect(describeGrant([])).toContain("Geen toestemming");
    for (const grant of [full, holderOnly, describeGrant([])])
      expect(grant).not.toContain("diplomalijn");
  });
});
