// What each public API scope lets an app do, in the words of the connect page
// and the location settings (docs/designs/public-api-and-oauth-provider.md,
// C2). Kept free of server imports so client components can use it: the scope
// names come from the contract's constants module, which imports nothing, and
// `Scope` is a type only.

import type { Scope } from "@nawadi/api-contract";
import {
  SCOPE_CERTIFICATE_HOLDERS_READ,
  SCOPE_CERTIFICATES_READ,
} from "@nawadi/api-contract/constants";

export { SCOPE_CERTIFICATE_HOLDERS_READ, SCOPE_CERTIFICATES_READ };

/** Short labels, for lists and the staff page. One for every scope of the contract. */
export const SCOPE_LABELS: Record<Scope, string> = {
  [SCOPE_CERTIFICATES_READ]: "Uitgegeven diploma's inzien",
  [SCOPE_CERTIFICATE_HOLDERS_READ]:
    "Naam en geboortedatum van diplomahouders inzien",
};

export function scopeLabel(scope: string) {
  return Object.hasOwn(SCOPE_LABELS, scope)
    ? SCOPE_LABELS[scope as Scope]
    : scope;
}

/**
 * The sentence from #505: "uitgegeven diploma's van deze locatie inzien",
 * with the clause about name and date of birth only when
 * `certificate_holders:read` is part of the scopes. That scope only adds
 * fields to the certificates: on its own the API returns nothing, and the
 * sentence says so.
 */
export function describeAccess(scopes: readonly string[]) {
  if (!scopes.includes(SCOPE_CERTIFICATES_READ)) {
    return "nog niets inzien, want zonder het recht om uitgegeven diploma's in te zien geeft de API geen gegevens";
  }
  return scopes.includes(SCOPE_CERTIFICATE_HOLDERS_READ)
    ? "uitgegeven diploma's van deze locatie inzien, met naam en geboortedatum van de diplomahouder"
    : "uitgegeven diploma's van deze locatie inzien";
}

/** What approving `requested` would add to and remove from `current`. */
export function scopeChanges(
  current: readonly string[],
  requested: readonly string[],
) {
  return {
    added: requested.filter((scope) => !current.includes(scope)),
    removed: current.filter((scope) => !requested.includes(scope)),
  };
}
