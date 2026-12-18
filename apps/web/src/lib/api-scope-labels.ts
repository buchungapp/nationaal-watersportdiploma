// What each public API scope lets an app do, in the words of the connect page
// and the location settings (docs/designs/public-api-and-oauth-provider.md,
// C2). Kept free of server imports so client components can use it.

export const SCOPE_CERTIFICATES_READ = "certificates:read";
export const SCOPE_CERTIFICATE_HOLDERS_READ = "certificate_holders:read";

/** Short labels, for lists and the staff page. */
export const SCOPE_LABELS: Record<string, string> = {
  [SCOPE_CERTIFICATES_READ]: "Uitgegeven diploma's inzien",
  [SCOPE_CERTIFICATE_HOLDERS_READ]:
    "Naam en geboortedatum van diplomahouders inzien",
};

export function scopeLabel(scope: string) {
  return SCOPE_LABELS[scope] ?? scope;
}

/**
 * The sentence from #505: "uitgegeven diploma's van deze locatie inzien",
 * with the clause about name and date of birth only when
 * `certificate_holders:read` is part of the scopes.
 */
export function describeAccess(scopes: readonly string[]) {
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
