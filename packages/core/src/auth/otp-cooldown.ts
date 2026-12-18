import { createAuthMiddleware } from "better-auth/api";

/**
 * One login code email per address per minute. Better Auth's limiter counts
 * per IP address and path, so without this, requests from many addresses
 * could fill one inbox. Sixty seconds matches the "wait a minute" the code
 * form tells people, and is well inside the five minutes a code is valid, so
 * a code is never expired while its address is cooling down.
 */
export const OTP_RESEND_COOLDOWN_SECONDS = 60;

const SEND_OTP_PATH = "/email-otp/send-verification-otp";

/**
 * When the code for this identifier was last sent: the email-OTP plugin sets
 * `expiresAt` to now plus `expiresIn` when it creates a code and when it
 * re-sends one (`resendStrategy: "reuse"`), and keeps it on a wrong guess. The
 * row's `createdAt` is not usable: a wrong guess recreates the row.
 */
export function isWithinOtpCooldown(args: {
  expiresAt: Date;
  expiresInSeconds: number;
  now?: Date;
}) {
  const now = args.now ?? new Date();
  const lastSentAt = args.expiresAt.getTime() - args.expiresInSeconds * 1000;
  return now.getTime() - lastSentAt < OTP_RESEND_COOLDOWN_SECONDS * 1000;
}

/**
 * A `hooks.before` middleware for the code request. Inside the cooldown it
 * answers exactly as the endpoint does on success, `{ success: true }`,
 * without creating a code or sending mail, so the response says nothing about
 * the address and the login form's flow is unchanged. It reads the existing
 * `better_auth.verification` row; there is no extra table or counter.
 */
export function createOtpCooldownHook(args: { expiresInSeconds: number }) {
  return createAuthMiddleware(async (ctx) => {
    if (ctx.path !== SEND_OTP_PATH) return;

    const body = ctx.body as { email?: unknown; type?: unknown } | undefined;
    if (typeof body?.email !== "string" || typeof body.type !== "string") {
      // Leave validation errors to the endpoint.
      return;
    }

    // The plugin's own normalisation and identifier format
    // (`toOTPIdentifier` in better-auth/dist/plugins/email-otp/utils.mjs).
    const email = body.email.toLowerCase();
    const identifier = `${body.type}-otp-${email}`;

    const existing =
      await ctx.context.internalAdapter.findVerificationValue(identifier);
    if (
      existing &&
      isWithinOtpCooldown({
        expiresAt: new Date(existing.expiresAt),
        expiresInSeconds: args.expiresInSeconds,
      })
    ) {
      return ctx.json({ success: true });
    }
  });
}
