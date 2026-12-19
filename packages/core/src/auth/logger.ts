// Better Auth's logger for every instance, with or without the OAuth
// provider. Its default logger prints error arguments in full, and a
// database error's message carries the query's bind values.

import type { BetterAuthOptions } from "better-auth/minimal";

import { errorLogFields } from "../utils/error.ts";

/**
 * A database error's message carries the failed SQL and its bind values
 * (Drizzle: `Failed query: ...` then `params: ...`). Those include session
 * tokens and login codes, and with the provider on also client secrets and
 * authorization codes.
 */
const FAILED_QUERY = "Failed query";

/**
 * The library's lines that put request data into the text itself, with the
 * text that is logged instead. From the installed better-auth and
 * @better-auth/oauth-provider sources: the origin and callback checks write
 * the rejected value (a full referer, path and query included), token
 * verification the key id it was sent, introspection the remote message.
 */
const REQUEST_DATA_LINES: [RegExp, string][] = [
  // `Invalid origin: …`, `Invalid callbackURL: …`, `Invalid redirect URL: …`
  [/^(Invalid [A-Za-z ]{1,40}): [\s\S]*$/, "$1 (value withheld)"],
  [
    /^If it's a valid URL, please add [\s\S]* to trustedOrigins[\s\S]*$/,
    "If it's a valid URL, please add it to trustedOrigins (value withheld)",
  ],
  [/^(No JWKS key found for [\w -]*kid): [\s\S]*$/, "$1 (value withheld)"],
  [/^(Introspection failed): [\s\S]*$/, "$1 (message withheld)"],
  [/^(Sign-up attempt for existing email): [\s\S]*$/, "$1 (value withheld)"],
];

/**
 * For a line not listed above: any address or URL in it is withheld too, in
 * case a library update adds a line of that kind.
 */
const URL_OR_ADDRESS = /[a-z][a-z0-9+.-]*:\/\/\S+|[^\s@"'<>]+@[^\s@"'<>]+/gi;

function redactLine(message: string) {
  if (message.includes(FAILED_QUERY)) {
    return "database error (message withheld)";
  }
  for (const [pattern, replacement] of REQUEST_DATA_LINES) {
    if (pattern.test(message)) return message.replace(pattern, replacement);
  }
  return message.replace(URL_OR_ADDRESS, "[withheld]");
}

/**
 * Better Auth's log lines. An error argument is logged by class and code
 * only, never its message. The line itself is the library's own text, except
 * where that text carries request data (above), and except a database
 * error's message (the router used to log those as the line), which is
 * withheld.
 */
export const redactingLogger: NonNullable<BetterAuthOptions["logger"]> = {
  log(level, message, ...args) {
    const text =
      typeof message !== "string"
        ? JSON.stringify(errorLogFields(message))
        : redactLine(message);
    const line = `[Better Auth] ${text}`;
    const details = args.map((arg) =>
      arg instanceof Error ? errorLogFields(arg) : typeof arg,
    );
    const write =
      level === "error"
        ? console.error
        : level === "warn"
          ? console.warn
          : console.info;
    if (details.length > 0) write(line, { args: details });
    else write(line);
  },
};
