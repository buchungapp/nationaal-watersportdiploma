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
 * `AUTH_EMAIL_REPLY_TO` is optional. Set it when the sender address has no
 * mailbox behind it, so that a reply reaches someone and does not bounce.
 *
 * Never throws. The code request answers 200 whatever the mail provider does
 * (the response must not depend on it), so a failure is made visible as one
 * structured error log line instead: `auth_otp_email_failed` with the
 * provider's error code and HTTP status. The provider's message is not
 * logged: it may quote what it was sent in any form.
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
        ...describeFailure(error),
      }),
    );
    return false;
  }
}

/** A missing setting: the message is ours and holds no request data. */
class AuthOtpEmailConfigurationError extends Error {
  readonly name = "AuthOtpEmailConfigurationError";
}

/** The mail provider refused the message. */
class AuthOtpEmailProviderError extends Error {
  readonly name = "AuthOtpEmailProviderError";
  constructor(
    readonly code: string,
    readonly status: number | null,
  ) {
    super(code);
  }
}

function describeFailure(error: unknown): Record<string, string | number> {
  if (error instanceof AuthOtpEmailConfigurationError) {
    return { code: "configuration", message: error.message };
  }
  if (error instanceof AuthOtpEmailProviderError) {
    return error.status === null
      ? { code: error.code }
      : { code: error.code, status: error.status };
  }
  // Rendering or the network: the class only, never the message.
  return {
    code: "exception",
    error: error instanceof Error ? error.name : typeof error,
  };
}

async function send(args: {
  email: string;
  otp: string;
  expiresInMinutes: number;
}) {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    if (process.env.NODE_ENV === "production") {
      throw new AuthOtpEmailConfigurationError(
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
    throw new AuthOtpEmailConfigurationError(
      "AUTH_EMAIL_FROM is not configured",
    );
  }

  const replyTo = process.env.AUTH_EMAIL_REPLY_TO || undefined;

  const { subject, html, text } = await renderOtpCodeEmail({
    otp: args.otp,
    expiresInMinutes: args.expiresInMinutes,
  });

  const { error } = await getResend(apiKey).emails.send({
    from,
    to: args.email,
    ...(replyTo ? { replyTo } : {}),
    subject,
    html,
    text,
    headers: {
      // A unique id per message keeps Gmail from threading the codes.
      "X-Entity-Ref-ID": `auth-otp:${randomUUID()}`,
    },
  });

  if (error) {
    throw new AuthOtpEmailProviderError(error.name, error.statusCode);
  }
}
