// The server side of the connect page, /koppelen (docs/designs/public-api-
// and-oauth-provider.md, C2): who is looking, for which locations they may
// connect an app, and the approve and deny steps behind "Toestaan" and
// "Weigeren".
//
// Unlike the dashboard, this reads the Better Auth session directly and never
// follows impersonation: Better Auth stores its consent under the real session
// user, so the location_admin check must be about that same person
// (`getUserOrThrow` would return the impersonated user).

import "server-only";
import { Api, Auth, Location, User, withSupabaseClient } from "@nawadi/core";
import { formatters } from "@nawadi/lib";
import { headers } from "next/headers";
import { getSession } from "~/lib/auth/server";
import { supabaseConfig } from "~/lib/nwd";

/**
 * Every message the connect actions can show. The shared action client sends
 * a thrown message to the browser, so these actions only ever throw one of
 * these fixed texts, never a library or database message.
 */
export const CONNECT_ERROR_TEXT = {
  not_signed_in:
    "Je bent niet meer ingelogd. Log opnieuw in en probeer het nog eens.",
  impersonating:
    "Je kijkt mee als iemand anders. Een app koppelen kan alleen met je eigen account.",
  invalid_request:
    "Deze aanvraag is verlopen of niet geldig. Ga terug naar de app en begin opnieuw met koppelen.",
  not_admin:
    "Je bent geen beheerder van deze locatie. Kies een locatie waarvan je beheerder bent.",
  failed: "Het koppelen is niet gelukt. Probeer het opnieuw.",
} as const;

export type ConnectErrorCode = keyof typeof CONNECT_ERROR_TEXT;

export class ConnectActionError extends Error {
  constructor(readonly code: ConnectErrorCode) {
    super(CONNECT_ERROR_TEXT[code]);
    this.name = "ConnectActionError";
  }
}

const REFUSAL_TO_CODE: Record<Api.ConnectRefusal, ConnectErrorCode> = {
  not_signed_in: "not_signed_in",
  impersonating: "impersonating",
  invalid_request: "invalid_request",
  app_unavailable: "invalid_request",
  provider_refused: "failed",
};

/** Maps anything thrown below to a fixed text; logs only the error's name. */
function toConnectError(error: unknown): ConnectActionError {
  if (error instanceof ConnectActionError) return error;
  if (error instanceof Api.ConnectRequestError) {
    return new ConnectActionError(REFUSAL_TO_CODE[error.reason]);
  }
  // Library errors can carry credentials in SQL bind values: name only.
  console.error(
    "[koppelen] connect action failed:",
    error instanceof Error ? error.name : typeof error,
  );
  return new ConnectActionError("failed");
}

/**
 * The person whose location roles decide, for a Better Auth user id: the
 * primary person, or the first when none is marked primary. This is the rule
 * every location page uses (`getPrimaryPerson` in nwd.ts), without its side
 * effect of marking that person primary.
 */
async function primaryPersonOf(userId: string) {
  const { items } = await User.Person.list({ filter: { userId } });
  return items.find((person) => person.isPrimary) ?? items[0] ?? null;
}

/**
 * The locations where this user is location_admin, by the same rule as
 * `isActiveActorTypeInLocation` in nwd.ts: an active location_admin actor of
 * the primary person, at a location the person is linked to.
 */
async function adminLocationIdsOf(personId: string) {
  const links = await User.Person.listLocationsByRole({
    personId,
    roles: ["location_admin"],
  });
  return links.map((link) => link.locationId);
}

/**
 * Who is looking at the connect page, read from the Better Auth session.
 * `locations` are the ones they may connect an app to, by name.
 */
export async function getConnectViewer() {
  // Session first: a signed-out browser goes to the login even when an old
  // impersonation cookie is still set.
  const session = await getSession();
  if (!session) return { status: "signed_out" as const };
  if (Auth.isImpersonating(await headers())) {
    return { status: "impersonating" as const };
  }

  const person = await primaryPersonOf(session.user.id);
  const locationIds = person ? await adminLocationIdsOf(person.id) : [];
  // A location comes with its logos, whose URLs the storage client builds.
  const locations = await withSupabaseClient(supabaseConfig, async () =>
    (await Promise.all(locationIds.map((id) => Location.fromId(id))))
      .map((location) => ({
        id: location.id,
        name: location.name ?? location.handle,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "nl")),
  );

  return {
    status: "signed_in" as const,
    email: session.user.email,
    locations,
  };
}

/**
 * For each location, the scopes of its live connection with this app, or
 * null when there is none: the page says what approving would change.
 */
export async function liveScopesByLocation(
  appId: string,
  locationIds: string[],
) {
  const entries = await Promise.all(
    locationIds.map(async (locationId) => {
      const connections = await Api.Connection.listForLocation(locationId);
      const live = connections.find((c) => c.app.id === appId);
      return [locationId, live ? live.scopes : null] as const;
    }),
  );
  return Object.fromEntries(entries);
}

/**
 * Steps 1 to 3 of the approve and deny actions: a session read from Better
 * Auth, no impersonation, and a signed query that still verifies.
 */
async function requireOwnSessionAndRequest(oauthQuery: string) {
  const requestHeaders = await headers();
  // 1. The real user, never an impersonated one.
  if (Auth.isImpersonating(requestHeaders)) {
    throw new ConnectActionError("impersonating");
  }
  const session = await getSession();
  if (!session) throw new ConnectActionError("not_signed_in");

  // 2. Client id, scopes and redirect address come from the signed query
  // only. `readConnectRequest` also refuses an unknown or suspended app and
  // scopes above the app's ceiling (step 4).
  const request = await Api.readConnectRequest(oauthQuery);
  if (!request) throw new ConnectActionError("invalid_request");

  return { requestHeaders, session, request };
}

/**
 * "Toestaan": connects the app in the signed query to `locationId` and
 * returns where to send the browser (back to the app, with a code). Throws
 * only `ConnectActionError`.
 */
export async function approveConnection(input: {
  oauthQuery: string;
  locationId: string;
}): Promise<string> {
  try {
    const { requestHeaders, session } = await requireOwnSessionAndRequest(
      input.oauthQuery,
    );

    // 3. location_admin of the chosen location, checked now.
    const person = await primaryPersonOf(session.user.id);
    if (
      !person ||
      !(await adminLocationIdsOf(person.id)).includes(input.locationId)
    ) {
      throw new ConnectActionError("not_admin");
    }

    // 4-6. The connection and the library's consent in one transaction;
    // the URL is the library's redirect with the code.
    const { url } = await Api.approveConnectRequest({
      headers: new Headers(requestHeaders),
      oauthQuery: input.oauthQuery,
      locationId: input.locationId,
      displayName:
        formatters.formatPersonName(person) ||
        session.user.name ||
        session.user.email,
    });
    return url;
  } catch (error) {
    throw toConnectError(error);
  }
}

/**
 * "Weigeren", and "Terug naar de app" for someone who is admin of no
 * location: returns where to send the browser (back to the app, with
 * `access_denied`). Throws only `ConnectActionError`.
 */
export async function denyConnection(input: {
  oauthQuery: string;
}): Promise<string> {
  try {
    const { requestHeaders } = await requireOwnSessionAndRequest(
      input.oauthQuery,
    );
    const { url } = await Api.denyConnectRequest({
      headers: new Headers(requestHeaders),
      oauthQuery: input.oauthQuery,
    });
    return url;
  } catch (error) {
    throw toConnectError(error);
  }
}
