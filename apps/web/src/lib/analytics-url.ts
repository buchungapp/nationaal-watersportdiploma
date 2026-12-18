// What analytics (PostHog, Fathom) may learn about a page's address. Some
// pages carry something in their query string that is not for analytics:
//
// - /koppelen, and /login on its way there: the signed OAuth authorization
//   request (state, redirect address, scopes, PKCE challenge, signature).
// - /diploma and /diploma/<id>: the certificate number and issue date,
//   which together unlock the holder's details.
//
// For those pages the query string and fragment are removed wherever an
// address appears in an event: the pageview, PostHog's automatic properties
// ($current_url, $referrer, $initial_current_url, ...) and the page and
// network addresses in session replay events. Request traces use the same
// list (lib/trace-url.ts).

const PAGES_WITHOUT_QUERY = [
  /^\/koppelen\/?$/,
  /^\/login\/?$/,
  /^\/diploma(?:\/.*)?$/,
];

const PLACEHOLDER_ORIGIN = "https://placeholder.invalid";

/** Events are plain data; deeper than this is not an address we produce. */
const MAX_DEPTH = 32;

/**
 * Whether the page at `pathname` keeps its query string out of analytics and
 * traces (lib/trace-url.ts).
 */
export function isPageWithoutQuery(pathname: string) {
  return PAGES_WITHOUT_QUERY.some((pattern) => pattern.test(pathname));
}

/**
 * `value` without its query string and fragment if it is the address of one
 * of the pages above: absolute (http or https) or starting with `/`. Any
 * other string is returned as it is.
 */
export function withoutSensitiveQuery(value: string): string {
  const isAbsolute = /^https?:\/\//i.test(value);
  if (!isAbsolute && !value.startsWith("/")) return value;
  if (!value.includes("?") && !value.includes("#")) return value;

  let url: URL;
  try {
    url = new URL(value, PLACEHOLDER_ORIGIN);
  } catch {
    return value;
  }
  if (!isPageWithoutQuery(url.pathname)) return value;
  return isAbsolute ? `${url.origin}${url.pathname}` : url.pathname;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function scrub(value: unknown, depth: number): unknown {
  if (typeof value === "string") return withoutSensitiveQuery(value);
  if (depth >= MAX_DEPTH) return value;

  if (Array.isArray(value)) {
    let changed = false;
    const result = value.map((item) => {
      const scrubbed = scrub(item, depth + 1);
      if (scrubbed !== item) changed = true;
      return scrubbed;
    });
    return changed ? result : value;
  }

  if (isPlainObject(value)) {
    let changed = false;
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const scrubbed = scrub(item, depth + 1);
      if (scrubbed !== item) changed = true;
      result[key] = scrubbed;
    }
    return changed ? result : value;
  }

  return value;
}

/**
 * The event with every address of the pages above shortened, at any depth;
 * everything else is kept. Unchanged parts are returned as they are. For
 * PostHog's `before_send`, which sees every event, session replay snapshots
 * included.
 */
export function scrubAnalyticsEvent<T>(event: T): T {
  return scrub(event, 0) as T;
}
