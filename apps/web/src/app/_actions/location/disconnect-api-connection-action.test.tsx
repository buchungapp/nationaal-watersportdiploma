// "Verbreken" in the location settings (docs/designs/public-api-and-oauth-
// provider.md, C2). The real action and the real nwd.ts functions run, with
// the role check they share with the other settings actions; core, the
// session and the cookies are mocked.
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  // nwd.ts checks these when it loads; nothing connects to them here.
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:9";
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test";
  process.env.REDIS_URL ??= "redis://127.0.0.1:9";
  process.env.PGURI ??= "postgresql://test@127.0.0.1:9/test";
  return {
    getSession: vi.fn(),
    providerEnabled: vi.fn(),
    fromId: vi.fn(),
    listPersons: vi.fn(),
    listLocationsByRole: vi.fn(),
    revoke: vi.fn(),
    listForLocation: vi.fn(),
    cookieValues: new Map<string, string>(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = mocks.cookieValues.get(name);
      return value === undefined ? undefined : { name, value };
    },
    delete: vi.fn(),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));
vi.mock("~/lib/auth/server", () => ({ getSession: mocks.getSession }));
vi.mock("~/lib/posthog", () => ({
  default: { capture: vi.fn(), shutdown: vi.fn() },
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.mock("@nawadi/core", async (importOriginal) => {
  // The shared action client's error handling, as it is.
  const { isDatabaseError, errorLogFields } =
    await importOriginal<typeof import("@nawadi/core")>();
  return {
    isDatabaseError,
    errorLogFields,
    withSupabaseClient: (_config: unknown, job: () => Promise<unknown>) =>
      job(),
    Auth: { isOAuthProviderEnabled: mocks.providerEnabled },
    Api: {
      Connection: {
        revoke: mocks.revoke,
        listForLocation: mocks.listForLocation,
      },
    },
    User: {
      fromId: mocks.fromId,
      Person: {
        list: mocks.listPersons,
        listLocationsByRole: mocks.listLocationsByRole,
      },
    },
  };
});

import { listApiConnectionsForLocation, revokeApiConnection } from "~/lib/nwd";
import { disconnectApiConnectionAction } from "./disconnect-api-connection-action";

const USER_ID = "00000000-0000-4000-8000-000000000001";
const PERSON_ID = "00000000-0000-4000-8000-000000000002";
const LOCATION_X = "00000000-0000-4000-8000-00000000000a";
const LOCATION_Y = "00000000-0000-4000-8000-00000000000b";
const CONNECTION = "00000000-0000-4000-8000-0000000000c1";
const STAFF_ID = "00000000-0000-4000-8000-000000000005";

function signedInAsAdminOf(...locationIds: string[]) {
  mocks.getSession.mockResolvedValue({
    user: { id: USER_ID, email: "beheer@example.com" },
    session: { id: "session-1" },
  });
  mocks.fromId.mockResolvedValue({
    authUserId: USER_ID,
    email: "beheer@example.com",
  });
  mocks.listPersons.mockResolvedValue({
    items: [{ id: PERSON_ID, isPrimary: true }],
  });
  mocks.listLocationsByRole.mockResolvedValue(
    locationIds.map((locationId) => ({
      locationId,
      roles: ["location_admin"],
    })),
  );
}

/** A system admin's session, looking as the admin of `locationIds`. */
function impersonatingAdminOf(...locationIds: string[]) {
  signedInAsAdminOf(...locationIds);
  mocks.getSession.mockResolvedValue({
    user: { id: STAFF_ID, email: "info@nationaalwatersportdiploma.nl" },
    session: { id: "session-staff" },
  });
  mocks.cookieValues.set("impersonated_user_id", USER_ID);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cookieValues.clear();
  mocks.providerEnabled.mockReturnValue(true);
  mocks.revoke.mockResolvedValue({ id: CONNECTION });
  mocks.listForLocation.mockResolvedValue([]);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("revokeApiConnection", () => {
  it("revokes for an admin of the location, passing the location to core", async () => {
    signedInAsAdminOf(LOCATION_X);

    await revokeApiConnection(LOCATION_X, CONNECTION);

    expect(mocks.revoke).toHaveBeenCalledWith({
      id: CONNECTION,
      locationId: LOCATION_X,
      userId: USER_ID,
    });
  });

  it("refuses an admin of another location", async () => {
    signedInAsAdminOf(LOCATION_X);

    await expect(revokeApiConnection(LOCATION_Y, CONNECTION)).rejects.toThrow(
      "Unauthorized",
    );
    expect(mocks.revoke).not.toHaveBeenCalled();
  });

  it("refuses while impersonating an admin of the location", async () => {
    impersonatingAdminOf(LOCATION_X);

    await expect(revokeApiConnection(LOCATION_X, CONNECTION)).rejects.toThrow(
      "Unauthorized",
    );
    expect(mocks.revoke).not.toHaveBeenCalled();
  });
});

describe("disconnectApiConnectionAction", () => {
  it("disconnects for an admin of the location", async () => {
    signedInAsAdminOf(LOCATION_X);

    const result = await disconnectApiConnectionAction(LOCATION_X, {
      connectionId: CONNECTION,
    });

    expect(result).toEqual({});
    expect(mocks.revoke).toHaveBeenCalledTimes(1);
  });

  it("refuses a non-admin of that location with a fixed text", async () => {
    signedInAsAdminOf(LOCATION_X);

    const result = await disconnectApiConnectionAction(LOCATION_Y, {
      connectionId: CONNECTION,
    });

    expect(result).toEqual({
      serverError:
        "Het verbreken van de koppeling is niet gelukt. Ververs de pagina en probeer het opnieuw.",
    });
    expect(mocks.revoke).not.toHaveBeenCalled();
  });

  it("does not pass core's message to the browser", async () => {
    signedInAsAdminOf(LOCATION_X);
    mocks.revoke.mockRejectedValue(
      new Error("No live connection with this id at this location"),
    );

    const result = await disconnectApiConnectionAction(LOCATION_X, {
      connectionId: CONNECTION,
    });

    expect(JSON.stringify(result)).not.toContain("No live connection");
    expect(result).toHaveProperty("serverError");
  });
});

describe("listApiConnectionsForLocation", () => {
  it("is null with the OAuth provider off, so the section is hidden", async () => {
    mocks.providerEnabled.mockReturnValue(false);
    signedInAsAdminOf(LOCATION_X);

    expect(await listApiConnectionsForLocation(LOCATION_X)).toBeNull();
    expect(mocks.listForLocation).not.toHaveBeenCalled();
  });

  it("is null for someone who is not admin of the location", async () => {
    signedInAsAdminOf(LOCATION_X);

    expect(await listApiConnectionsForLocation(LOCATION_Y)).toBeNull();
    expect(mocks.listForLocation).not.toHaveBeenCalled();
  });

  it("lists the location's connections for its admin", async () => {
    signedInAsAdminOf(LOCATION_X);

    expect(await listApiConnectionsForLocation(LOCATION_X)).toEqual([]);
    expect(mocks.listForLocation).toHaveBeenCalledWith(LOCATION_X);
  });

  it("fails, rather than hiding the section, when the role check fails", async () => {
    signedInAsAdminOf(LOCATION_X);
    mocks.listLocationsByRole.mockRejectedValue(new Error("connection lost"));

    await expect(listApiConnectionsForLocation(LOCATION_X)).rejects.toThrow(
      "connection lost",
    );
  });
});
