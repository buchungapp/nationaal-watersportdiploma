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
 * Better Auth's log lines. An error argument is logged by class and code
 * only, never its message. The line itself is the library's own text, except
 * when it is a database error's message (the router used to log those as
 * the line), which is withheld.
 */
export const redactingLogger: NonNullable<BetterAuthOptions["logger"]> = {
  log(level, message, ...args) {
    const text =
      typeof message !== "string"
        ? JSON.stringify(errorLogFields(message))
        : message.includes(FAILED_QUERY)
          ? "database error (message withheld)"
          : message;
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
