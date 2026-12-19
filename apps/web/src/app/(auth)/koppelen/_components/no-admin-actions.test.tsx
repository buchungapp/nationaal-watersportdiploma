// "Inloggen met een ander account" on the connect page: a failed sign-out
// shows a message and gives the buttons back. The actions and the auth
// client are mocked.
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ signOut: vi.fn() }));

vi.mock("~/app/_actions/connect/connect-actions", () => ({
  denyConnectAction: vi.fn(),
}));
vi.mock("~/lib/auth/client", () => ({
  authClient: { signOut: mocks.signOut },
}));

import { NoAdminActions } from "./no-admin-actions";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("NoAdminActions", () => {
  it.each([
    ["rejects (network failure)", () => Promise.reject(new TypeError("fetch"))],
    [
      "answers with an error",
      () => Promise.resolve({ error: { status: 500 } }),
    ],
  ])("gives the buttons back when the sign-out %s", async (_, signOut) => {
    mocks.signOut.mockImplementation(signOut);
    render(<NoAdminActions appName="Planner" oauthQuery="sig=abc" />);

    await userEvent.click(
      screen.getByRole("button", { name: "Inloggen met een ander account" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Dat is niet gelukt. Probeer het opnieuw.",
    );
    expect(
      screen.getByRole("button", { name: "Inloggen met een ander account" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Terug naar Planner" }),
    ).toBeEnabled();
  });
});
