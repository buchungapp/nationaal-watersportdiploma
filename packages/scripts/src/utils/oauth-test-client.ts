// The checks of the OAuth test client (src/oauth-test-client.ts), apart from
// the script so they can be tested: which database the fixtures may write
// to, and what the client does with the browser's return on the redirect
// address.

/**
 * The variable that confirms the database in PGURI is disposable. Writing
 * test accounts is never the default: a local address alone does not tell a
 * throwaway database from a developer's own data.
 */
export const FIXTURES_OPT_IN = "OAUTH_TEST_FIXTURES";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Throws unless `pgUri` points at a database on this machine and
 * `OAUTH_TEST_FIXTURES=1` says it may be written to.
 */
export function assertDisposableDatabase(
  pgUri: string,
  environment: Readonly<Record<string, string | undefined>> = process.env,
) {
  let hostname: string;
  try {
    hostname = new URL(pgUri).hostname;
  } catch {
    throw new Error("PGURI is not a postgresql:// address");
  }
  if (!LOCAL_HOSTS.has(hostname)) {
    throw new Error(
      `refusing to write test data to a database on ${hostname || "a socket"}: local databases only`,
    );
  }
  if (environment[FIXTURES_OPT_IN] !== "1") {
    throw new Error(
      `fixtures writes test accounts to PGURI: set ${FIXTURES_OPT_IN}=1 to confirm it is a disposable database`,
    );
  }
}

export type CallbackOutcome =
  | { kind: "code"; code: string }
  | { kind: "state_mismatch" }
  | { kind: "error"; error: string };

/**
 * What came back on the redirect address. A code is only used when `state`
 * is the one this client sent: anything else did not start here.
 */
export function readCallback(
  params: URLSearchParams,
  expectedState: string,
): CallbackOutcome {
  if (params.get("state") !== expectedState) return { kind: "state_mismatch" };
  const code = params.get("code");
  if (code) return { kind: "code", code };
  return { kind: "error", error: params.get("error") ?? "geen code ontvangen" };
}

/** The line the browser shows, for the outcome and the token answer's status. */
export function callbackMessage(
  outcome: CallbackOutcome,
  tokenStatus?: number,
) {
  switch (outcome.kind) {
    case "state_mismatch":
      return "Fout: de state komt niet overeen. De code is niet ingewisseld.";
    case "error":
      return `Fout: ${outcome.error}`;
    case "code":
      return tokenStatus === 200
        ? "Code ontvangen en ingewisseld."
        : `Code ontvangen, maar inwisselen mislukt (status ${tokenStatus}).`;
  }
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** The page for the browser; `message` is text, never markup. */
export function callbackPage(message: string) {
  const text = message.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? "");
  return `<!doctype html><title>Testclient</title><h1>Testclient</h1><pre>${text}</pre>`;
}
