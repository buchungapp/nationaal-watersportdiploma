// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getUserOrThrow: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("~/lib/auth/server", () => ({ getSession: mocks.getSession }));
vi.mock("~/lib/nwd", () => ({ getUserOrThrow: mocks.getUserOrThrow }));
vi.mock("~/lib/authorization", () => ({
  isSystemAdmin: (email?: string | null) => email === "admin@example.com",
}));

const { GET } = await import("~/app/api/impersonation/route");

const member = {
  authUserId: "member-1",
  email: "zeiler@example.com",
  displayName: "Zeiler",
};

async function read() {
  const response = await GET();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return response.json();
}

beforeEach(() => {
  mocks.getUserOrThrow.mockReset();
  mocks.getSession.mockReset().mockResolvedValue({ user: {} });
});

describe("GET /api/impersonation", () => {
  it("answers null without a session", async () => {
    mocks.getSession.mockResolvedValue(null);
    expect(await read()).toBeNull();
    expect(mocks.getUserOrThrow).not.toHaveBeenCalled();
  });

  it("does not report a failure as no bar", async () => {
    mocks.getUserOrThrow.mockRejectedValue(new Error("database down"));
    await expect(GET()).rejects.toThrow("database down");
  });

  it("answers null to a member", async () => {
    mocks.getUserOrThrow.mockResolvedValue(member);
    expect(await read()).toBeNull();
  });

  it("offers an admin to impersonate", async () => {
    mocks.getUserOrThrow.mockResolvedValue({
      ...member,
      email: "admin@example.com",
    });
    expect(await read()).toEqual({ isImpersonating: false });
  });

  it("names the person an admin acts as", async () => {
    mocks.getUserOrThrow.mockResolvedValue({
      ...member,
      _impersonation: {
        isImpersonating: true,
        originalUser: { email: "admin@example.com" },
      },
    });
    expect(await read()).toEqual({
      isImpersonating: true,
      impersonatedUser: {
        id: "member-1",
        email: "zeiler@example.com",
        displayName: "Zeiler",
      },
    });
  });
});
