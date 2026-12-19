// Who `getConnectViewer` says is looking at the connect page, by session and
// impersonation cookie. Core, the session and the request headers are
// mocked; api-connect.db.test.tsx runs the location lookup on a database.
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requestHeaders: new Headers(),
  getSession: vi.fn(),
  listPersons: vi.fn(),
  listLocationsByRole: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => mocks.requestHeaders,
}));
vi.mock("~/lib/auth/server", () => ({ getSession: mocks.getSession }));
vi.mock("~/lib/nwd", () => ({ supabaseConfig: {} }));
vi.mock("@nawadi/core", () => ({
  // As core's `isImpersonating`: the cookie's presence is enough.
  Auth: {
    isImpersonating: (headers: Headers) =>
      (headers.get("cookie") ?? "")
        .split(";")
        .some((part) => part.trim().startsWith("impersonated_user_id=")),
  },
  Location: { fromId: vi.fn() },
  User: {
    Person: {
      list: mocks.listPersons,
      listLocationsByRole: mocks.listLocationsByRole,
    },
  },
  withSupabaseClient: (_config: unknown, job: () => Promise<unknown>) => job(),
}));

import { getConnectViewer } from "./api-connect";

const IMPERSONATION_COOKIE = "session=abc; impersonated_user_id=someone-else";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requestHeaders = new Headers();
  mocks.listPersons.mockResolvedValue({ items: [] });
});

describe("getConnectViewer", () => {
  it("is signed out without a session, also with an old impersonation cookie", async () => {
    mocks.getSession.mockResolvedValue(null);
    mocks.requestHeaders = new Headers({ cookie: IMPERSONATION_COOKIE });

    await expect(getConnectViewer()).resolves.toEqual({
      status: "signed_out",
    });
  });

  it("refuses a signed-in staff member who is impersonating", async () => {
    mocks.getSession.mockResolvedValue({
      user: { id: "user-1", email: "staf@example.com" },
    });
    mocks.requestHeaders = new Headers({ cookie: IMPERSONATION_COOKIE });

    await expect(getConnectViewer()).resolves.toEqual({
      status: "impersonating",
    });
    expect(mocks.listPersons).not.toHaveBeenCalled();
  });

  it("is signed in with no locations for someone who administers none", async () => {
    mocks.getSession.mockResolvedValue({
      user: { id: "user-1", email: "zeiler@example.com" },
    });

    await expect(getConnectViewer()).resolves.toEqual({
      status: "signed_in",
      email: "zeiler@example.com",
      locations: [],
    });
  });
});
