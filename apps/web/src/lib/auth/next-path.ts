import { CONNECT_PAGE_PATH_MAX_LENGTH } from "@nawadi/api-contract/constants";

/**
 * Where to send someone after logging in, taken from `/login?next=`.
 *
 * Only a path on this site is accepted: it must start with exactly one slash.
 * Anything else (`//host`, `/\host`, `https://host`, `javascript:`, control
 * characters, dot segments, or a value that decodes or normalises to one of
 * those) yields `null`, and the
 * caller falls back to its usual landing page. A value that passes is returned
 * unchanged, so a signed query string in it (the connect flow) stays intact.
 */
export function safeNextPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.length > MAX_NEXT_PATH_LENGTH) return null;
  if (!isLocalPath(value)) return null;

  // An encoded slash or backslash is harmless in a path, but a path that
  // decodes to something off-site is never one we produced: refuse it rather
  // than reason about who decodes it later. Only the path is decoded: the
  // query may carry a partner's `state`, which can hold any encoded byte.
  const path = value.split(/[?#]/, 1)[0] ?? "";
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (!isLocalPath(decodedPath)) return null;

  // Browsers and the URL parser agree: resolved against a placeholder origin,
  // the value must stay on that origin.
  const base = "http://next-path.invalid";
  let parsed: URL;
  try {
    parsed = new URL(value, base);
  } catch {
    return null;
  }
  if (parsed.origin !== base) return null;

  // The parser rewrites some paths: "/.//example.com" (also "/%2e//…" and
  // "/a/..//…") becomes the pathname "//example.com", which a later hard
  // navigation reads as another host. We never produce a path the parser
  // rewrites, so any rewrite is refused, as is a parsed "//" prefix.
  if (parsed.pathname !== path) return null;
  if (parsed.pathname.startsWith("//")) return null;

  return value;
}

/**
 * The longest redirect target we produce ourselves is the connect page's
 * address with its signed request; its limit, and the reason for it, is
 * `CONNECT_PAGE_PATH_MAX_LENGTH`. The OAuth provider refuses an authorization
 * request that would make that address longer.
 */
const MAX_NEXT_PATH_LENGTH = CONNECT_PAGE_PATH_MAX_LENGTH;

// biome-ignore lint/suspicious/noControlCharactersInRegex: that is the point
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

function isLocalPath(value: string) {
  return (
    value.startsWith("/") &&
    // "//host" and "/\host" are protocol-relative URLs to browsers.
    value[1] !== "/" &&
    // Browsers read a backslash as a slash in http(s) URLs.
    !value.includes("\\") &&
    !CONTROL_CHARACTERS.test(value)
  );
}
