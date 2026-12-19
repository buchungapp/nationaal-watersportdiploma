// `better-auth/minimal` leaves out Better Auth's built-in direct database
// path; we always pass our own Drizzle adapter.

import { schema as s } from "@nawadi/db";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { type BetterAuthOptions, betterAuth } from "better-auth/minimal";
import { emailOTP } from "better-auth/plugins/email-otp";

import { useQuery } from "../contexts/query.ts";
import { errorLogFields } from "../utils/error.ts";
import { sendAuthOtpEmail } from "./email.ts";
import { redactingLogger } from "./logger.ts";
import { oauthProviderSettings } from "./oauth-provider.ts";
import {
  otpCooldown,
  otpCooldownClaimOf,
  releaseOtpCooldown,
} from "./otp-cooldown.ts";

// Values from docs/designs/public-api-and-oauth-provider.md, section 4.

/** Six digits: the length the login screen already uses. */
const OTP_LENGTH = 6;
/** A login code is valid for five minutes (carried over from #450). */
export const AUTH_OTP_EXPIRES_IN_SECONDS = 5 * 60;
/** A code is invalidated after three wrong attempts (carried over from #450). */
const OTP_ALLOWED_ATTEMPTS = 3;
/**
 * The email-OTP plugin's limit for its endpoints we do not use (Better Auth's
 * default of three per minute); the two we use have their own rules below.
 * Better Auth's limiter counts per IP address and path, not per email address.
 */
const OTP_RATE_LIMIT_WINDOW_SECONDS = 60;
const OTP_RATE_LIMIT_MAX = 3;
/**
 * Every other auth endpoint: Better Auth's default of 100 per 60 seconds.
 * Also the longest window, which the login code cooldown relies on
 * (otp-cooldown.ts).
 */
const AUTH_RATE_LIMIT_WINDOW_SECONDS = 60;
const AUTH_RATE_LIMIT_MAX = 100;
/**
 * Per-path limits, per IP address, for the paths a school group behind one
 * network address hits together. Keys are paths below /api/auth, as Better
 * Auth's limiter matches them.
 */
const AUTH_RATE_LIMIT_CUSTOM_RULES = {
  // Requesting a code: a small group on one network starts together. What
  // protects an inbox is the cooldown per address (otp-cooldown.ts): one
  // mail a minute, whatever the network address or the codes checked.
  "/email-otp/send-verification-otp": { window: 60, max: 10 },
  // Submitting a code: ten people times the three attempts each code allows.
  // Guessing stays bounded by those three attempts per code and by the limit
  // on requesting codes.
  "/sign-in/email-otp": { window: 60, max: 30 },
  // One session request per page load from every browser behind a school's
  // address; the request carries no secret to guess.
  "/get-session": { window: 60, max: 600 },
};
/**
 * Sessions last 30 days and are renewed while in use (#450). Renewal happens
 * at most once a day, Better Auth's default `updateAge`, and only through the
 * browser's session request (`deferSessionRefresh`), the one response that
 * can also renew the cookie.
 */
const SESSION_EXPIRES_IN_SECONDS = 30 * 24 * 60 * 60;

type Query = ReturnType<typeof useQuery>;

export const betterAuthSchema = {
  user: s.betterAuthUser,
  session: s.betterAuthSession,
  account: s.betterAuthAccount,
  verification: s.betterAuthVerification,
  rateLimit: s.betterAuthRateLimit,
  userRelations: s.betterAuthUserRelations,
  sessionRelations: s.betterAuthSessionRelations,
  accountRelations: s.betterAuthAccountRelations,
};

function requireEnv(name: string, env: Env = process.env) {
  const value = env[name];
  if (!value) {
    throw new Error(`${name} is not configured`);
  }
  return value;
}

type Env = Record<string, string | undefined>;

/**
 * The site's own address. On a Vercel preview deployment (`VERCEL_ENV` is
 * `preview`) it is the deployment's branch address, from Vercel's system
 * environment variables
 * (https://vercel.com/docs/environment-variables/system-environment-variables);
 * everywhere else, production included, it is `BETTER_AUTH_URL` and nothing
 * else. Never derived from a request's `Host` header.
 */
export function resolveAuthBaseUrl(env: Env = process.env) {
  if (env.VERCEL_ENV === "preview") {
    const host = env.VERCEL_BRANCH_URL || env.VERCEL_URL;
    if (!host) {
      throw new Error("VERCEL_BRANCH_URL or VERCEL_URL is not set on preview");
    }
    return `https://${host}`;
  }
  return requireEnv("BETTER_AUTH_URL", env);
}

export function getAuthBaseUrl() {
  return resolveAuthBaseUrl();
}

const GENERATE_SECRET = `node -e "console.log(crypto.randomBytes(32).toString('base64url'))"`;

/**
 * Values that were published as an example of the secret, in this
 * repository's `.env.example`. Accepting one would sign sessions with a key
 * anyone can read.
 */
const PUBLISHED_EXAMPLE_SECRETS = new Set([GENERATE_SECRET]);

export function resolveAuthSecret(env: Env = process.env) {
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret?.trim() || PUBLISHED_EXAMPLE_SECRETS.has(secret.trim())) {
    throw new Error(
      `BETTER_AUTH_SECRET is not configured; generate one with ${GENERATE_SECRET}`,
    );
  }
  return secret;
}

export function getAuthSecret() {
  return resolveAuthSecret();
}

/**
 * The origin of the base URL, on a preview deployment also its per-deployment
 * address (`VERCEL_URL`: a preview is reachable at both), plus the
 * comma-separated origins in `AUTH_TRUSTED_ORIGINS` (local ports).
 */
export function resolveTrustedAuthOrigins(env: Env = process.env) {
  const origins = new Set([new URL(resolveAuthBaseUrl(env)).origin]);

  if (env.VERCEL_ENV === "preview") {
    for (const host of [env.VERCEL_URL, env.VERCEL_BRANCH_URL]) {
      if (host) origins.add(`https://${host}`);
    }
  }

  for (const origin of env.AUTH_TRUSTED_ORIGINS?.split(",") ?? []) {
    const trimmed = origin.trim();
    if (trimmed) origins.add(trimmed);
  }

  return Array.from(origins);
}

export function createBetterAuthOptions(args?: { query?: Query }) {
  const query = args?.query ?? useQuery();
  // The OAuth provider (track C); adds nothing unless OAUTH_PROVIDER_ENABLED=1.
  const provider = oauthProviderSettings();

  return {
    database: drizzleAdapter(query, {
      provider: "pg",
      schema: { ...betterAuthSchema, ...provider.schema },
    }),
    baseURL: getAuthBaseUrl(),
    secret: getAuthSecret(),
    trustedOrigins: resolveTrustedAuthOrigins(),
    ...provider.options,
    // Errors are logged by class and code, never by message (logger.ts).
    logger: redactingLogger,
    // An error that is not an APIError (a database error, a bug) is thrown
    // out of the HTTP handler to `handleAuthRequest`, which logs it without
    // its message. Otherwise the router (better-call) prints the whole error,
    // and a database error's message carries the query's bind values:
    // session tokens, login codes, OAuth secrets. APIErrors are still
    // answered by the router as before.
    onAPIError: {
      throw: true,
    },
    emailAndPassword: {
      enabled: false,
    },
    rateLimit: {
      enabled: true,
      window: AUTH_RATE_LIMIT_WINDOW_SECONDS,
      max: AUTH_RATE_LIMIT_MAX,
      storage: "database",
      customRules: AUTH_RATE_LIMIT_CUSTOM_RULES,
    },
    session: {
      expiresIn: SESSION_EXPIRES_IN_SECONDS,
      // A server-side `getSession` (pages, the proxy) can extend the session
      // in the database but cannot set the cookie, so the cookie would still
      // expire on its first date. With this, server reads only report
      // `needsRefresh`, and the browser's `useSession` (mounted on every page
      // by CommonProviders) renews over HTTP and receives the new cookie.
      deferSessionRefresh: true,
      // No cookie cache: every request reads the session from the database,
      // so logging out (or revoking a session) takes effect at once.
      cookieCache: {
        enabled: false,
      },
    },
    advanced: {
      useSecureCookies: process.env.NODE_ENV === "production",
      ipAddress: {
        // The rate limiter counts per client address. On Vercel this header
        // holds exactly one address, the client's, set by Vercel's edge,
        // which overwrites any value the client sent
        // (https://vercel.com/docs/headers/request-headers#x-forwarded-for).
        // A header with several addresses is not trusted, and then the
        // limiter falls back to one shared bucket per path.
        ipAddressHeaders: ["x-forwarded-for"],
      },
      database: {
        generateId: "uuid",
      },
    },
    databaseHooks: {
      user: {
        create: {
          // Every Better Auth user has a public."user" row with the same id.
          // Runs on the handle this instance was created for, so inside a
          // transaction it joins that transaction.
          after: async (user) => {
            await query
              .insert(s.user)
              .values({
                authUserId: user.id,
                email: user.email.toLowerCase(),
                displayName: user.name.trim() || null,
              })
              .onConflictDoNothing({ target: s.user.authUserId });
          },
        },
      },
    },
    plugins: [
      emailOTP({
        // Anyone can create an account by logging in; invitations rely on it.
        disableSignUp: false,
        otpLength: OTP_LENGTH,
        expiresIn: AUTH_OTP_EXPIRES_IN_SECONDS,
        allowedAttempts: OTP_ALLOWED_ATTEMPTS,
        // A new request re-sends the code that is still valid instead of
        // replacing it, so someone else requesting a code for your address
        // cannot invalidate the one you are typing. Reuse needs a code that
        // can be read back, so codes are stored encrypted with the auth
        // secret rather than hashed.
        resendStrategy: "reuse",
        storeOTP: "encrypted",
        rateLimit: {
          window: OTP_RATE_LIMIT_WINDOW_SECONDS,
          max: OTP_RATE_LIMIT_MAX,
        },
        sendVerificationOTP: async ({ email, otp, type }, ctx) => {
          // Only the login flow is in use; the code email says "log in".
          if (type !== "sign-in") {
            throw new Error(`Unsupported login code type: ${type}`);
          }
          // Only a request that holds the address's cooldown gets here: the
          // cooldown plugin's before hook claimed it for this request. A failed mail gives
          // exactly that claim back, so the person's retry sends.
          const sent = await sendAuthOtpEmail({
            email,
            otp,
            expiresInMinutes: AUTH_OTP_EXPIRES_IN_SECONDS / 60,
          });
          const claim = otpCooldownClaimOf(ctx);
          if (!sent && claim) await releaseOtpCooldown(query, claim);
        },
      }),
      ...provider.plugins,
      // One login code mail per address per minute (otp-cooldown.ts). Last,
      // so that it claims the address only after every other before hook
      // let the request through.
      otpCooldown({ query }),
    ],
  } satisfies BetterAuthOptions;
}

function createBetterAuth(query: Query) {
  return betterAuth(createBetterAuthOptions({ query }));
}

export type BetterAuthInstance = ReturnType<typeof createBetterAuth>;
export type Session = BetterAuthInstance["$Infer"]["Session"];

/**
 * The HTTP entry point of Better Auth (the web app's /api/auth route). An
 * error the handler throws is logged by class and code only and answered
 * with a plain 500, as the router would have answered it.
 */
export async function handleAuthRequest(request: Request): Promise<Response> {
  try {
    return await getBetterAuth().handler(request);
  } catch (error) {
    console.error("[Better Auth] request failed", errorLogFields(error));
    return new Response(null, { status: 500 });
  }
}

// One instance per database handle. `useQuery()` returns the active
// transaction when there is one, so Better Auth's reads and writes (and the
// user hook) join it instead of waiting on it from another connection.
const instances = new WeakMap<Query, BetterAuthInstance>();

export function getBetterAuth(): BetterAuthInstance {
  const query = useQuery();
  const existing = instances.get(query);
  if (existing) return existing;

  const instance = createBetterAuth(query);
  instances.set(query, instance);
  return instance;
}
