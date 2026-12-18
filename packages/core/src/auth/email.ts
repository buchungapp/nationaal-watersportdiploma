import { randomUUID } from "node:crypto";
import { renderOtpCodeEmail } from "@nawadi/emails";
import { Resend } from "resend";

let resend: Resend | undefined;

function getResend(apiKey: string) {
  resend ??= new Resend(apiKey);
  return resend;
}

/**
 * Sends a login code. Without `RESEND_API_KEY` outside production the code is
 * written to the server log and nothing is sent, so local development works
 * without a mail account. In production a missing key is an error.
 */
export async function sendAuthOtpEmail(args: {
  email: string;
  otp: string;
  expiresInMinutes: number;
}) {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("RESEND_API_KEY is not configured");
    }
    console.info(
      `[auth] RESEND_API_KEY is not set; login code for ${args.email}: ${args.otp}`,
    );
    return;
  }

  const from = process.env.AUTH_EMAIL_FROM;
  if (!from) {
    throw new Error("AUTH_EMAIL_FROM is not configured");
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
    throw new Error(`Sending the login code failed: ${error.message}`, {
      cause: error,
    });
  }
}
