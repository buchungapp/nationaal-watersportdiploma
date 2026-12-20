// The staff action that creates an API app: the redirect addresses it
// refuses itself, with a message on the field, before core is asked. The
// real action and its schema run; the staff check and core are mocked.
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createApiApp: vi.fn(),
  requireSystemAdmin: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.mock("@nawadi/core", async (importOriginal) => {
  // The shared action client's error handling and the rule for redirect
  // addresses, as they are.
  const { isDatabaseError, errorLogFields, Api } =
    await importOriginal<typeof import("@nawadi/core")>();
  return {
    isDatabaseError,
    errorLogFields,
    Api: { redirectUriProblem: Api.redirectUriProblem },
  };
});
vi.mock("~/lib/staff-access", () => ({
  requireSystemAdmin: mocks.requireSystemAdmin,
  requireFinancialReportViewer: vi.fn(),
}));
vi.mock("~/lib/nwd", () => ({
  getUserOrThrow: vi.fn(),
  createApiApp: mocks.createApiApp,
  rotateApiAppSecret: vi.fn(),
  setApiAppSuspended: vi.fn(),
}));
vi.mock("~/lib/posthog", () => ({
  default: { capture: vi.fn(), shutdown: vi.fn() },
}));

import { createApiAppAction } from "./api-app-actions";

const INPUT = {
  name: "Planner",
  vendorName: "Planner BV",
  contactEmail: "api@planner.example",
  maxScopes: ["certificates:read" as const],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireSystemAdmin.mockResolvedValue({ authUserId: "admin" });
  mocks.createApiApp.mockResolvedValue({
    clientId: "client",
    clientSecret: "secret",
  });
});

describe("createApiAppAction", () => {
  it("refuses a redirect address with an error parameter, on that address", async () => {
    const result = await createApiAppAction({
      ...INPUT,
      redirectUris:
        "https://planner.example/callback\nhttps://planner.example/terug?error=x",
    });

    expect(result?.validationErrors?.redirectUris).toEqual({
      1: {
        _errors: [
          "Een adres mag geen parameter error bevatten: daarmee meldt de koppelpagina een weigering.",
        ],
      },
    });
    expect(mocks.createApiApp).not.toHaveBeenCalled();
  });

  it("says to use http when a localhost address has https", async () => {
    const result = await createApiAppAction({
      ...INPUT,
      redirectUris: "https://localhost:3000/callback",
    });

    expect(result?.validationErrors?.redirectUris).toEqual({
      0: {
        _errors: [
          "Gebruik http:// voor localhost: https://localhost wordt niet geaccepteerd.",
        ],
      },
    });
    expect(mocks.createApiApp).not.toHaveBeenCalled();
  });

  it("refuses http on any other host, and names the exception", async () => {
    const result = await createApiAppAction({
      ...INPUT,
      redirectUris: "http://planner.example/callback",
    });

    expect(result?.validationErrors?.redirectUris).toEqual({
      0: {
        _errors: [
          "Elk adres moet met https:// beginnen. Alleen http://localhost en http://127.0.0.1 mogen zonder https.",
        ],
      },
    });
    expect(mocks.createApiApp).not.toHaveBeenCalled();
  });

  it("accepts http on localhost and 127.0.0.1 for development", async () => {
    const result = await createApiAppAction({
      ...INPUT,
      redirectUris:
        "http://localhost:3000/callback\nhttp://127.0.0.1:3000/callback",
    });

    expect(result?.validationErrors).toBeUndefined();
    expect(mocks.createApiApp).toHaveBeenCalledWith(
      expect.objectContaining({
        redirectUris: [
          "http://localhost:3000/callback",
          "http://127.0.0.1:3000/callback",
        ],
      }),
    );
  });

  it("passes addresses with other parameters on to core", async () => {
    const result = await createApiAppAction({
      ...INPUT,
      redirectUris: "https://planner.example/callback?tenant=7",
    });

    expect(result?.validationErrors).toBeUndefined();
    expect(mocks.createApiApp).toHaveBeenCalledWith({
      ...INPUT,
      redirectUris: ["https://planner.example/callback?tenant=7"],
    });
  });
});
