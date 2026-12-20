// The rule for an app's redirect addresses (docs/designs/public-api-and-
// oauth-provider.md, C1), in one place: `App.create` and `App.update` apply
// it, and the staff page uses the reason to say what is wrong. It agrees with
// the provider library's rule for web clients (`validateClientRedirectUri` in
// @better-auth/oauth-provider) together with our `allowInsecureRedirectUri`,
// so an address it accepts is never refused by the library afterwards.
//
// As Google and Microsoft Entra do for web applications: https for real
// addresses, plain http only for the local machine (http://localhost and
// http://127.0.0.1, any port), in every environment, so a partner can develop
// against production.

/** Why a redirect address is refused. */
export type RedirectUriProblem =
  /** Not an absolute URL, or it has a fragment or credentials. */
  | "invalid"
  /** Not https, and not http on exactly localhost or 127.0.0.1. */
  | "not_https"
  /** https on a loopback host: the library refuses it for web clients. */
  | "https_loopback"
  /** It carries an `error` query parameter. */
  | "error_parameter";

/** The hosts on which plain http is accepted (the hostname, exactly). */
const INSECURE_LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1"]);

/**
 * True for an `http:` URL on exactly `localhost` or `127.0.0.1`. Used by the
 * provider's `allowInsecureRedirectUri` and by `redirectUriProblem`.
 */
export function isLocalDevelopmentRedirect(url: URL) {
  return (
    url.protocol === "http:" && INSECURE_LOOPBACK_HOSTNAMES.has(url.hostname)
  );
}

/**
 * The hosts the library treats as loopback for a web client's https address:
 * `localhost` (also with trailing dots), 127.0.0.0/8, `::1` and 127.0.0.0/8
 * mapped into IPv6. `URL` has already normalized the hostname (lower case,
 * IPv4 in dotted decimal, IPv6 compressed in brackets).
 */
function isLoopbackHostname(hostname: string) {
  return (
    /^localhost\.*$/.test(hostname) ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    hostname === "[::1]" ||
    /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(hostname)
  );
}

/**
 * Checks one redirect address, as it will be stored (already trimmed): `null`
 * when it is accepted, otherwise the reason. A redirect address must match
 * exactly at the authorize endpoint, so it is never rewritten.
 */
export function redirectUriProblem(value: string): RedirectUriProblem | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "invalid";
  }
  // No fragment and no credentials (RFC 6749 §3.1.2). The library looks for
  // `#` in the text, so an empty fragment counts too.
  if (value.includes("#") || url.username || url.password) return "invalid";
  if (url.protocol === "https:") {
    if (isLoopbackHostname(url.hostname)) return "https_loopback";
  } else if (!isLocalDevelopmentRedirect(url)) {
    return "not_https";
  }
  // The code is delivered as a query parameter next to the address's own,
  // and a redirect that carries `error` is a refusal (RFC 6749 §4.1.2.1), so
  // the connect page could never send the app its code.
  if (url.searchParams.has("error")) return "error_parameter";
  return null;
}
