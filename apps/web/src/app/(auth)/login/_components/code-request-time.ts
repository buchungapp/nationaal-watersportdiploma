// When this browser tab last had a login code mailed, so the code page can
// show when a new code can be requested. The server mails at most one code
// per address per minute and answers a request inside that minute as if it
// sent one; without this the form cannot tell the person to wait.

/** The server's cooldown per address (`OTP_RESEND_COOLDOWN_SECONDS` in packages/core/src/auth/otp-cooldown.ts). */
export const CODE_RESEND_SECONDS = 60;

const STORAGE_KEY = "nwd:login-code-requested";

type Stored = { email: string; at: number };

function read(): Stored | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null");
    return typeof value?.email === "string" && typeof value?.at === "number"
      ? value
      : null;
  } catch {
    // No storage (private mode, blocked): the form then shows no wait.
    return null;
  }
}

/**
 * Call after the server accepted a code request. Like the server, a request
 * inside the minute does not start a new one: it sent nothing.
 */
export function recordCodeRequest(email: string, now = Date.now()) {
  const address = email.toLowerCase();
  if (secondsUntilNewCode(address, now) > 0) return;
  try {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ email: address, at: now } satisfies Stored),
    );
  } catch {
    // See `read`.
  }
}

/** Whole seconds until a new code request for this address can send mail. */
export function secondsUntilNewCode(email: string, now = Date.now()) {
  const stored = read();
  if (!stored || stored.email !== email.toLowerCase()) return 0;
  const left = stored.at + CODE_RESEND_SECONDS * 1000 - now;
  return left > 0 ? Math.ceil(left / 1000) : 0;
}
