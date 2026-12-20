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
    const diplomas =
      "De toestemming geldt voor de uitgegeven diploma's van deze locatie, inclusief de behaalde modules op elk diploma";
    expect(describeGrant([SCOPE_CERTIFICATES_READ])).toBe(diplomas);
    expect(
      describeGrant([SCOPE_CERTIFICATES_READ, SCOPE_CERTIFICATE_HOLDERS_READ]),
    ).toBe(
      `${diplomas}, met het diplomanummer en de naam en geboortedatum van de diplomahouder`,
    );
    expect(describeGrant([SCOPE_CERTIFICATE_HOLDERS_READ])).toBe(
      "Alleen toestemming voor het diplomanummer en de naam en geboortedatum van de diplomahouder. Zonder toestemming voor diploma's zijn deze gegevens niet zichtbaar",
    );
    expect(describeGrant([])).toBe(
      "Geen toestemming voor diploma's of gegevens van diplomahouders",
    );
  });
});
