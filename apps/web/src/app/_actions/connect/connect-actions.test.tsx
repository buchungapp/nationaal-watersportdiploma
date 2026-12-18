// The connect page's two actions (docs/designs/public-api-and-oauth-
// provider.md, C2): what each refuses, and that only the chosen location
// comes from the browser. The real actions and ~/lib/api-connect run; core,
// the session and the request headers are mocked. The approve flow itself
// (connection row, consent, code) is covered by core's flow test.
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class ConnectRequestError extends Error {
    constructor(readonly reason: string) {
      super(`Connect request refused: ${reason}`);
      this.name = "ConnectRequestError";
    }
  }
  return {
    requestHeaders: new Headers(),
    getSession: vi.fn(),
    readConnectRequest: vi.fn(),
    approveConnectRequest: vi.fn(),
    denyConnectRequest: vi.fn(),
    listPersons: vi.fn(),
    listLocationsByRole: vi.fn(),
    ConnectRequestError,
  };
});

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => mocks.requestHeaders,
}));
vi.mock("~/lib/auth/server", () => ({ getSession: mocks.getSession }));
vi.mock("@nawadi/core", async (importOriginal) => {
  // The shared action client's error handling, as it is.
  const { isDatabaseError, errorLogFields } =
    await importOriginal<typeof import("@nawadi/core")>();
  return {
    isDatabaseError,
    errorLogFields,
    Api: {
      readConnectRequest: mocks.readConnectRequest,
      approveConnectRequest: mocks.approveConnectRequest,
      denyConnectRequest: mocks.denyConnectRequest,
      ConnectRequestError: mocks.ConnectRequestError,
    },
    // As core's `isImpersonating`: the cookie's presence is enough.
    Auth: {
      isImpersonating: (headers: Headers) =>
        (headers.get("cookie") ?? "")
          .split(";")
          .some((part) => part.trim().startsWith("impersonated_user_id=")),
    },
    Location: { list: vi.fn() },
    User: {
      Person: {
        list: mocks.listPersons,
        listLocationsByRole: mocks.listLocationsByRole,
      },
    },
  };
});
// The shared action client imports these; nothing here reaches them.
vi.mock("~/lib/nwd", () => ({ getUserOrThrow: vi.fn() }));
vi.mock("~/lib/posthog", () => ({
  default: { capture: vi.fn(), shutdown: vi.fn() },
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));

import { CONNECT_ERROR_TEXT } from "~/lib/api-connect";
import { approveConnectAction, denyConnectAction } from "./connect-actions";

const USER_ID = "00000000-0000-4000-8000-000000000001";
const PERSON_ID = "00000000-0000-4000-8000-000000000002";
const LOCATION_X = "00000000-0000-4000-8000-00000000000a";
const LOCATION_Y = "00000000-0000-4000-8000-00000000000b";
const SIGNED_QUERY = new URLSearchParams({
  response_type: "code",
  client_id: "signed-client",
  scope: "certificates:read",
  exp: "1",
  sig: "abc",
}).toString();
const CODE_REDIRECT = "https://partner.example/callback?code=c0de&state=s";
const DENIED_REDIRECT =
  "https://partner.example/callback?error=access_denied&state=s";

function signIn() {
  mocks.getSession.mockResolvedValue({
    user: { id: USER_ID, email: "beheer@example.com", name: "Beheer" },
    session: { id: "session-1" },
  });
}

function adminOf(...locationIds: string[]) {
  mocks.listPersons.mockResolvedValue({
    items: [
      {
        id: PERSON_ID,
        isPrimary: true,
        firstName: "Bea",
        lastNamePrefix: "van",
        lastName: "Beheer",
      },
    ],
  });
  mocks.listLocationsByRole.mockResolvedValue(
    locationIds.map((locationId) => ({
      locationId,
      roles: ["location_admin"],
    })),
  );
}

function validRequest() {
  mocks.readConnectRequest.mockResolvedValue({
    clientId: "signed-client",
    redirectUri: "https://partner.example/callback",
    scopes: ["certificates:read"],
    app: { id: "app-1", name: "Partner", vendorName: "Partner BV" },
  });
}

/** Runs an action; returns its result, or the URL it redirected to. */
async function run(action: () => Promise<unknown>) {
  try {
    return { result: await action() };
  } catch (error) {
    if (isRedirectError(error)) {
      return { redirectedTo: error.digest.split(";")[2] };
    }
    throw error;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requestHeaders = new Headers({ cookie: "session=abc" });
  mocks.approveConnectRequest.mockResolvedValue({
    url: CODE_REDIRECT,
    connectionId: "connection-1",
  });
  mocks.denyConnectRequest.mockResolvedValue({ url: DENIED_REDIRECT });
});

describe("approveConnectAction (Toestaan)", () => {
  it("approves for an admin of the chosen location and redirects to the app with the code", async () => {
    signIn();
    adminOf(LOCATION_X);
    validRequest();

    const outcome = await run(() =>
      approveConnectAction({
        oauthQuery: SIGNED_QUERY,
        locationId: LOCATION_X,
      }),
    );

    expect(outcome).toEqual({ redirectedTo: CODE_REDIRECT });
    expect(mocks.readConnectRequest).toHaveBeenCalledWith(SIGNED_QUERY);
    expect(mocks.approveConnectRequest).toHaveBeenCalledTimes(1);
    const [input] = mocks.approveConnectRequest.mock.calls[0] ?? [];
    expect(input).toMatchObject({
      oauthQuery: SIGNED_QUERY,
      locationId: LOCATION_X,
      displayName: "Bea van Beheer",
    });
    // The request's own cookie goes to Better Auth; no copy of the browser's
    // form input does.
    expect(input.headers.get("cookie")).toBe("session=abc");
  });

  it("refuses without a session", async () => {
    mocks.getSession.mockResolvedValue(null);
    validRequest();

    const outcome = await run(() =>
      approveConnectAction({
        oauthQuery: SIGNED_QUERY,
        locationId: LOCATION_X,
      }),
    );

    expect(outcome).toEqual({
      result: { serverError: CONNECT_ERROR_TEXT.not_signed_in },
    });
    expect(mocks.approveConnectRequest).not.toHaveBeenCalled();
  });

  it("refuses while the impersonation cookie is set, before reading the session", async () => {
    mocks.requestHeaders = new Headers({
      cookie: "session=abc; impersonated_user_id=someone-else",
    });
    signIn();
    adminOf(LOCATION_X);
    validRequest();

    const outcome = await run(() =>
      approveConnectAction({
        oauthQuery: SIGNED_QUERY,
        locationId: LOCATION_X,
      }),
    );

    expect(outcome).toEqual({
      result: { serverError: CONNECT_ERROR_TEXT.impersonating },
    });
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.approveConnectRequest).not.toHaveBeenCalled();
  });

  it("refuses a user who is admin of no location", async () => {
    signIn();
    adminOf();
    validRequest();

    const outcome = await run(() =>
      approveConnectAction({
        oauthQuery: SIGNED_QUERY,
        locationId: LOCATION_X,
      }),
    );

    expect(outcome).toEqual({
      result: { serverError: CONNECT_ERROR_TEXT.not_admin },
    });
    expect(mocks.approveConnectRequest).not.toHaveBeenCalled();
  });

  it("refuses an admin of location X approving for location Y", async () => {
    signIn();
    adminOf(LOCATION_X);
    validRequest();

    const outcome = await run(() =>
      approveConnectAction({
        oauthQuery: SIGNED_QUERY,
        locationId: LOCATION_Y,
      }),
    );

    expect(outcome).toEqual({
      result: { serverError: CONNECT_ERROR_TEXT.not_admin },
    });
    expect(mocks.listLocationsByRole).toHaveBeenCalledWith({
      personId: PERSON_ID,
      roles: ["location_admin"],
    });
    expect(mocks.approveConnectRequest).not.toHaveBeenCalled();
  });

  it("checks the session user's own person, not anyone named in the request", async () => {
    signIn();
    adminOf(LOCATION_X);
    validRequest();

    await run(() =>
      approveConnectAction({
        oauthQuery: SIGNED_QUERY,
        locationId: LOCATION_X,
      }),
    );

    expect(mocks.listPersons).toHaveBeenCalledWith({
      filter: { userId: USER_ID },
    });
  });

  it("refuses a tampered or expired signed query", async () => {
    signIn();
    adminOf(LOCATION_X);
    // `readConnectRequest` returns null when the signature does not verify
    // or has expired (core: verifyOAuthQueryParams).
    mocks.readConnectRequest.mockResolvedValue(null);

    const outcome = await run(() =>
      approveConnectAction({
        oauthQuery: SIGNED_QUERY.replace("sig=abc", "sig=forged"),
        locationId: LOCATION_X,
      }),
    );

    expect(outcome).toEqual({
      result: { serverError: CONNECT_ERROR_TEXT.invalid_request },
    });
    expect(mocks.approveConnectRequest).not.toHaveBeenCalled();
  });

  it("ignores form fields that try to supply a client id, scopes or a redirect address", async () => {
    signIn();
    adminOf(LOCATION_X);
    validRequest();

    const outcome = await run(() =>
      approveConnectAction({
        oauthQuery: SIGNED_QUERY,
        locationId: LOCATION_X,
        client_id: "attacker-client",
        clientId: "attacker-client",
        scope: "certificates:read certificate_holders:read",
        scopes: ["certificate_holders:read"],
        redirect_uri: "https://attacker.example/steal",
      } as never),
    );

    expect(outcome).toEqual({ redirectedTo: CODE_REDIRECT });
    const [input] = mocks.approveConnectRequest.mock.calls[0] ?? [];
    expect(Object.keys(input).sort()).toEqual([
      "displayName",
      "headers",
      "locationId",
      "oauthQuery",
    ]);
    expect(JSON.stringify(input)).not.toContain("attacker");
  });

  it("refuses a location id that is not a uuid, before anything else runs", async () => {
    signIn();
    const outcome = await run(() =>
      approveConnectAction({
        oauthQuery: SIGNED_QUERY,
        locationId: "not-a-uuid",
      }),
    );
    expect(outcome.result).toHaveProperty("validationErrors");
    expect(mocks.readConnectRequest).not.toHaveBeenCalled();
  });

  it("maps a refusal from core to a fixed text", async () => {
    signIn();
    adminOf(LOCATION_X);
    validRequest();
    mocks.approveConnectRequest.mockRejectedValue(
      new mocks.ConnectRequestError("provider_refused"),
    );

    const outcome = await run(() =>
      approveConnectAction({
        oauthQuery: SIGNED_QUERY,
        locationId: LOCATION_X,
      }),
    );

    expect(outcome).toEqual({
      result: { serverError: CONNECT_ERROR_TEXT.failed },
    });
  });

  it("never returns a library or database message to the browser", async () => {
    signIn();
    adminOf(LOCATION_X);
    validRequest();
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.approveConnectRequest.mockRejectedValue(
      new Error(
        'duplicate key value violates unique constraint "api_connection" (secret=s3cr3t)',
      ),
    );

    const outcome = await run(() =>
      approveConnectAction({
        oauthQuery: SIGNED_QUERY,
        locationId: LOCATION_X,
      }),
    );

    expect(outcome).toEqual({
      result: { serverError: CONNECT_ERROR_TEXT.failed },
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "s3cr3t",
    );
  });
});

describe("denyConnectAction (Weigeren)", () => {
  it("sends the browser back to the app with access_denied", async () => {
    signIn();
    validRequest();

    const outcome = await run(() =>
      denyConnectAction({ oauthQuery: SIGNED_QUERY }),
    );

    expect(outcome).toEqual({ redirectedTo: DENIED_REDIRECT });
    expect(mocks.denyConnectRequest).toHaveBeenCalledWith({
      headers: expect.any(Headers),
      oauthQuery: SIGNED_QUERY,
    });
  });

  it("refuses without a session", async () => {
    mocks.getSession.mockResolvedValue(null);
    validRequest();

    const outcome = await run(() =>
      denyConnectAction({ oauthQuery: SIGNED_QUERY }),
    );

    expect(outcome).toEqual({
      result: { serverError: CONNECT_ERROR_TEXT.not_signed_in },
    });
    expect(mocks.denyConnectRequest).not.toHaveBeenCalled();
  });

  it("refuses a tampered or expired signed query", async () => {
    signIn();
    mocks.readConnectRequest.mockResolvedValue(null);

    const outcome = await run(() =>
      denyConnectAction({ oauthQuery: SIGNED_QUERY }),
    );

    expect(outcome).toEqual({
      result: { serverError: CONNECT_ERROR_TEXT.invalid_request },
    });
    expect(mocks.denyConnectRequest).not.toHaveBeenCalled();
  });
});
