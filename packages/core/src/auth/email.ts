import { randomUUID } from "node:crypto";
import { renderOtpCodeEmail } from "@nawadi/emails";
import { Resend } from "resend";

let resend: Resend | undefined;

function getResend(apiKey: string) {
  resend ??= new Resend(apiKey);
  return resend;
}

/** The stable event name of the log line for a code email that failed. */
export const AUTH_OTP_EMAIL_FAILED_EVENT = "auth_otp_email_failed";

/**
 * Sends a login code. Without `RESEND_API_KEY` outside production the code is
 * written to the server log and nothing is sent, so local development works
 * without a mail account. In production a missing key is an error.
 *
 * Never throws. The code request answers 200 whatever the mail provider does
 * (the response must not depend on it), so a failure is made visible as one
 * structured error log line instead: `auth_otp_email_failed` with the
 * provider's error code and message, without the code or the address.
 * Returns whether the mail went out (or, without a key, was logged).
 */
export async function sendAuthOtpEmail(args: {
  email: string;
  otp: string;
  expiresInMinutes: number;
}): Promise<boolean> {
  try {
    await send(args);
    return true;
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        event: AUTH_OTP_EMAIL_FAILED_EVENT,
        ...describeFailure(error, args),
      }),
    );
    return false;
  }
}

class AuthOtpEmailError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AuthOtpEmailError";
  }
}

function describeFailure(
  error: unknown,
  args: { email: string; otp: string },
): { code: string; message: string } {
  const code = error instanceof AuthOtpEmailError ? error.code : "exception";
  const raw = error instanceof Error ? error.message : String(error);
  // A provider message could quote what it was sent; keep both secrets out.
  const message = raw
    .split(args.email)
    .join("[address]")
    .split(args.otp)
    .join("[code]");
  return { code, message };
}

async function send(args: {
  email: string;
  otp: string;
  expiresInMinutes: number;
}) {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    if (process.env.NODE_ENV === "production") {
      throw new AuthOtpEmailError(
        "configuration",
        "RESEND_API_KEY is not configured",
      );
    }
    console.info(
      `[auth] RESEND_API_KEY is not set; login code for ${args.email}: ${args.otp}`,
    );
    return;
  }

  const from = process.env.AUTH_EMAIL_FROM;
  if (!from) {
    throw new AuthOtpEmailError(
      "configuration",
      "AUTH_EMAIL_FROM is not configured",
    );
  }

  const { subject, html, text } = await renderOtpCodeEmail({
    otp: args.otp,
    expiresInMinutes: args.expiresInMinutes,
  });

  const { error } = await getResend(apiKey).emails.send({
    from,
    to: args.email,
    subject,
    html,
    text,
    headers: {
      // A unique id per message keeps Gmail from threading the codes.
      "X-Entity-Ref-ID": `auth-otp:${randomUUID()}`,
    },
  });

  if (error) {
    throw new AuthOtpEmailError(error.name, error.message);
  }
}
