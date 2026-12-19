import { createHash } from "node:crypto";
import { schema as s } from "@nawadi/db";
import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware, isAPIError } from "better-auth/api";
import { and, eq, lte } from "drizzle-orm";

import type { useQuery } from "../contexts/query.ts";

type Query = ReturnType<typeof useQuery>;

/**
 * One login code email per address per minute. Better Auth's limiter counts
 * per IP address and path, so without this, requests from many addresses
 * could fill one inbox. Sixty seconds matches the "one new code a minute" the
 * code form tells people, and is well inside the five minutes a code is
 * valid.
 *
 * It must not exceed Better Auth's longest rate-limit window (60 seconds, in
 * runtime.ts): the limiter deletes every row of its table whose last request
 * is older than that window, and the cooldown rows live in that table.
 */
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
const COOLDOWN_MS = OTP_RESEND_COOLDOWN_SECONDS * 1000;

const SEND_OTP_PATH = "/email-otp/send-verification-otp";

/** The right to mail one code to an address now: its row and its time. */
export type OtpCooldownClaim = { key: string; lastRequest: number };

/**
 * The cooldown's row in `better_auth.rate_limit`. Better Auth's own keys are
 * `<ip>|<path>` and always contain a `|`; this key never does. The address is
 * hashed so this table does not hold one more copy of it.
 *
 * Normalized exactly as the email-OTP plugin's send route normalises the
 * address for its code's identifier: lower-cased, nothing else. The route
 * checks the format of that same lower-cased string, so a string it would
 * refuse never has the key of an address it accepts.
 */
export function otpCooldownKey(email: string) {
  const digest = createHash("sha256").update(email.toLowerCase()).digest("hex");
  return `otp-cooldown:${digest}`;
}

/**
 * Claims the right to mail a code to this address now. Returns the claim when
 * no code was mailed in the last minute, otherwise `null`. One statement, so
 * of two simultaneous requests exactly one gets the claim: the second waits on
 * the first's row and then finds it inside the minute. Checking a code never
 * touches the row.
 */
export async function claimOtpCooldown(
  query: Query,
  email: string,
  now = Date.now(),
): Promise<OtpCooldownClaim | null> {
  const key = otpCooldownKey(email);
  const [claimed] = await query
    .insert(s.betterAuthRateLimit)
    .values({ key, count: 1, lastRequest: now })
    .onConflictDoUpdate({
      target: s.betterAuthRateLimit.key,
      set: { count: 1, lastRequest: now },
      setWhere: lte(s.betterAuthRateLimit.lastRequest, now - COOLDOWN_MS),
    })
    .returning({ lastRequest: s.betterAuthRateLimit.lastRequest });
  return claimed ? { key, lastRequest: claimed.lastRequest } : null;
}

/**
 * Gives a claim back when no mail went out, so the person's retry sends.
 * Removes the row only if it is still this claim: a later request's claim is
 * never removed, however long this request took.
 */
export async function releaseOtpCooldown(
  query: Query,
  claim: OtpCooldownClaim,
) {
  await query
    .delete(s.betterAuthRateLimit)
    .where(
      and(
        eq(s.betterAuthRateLimit.key, claim.key),
        eq(s.betterAuthRateLimit.lastRequest, claim.lastRequest),
      ),
    );
}

/**
 * The claim the before hook made for this request, read from the endpoint
 * context Better Auth passes to the mail callback and to the after hook. A
 * before hook that returns `{ context }` has that object merged into the
 * request's context, which the endpoint and the after hooks receive.
 */
export function otpCooldownClaimOf(ctx: unknown): OtpCooldownClaim | undefined {
  return (ctx as { otpCooldownClaim?: OtpCooldownClaim } | undefined)
    ?.otpCooldownClaim;
}

/**
 * The plugin that holds the cooldown for the code request. It must be the
 * last plugin: Better Auth runs `hooks.before` first and then every plugin's
 * before hooks in the order the plugins are listed (`getHooks` in
 * better-auth's `api/dispatch`), so as the last plugin its claim is the step
 * right before the route.
 *
 * Its before hook claims the cooldown for a request the route acts on:
 * `email` is a string and `type` is `"sign-in"`, the only type the mail
 * callback supports. Anything else is left to the route: it refuses a
 * malformed body, and the callback refuses the other types, so no mail goes
 * out for them. Without the claim it answers exactly as the route does on
 * success, `{ success: true }`, without creating a code or sending mail, so
 * the response says nothing about the address and the form's flow is
 * unchanged. So of two simultaneous requests exactly one enters the route,
 * and the code it creates is the one it mails. Not creating a code matters: a
 * code nobody received could still be guessed at.
 *
 * Which refusals give the address back:
 * - Better Auth's router (rate limit, origin check) and every other before
 *   hook (the OAuth provider's check of a signed `oauth_query`, for one) run
 *   before the claim, so a request they refuse never takes it.
 * - The route refusing the request (its body check, its form check, an
 *   address format it does not accept) is an APIError, after which Better
 *   Auth runs the after hooks: this plugin's gives the claim back.
 * - A failed mail: the mail callback in `runtime.ts` gives the claim back.
 *
 * Not covered: a thrown error that is not an APIError (the database failing
 * between the claim and the mail) skips Better Auth's after hooks, so the
 * claim stays. The person sees the form's error, and a new request inside
 * that minute answers success without a mail. After the minute a request
 * sends again.
 */
export function otpCooldown(args: { query: Query }) {
  const isCodeRequest = (ctx: { path?: string }) => ctx.path === SEND_OTP_PATH;
  return {
    id: "otp-cooldown",
    hooks: {
      before: [
        {
          matcher: isCodeRequest,
          handler: createAuthMiddleware(async (ctx) => {
            const body = ctx.body as
              | { email?: unknown; type?: unknown }
              | undefined;
            if (typeof body?.email !== "string" || body.type !== "sign-in") {
              return;
            }

            const otpCooldownClaim = await claimOtpCooldown(
              args.query,
              body.email,
            );
            if (!otpCooldownClaim) {
              return ctx.json({ success: true });
            }
            return { context: { otpCooldownClaim } };
          }),
        },
      ],
      after: [
        {
          matcher: isCodeRequest,
          handler: createAuthMiddleware(async (ctx) => {
            const claim = otpCooldownClaimOf(ctx);
            if (claim && isAPIError(ctx.context.returned)) {
              await releaseOtpCooldown(args.query, claim);
            }
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
