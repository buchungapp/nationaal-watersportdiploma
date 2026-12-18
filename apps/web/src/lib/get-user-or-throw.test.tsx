// `getUserOrThrow` reads the Better Auth session and keeps the impersonation
// behaviour: a system admin with the `impersonated_user_id` cookie acts as the
// target user. The session, the cookie store and the core models are mocked.
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:9";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
  process.env.REDIS_URL = "redis://127.0.0.1:9";
  process.env.PGURI = "postgresql://127.0.0.1:9/test";

  return {
    getSession: vi.fn(),
    cookieValues: new Map<string, string>(),
    deleteCookie: vi.fn(),
    fromId: vi.fn(),
    listPersons: vi.fn(),
  };
});

vi.mock("server-only", () => ({}));

vi.mock("~/lib/auth/server", () => ({ getSession: mocks.getSession }));

vi.mock("~/lib/posthog", () => ({
  default: { capture: vi.fn(), shutdown: vi.fn() },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = mocks.cookieValues.get(name);
      return value === undefined ? undefined : { name, value };
    },
    delete: mocks.deleteCookie,
  }),
}));

vi.mock("@nawadi/core", () => ({
  User: {
    fromId: mocks.fromId,
    Person: { list: mocks.listPersons },
  },
  withSupabaseClient: (_config: unknown, job: () => Promise<unknown>) => job(),
  withRedisClient: (_config: unknown, job: () => Promise<unknown>) => job(),
  withTransaction: (job: () => Promise<unknown>) => job(),
}));

const { getUserOrThrow } = await import("./nwd");

const ADMIN_ID = "00000000-0000-0000-0000-00000000000a";
const MEMBER_ID = "00000000-0000-0000-0000-00000000000b";

const accounts: Record<string, { authUserId: string; email: string }> = {
  [ADMIN_ID]: { authUserId: ADMIN_ID, email: "maurits@buchung.nl" },
  [MEMBER_ID]: { authUserId: MEMBER_ID, email: "zeiler@example.com" },
};

function signInAs(id: string) {
  mocks.getSession.mockResolvedValue({
    user: { id, email: accounts[id]?.email },
    session: { id: "session", userId: id },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cookieValues.clear();
  mocks.fromId.mockImplementation(async (id: string) => accounts[id] ?? null);
  mocks.listPersons.mockResolvedValue({
    items: [
      { id: "p2", isPrimary: false },
      { id: "p1", isPrimary: true },
    ],
  });
});

describe("getUserOrThrow", () => {
  it("returns the session's user with the primary person first", async () => {
    signInAs(MEMBER_ID);

    const user = await getUserOrThrow();

    expect(user.authUserId).toBe(MEMBER_ID);
    expect(user.email).toBe("zeiler@example.com");
    expect(user.persons.map((person) => person.id)).toEqual(["p1", "p2"]);
    expect(user._impersonation).toBeUndefined();
    expect(mocks.listPersons).toHaveBeenCalledWith({
      filter: { userId: MEMBER_ID },
    });
  });

  it("sends a visitor without a session to the login", async () => {
    mocks.getSession.mockResolvedValue(null);

    const error = await getUserOrThrow().then(
      () => null,
      (error: unknown) => error,
    );

    expect(isRedirectError(error)).toBe(true);
    expect(String((error as { digest: string }).digest)).toContain(";/login;");
    expect(mocks.fromId).not.toHaveBeenCalled();
  });

  it("acts as the target user while a system admin impersonates", async () => {
    signInAs(ADMIN_ID);
    mocks.cookieValues.set("impersonated_user_id", MEMBER_ID);

    const user = await getUserOrThrow();

    expect(user.authUserId).toBe(MEMBER_ID);
    expect(user._impersonation).toEqual({
      isImpersonating: true,
      originalUserId: ADMIN_ID,
      originalUser: accounts[ADMIN_ID],
      impersonatedUserId: MEMBER_ID,
    });
  });

  it("refuses the impersonation cookie for anyone but a system admin", async () => {
    signInAs(MEMBER_ID);
    mocks.cookieValues.set("impersonated_user_id", ADMIN_ID);

    await expect(getUserOrThrow()).rejects.toThrow(
      "Unauthorized impersonation attempt",
    );
    expect(mocks.deleteCookie).toHaveBeenCalledWith("impersonated_user_id");
  });
});

describe("getUserOrThrow role address", () => {
  it("returns the session's address, not the stored copy", async () => {
    // public.user.email says admin; the address proven at login does not.
    mocks.fromId.mockImplementation(async (id: string) =>
      id === MEMBER_ID
        ? { authUserId: MEMBER_ID, email: "maurits@buchung.nl" }
        : (accounts[id] ?? null),
    );
    signInAs(MEMBER_ID);

    const user = await getUserOrThrow();

    expect(user.email).toBe("zeiler@example.com");
    const { isSystemAdmin } = await import("./authorization");
    expect(isSystemAdmin(user.email)).toBe(false);
  });

  it("refuses impersonation when only the stored copy is an admin address", async () => {
    mocks.fromId.mockImplementation(async (id: string) =>
      id === MEMBER_ID
        ? { authUserId: MEMBER_ID, email: "maurits@buchung.nl" }
        : (accounts[id] ?? null),
    );
    signInAs(MEMBER_ID);
    mocks.cookieValues.set("impersonated_user_id", ADMIN_ID);

    await expect(getUserOrThrow()).rejects.toThrow(
      "Unauthorized impersonation attempt",
    );
  });

  it("allows impersonation when the session's address is an admin's", async () => {
    // The stored copy is stale; the session decides.
    mocks.fromId.mockImplementation(async (id: string) =>
      id === ADMIN_ID
        ? { authUserId: ADMIN_ID, email: "oud@example.com" }
        : (accounts[id] ?? null),
    );
    signInAs(ADMIN_ID);
    mocks.cookieValues.set("impersonated_user_id", MEMBER_ID);

    const user = await getUserOrThrow();

    expect(user.authUserId).toBe(MEMBER_ID);
    expect(user.email).toBe("zeiler@example.com");
    expect(user._impersonation?.originalUser?.email).toBe("maurits@buchung.nl");
  });
});
