// What analytics (PostHog, Fathom) and request traces (lib/trace-url.ts) may
// learn about an address. Query strings carry what is not for analytics: the
// signed OAuth authorization request (/koppelen, the login pages and
// /api/auth/oauth2/authorize), the email address on /login/code, the
// certificate number and issue date (/diploma and the certificate PDF link),
// the API's paging cursors, and names typed into the dashboard's searches.
// A list of such pages is never complete, so the rule fails closed: every
// address loses its fragment and its query string, except
//
// - the campaign parameters (utm_*), on every page: we put them on our own
//   campaign links, and Fathom reads them from the page address;
// - the whole query of the public pages in PAGES_WITH_QUERY, whose
//   parameters are filters that carry nothing personal.
//
// This applies wherever an address appears in an event: the pageview,
// PostHog's automatic properties ($current_url, $session_entry_url,
// $referrer, ...), the link addresses in autocapture's `$elements_chain`, and
// the page, link and network addresses in session replay events. PostHog's
// flags request is not an event and does not pass this rule, so the SDK is
// set up to store no address for it to send (posthog-client.ts).

/** Public pages whose query string is kept: /actueel?filter=, /diplomalijn/...?discipline=. */
const PAGES_WITH_QUERY = [/^\/actueel\/?$/, /^\/diplomalijn(?:\/.*)?$/];

/** Kept on every page. */
const CAMPAIGN_PARAMETERS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
]);

const PLACEHOLDER_ORIGIN = "https://placeholder.invalid";

/**
 * How deep `scrubAnalyticsEvent` looks. A replay snapshot nests two levels
 * (node, child list) per level of the page; browsers' HTML parsers stop
 * nesting elements at 512 levels, so 1,100 reaches every parsed element.
 */
const MAX_DEPTH = 1_100;

/**
 * The part of `search` (a query string, with or without its `?`) that
 * analytics and traces may keep for the page at `pathname`: `?...`, or `""`
 * when nothing may be kept.
 */
export function allowedQuery(pathname: string, search: string): string {
  const query = search.startsWith("?") ? search.slice(1) : search;
  if (!query) return "";
  if (PAGES_WITH_QUERY.some((pattern) => pattern.test(pathname))) {
    return `?${query}`;
  }
  const kept = new URLSearchParams();
  for (const [key, value] of new URLSearchParams(query)) {
    if (CAMPAIGN_PARAMETERS.has(key)) kept.append(key, value);
  }
  const keptQuery = kept.toString();
  return keptQuery ? `?${keptQuery}` : "";
}

/**
 * `value` without its fragment and with only `allowedQuery` of its query
 * string, if it is an address: absolute (http or https) or starting with
 * `/`. Any other string, and an address with nothing to remove, is returned
 * as it is.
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
  const query = allowedQuery(url.pathname, url.search);
  if (query === url.search && !url.hash) return value;
  return `${isAbsolute ? url.origin : ""}${url.pathname}${query}`;
}

/**
 * The `href` values in autocapture's `$elements_chain`, a single string of
 * the form `a.class:attr__href="/x?y"href="/x?y"nth-child="1"`, in which
 * the SDK escapes `"` in values as `\"`.
 */
const ELEMENTS_CHAIN_HREF = /(href=")((?:\\"|[^"])*)"/g;

function scrubElementsChain(chain: string): string {
  return chain.replace(ELEMENTS_CHAIN_HREF, (match, prefix, escaped) => {
    const href = escaped.replace(/\\"/g, '"');
    const scrubbed = withoutSensitiveQuery(href);
    return scrubbed === href
      ? match
      : `${prefix}${scrubbed.replace(/"/g, '\\"')}"`;
  });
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
      const scrubbed =
        key === "$elements_chain" && typeof item === "string"
          ? scrubElementsChain(item)
          : scrub(item, depth + 1);
      if (scrubbed !== item) changed = true;
      result[key] = scrubbed;
    }
    return changed ? result : value;
  }

  return value;
}

/**
 * The event with every address in it reduced by `withoutSensitiveQuery`, to
 * MAX_DEPTH; everything else is kept. Unchanged parts are returned as they
 * are. For PostHog's `before_send`, which sees every event, session replay
 * snapshots included.
 */
export function scrubAnalyticsEvent<T>(event: T): T {
  return scrub(event, 0) as T;
}
