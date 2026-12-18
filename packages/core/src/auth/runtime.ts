// `better-auth/minimal` leaves out Better Auth's built-in direct database
// path; we always pass our own Drizzle adapter.

import { schema as s } from "@nawadi/db";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { type BetterAuthOptions, betterAuth } from "better-auth/minimal";
import { emailOTP } from "better-auth/plugins/email-otp";

import { useQuery } from "../contexts/query.ts";
import { sendAuthOtpEmail } from "./email.ts";
import { oauthProviderSettings } from "./oauth-provider.ts";
import { createOtpCooldownHook } from "./otp-cooldown.ts";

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
/** Every other auth endpoint: Better Auth's default of 100 per 60 seconds. */
const AUTH_RATE_LIMIT_WINDOW_SECONDS = 60;
const AUTH_RATE_LIMIT_MAX = 100;
/**
 * Per-path limits, per IP address, for the paths a school group behind one
 * network address hits together. Keys are paths below /api/auth, as Better
 * Auth's limiter matches them.
 */
const AUTH_RATE_LIMIT_CUSTOM_RULES = {
  // Requesting a code: a small group on one network starts together. The
  // per-recipient cooldown (otp-cooldown.ts) is what protects an inbox.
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

function requireEnv(name: string) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not configured`);
  }
  return value;
}

export function getAuthBaseUrl() {
  return requireEnv("BETTER_AUTH_URL");
}

export function getAuthSecret() {
  return requireEnv("BETTER_AUTH_SECRET");
}

/**
 * The origin of `BETTER_AUTH_URL` plus the comma-separated origins in
 * `AUTH_TRUSTED_ORIGINS` (preview deployments, local ports).
 */
export function resolveTrustedAuthOrigins() {
  const origins = new Set([new URL(getAuthBaseUrl()).origin]);

  for (const origin of process.env.AUTH_TRUSTED_ORIGINS?.split(",") ?? []) {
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
    emailAndPassword: {
      enabled: false,
    },
    rateLimit: {
      enabled: true,
      window: AUTH_RATE_LIMIT_WINDOW_SECONDS,
      max: AUTH_RATE_LIMIT_MAX,
      storage: "database",
    },
    session: {
      expiresIn: SESSION_EXPIRES_IN_SECONDS,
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
      customRules: AUTH_RATE_LIMIT_CUSTOM_RULES,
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
      // A server-side `getSession` (pages, the proxy) can extend the session
      // in the database but cannot set the cookie, so the cookie would still
      // expire on its first date. With this, server reads only report
      // `needsRefresh`, and the browser's `useSession` (mounted on every page
      // by CommonProviders) renews over HTTP and receives the new cookie.
      deferSessionRefresh: true,
        rateLimit: {
          window: OTP_RATE_LIMIT_WINDOW_SECONDS,
          max: OTP_RATE_LIMIT_MAX,
        },
        sendVerificationOTP: async ({ email, otp, type }) => {
          // Only the login flow is in use; the code email says "log in".
          if (type !== "sign-in") {
            throw new Error(`Unsupported login code type: ${type}`);
          }
          await sendAuthOtpEmail({
            email,
            otp,
            expiresInMinutes: AUTH_OTP_EXPIRES_IN_SECONDS / 60,
          });
        },
      }),
      ...provider.plugins,
    ],
  } satisfies BetterAuthOptions;
}
    hooks: {
      before: createOtpCooldownHook({
        expiresInSeconds: AUTH_OTP_EXPIRES_IN_SECONDS,
      }),
    },

function createBetterAuth(query: Query) {
  return betterAuth(createBetterAuthOptions({ query }));
}

export type BetterAuthInstance = ReturnType<typeof createBetterAuth>;
export type Session = BetterAuthInstance["$Infer"]["Session"];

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
