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
  [SCOPE_CERTIFICATES_READ]: "Uitgegeven diploma's en behaalde modules inzien",
  [SCOPE_CERTIFICATE_HOLDERS_READ]:
    "Diplomanummer, naam en geboortedatum van de diplomahouder inzien (alleen met toegang tot diploma's)",
};

export function scopeLabel(scope: string) {
  return Object.hasOwn(SCOPE_LABELS, scope)
    ? SCOPE_LABELS[scope as Scope]
    : scope;
}

const catalogue = "de volledige NWD-diplomalijn";
const certificates = "de uitgegeven diploma's van deze locatie";

function modules(scopes: readonly string[]) {
  const holder = scopes.includes(SCOPE_CERTIFICATE_HOLDERS_READ)
    ? ", met het diplomanummer en de naam en geboortedatum van de diplomahouder"
    : "";
  return `inclusief de behaalde modules op elk diploma${holder}`;
}

export function describeAccess(scopes: readonly string[]) {
  const access = `${catalogue} bekijken, inclusief de eisomschrijvingen`;
  return scopes.includes(SCOPE_CERTIFICATES_READ)
    ? `${access}. De app kan ${certificates} inzien, ${modules(scopes)}`
    : `${access}. De app kan geen diploma's of gegevens van diplomahouders inzien`;
}

// Settings knows the school's grant, which can exceed the app's current permissions.
export function describeGrant(scopes: readonly string[]) {
  if (scopes.includes(SCOPE_CERTIFICATES_READ))
    return `De toestemming geldt voor ${certificates}, ${modules(scopes)}`;
  if (scopes.includes(SCOPE_CERTIFICATE_HOLDERS_READ))
    return "Alleen toestemming voor het diplomanummer en de naam en geboortedatum van de diplomahouder. Zonder toestemming voor diploma's zijn deze gegevens niet zichtbaar";
  return "Geen toestemming voor diploma's of gegevens van diplomahouders";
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
