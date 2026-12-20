// The staff screens for API apps: what the dialogs show when an action
// answers without the new secret, when a redirect address is invalid, and
// when the clipboard is missing. The server actions and the toasts are
// mocked.
//
// cspell:ignore unstub
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createApiAppAction: vi.fn(),
  rotateApiAppSecretAction: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("~/app/_actions/secretariat/api-app-actions", () => ({
  createApiAppAction: mocks.createApiAppAction,
  rotateApiAppSecretAction: mocks.rotateApiAppSecretAction,
  suspendApiAppAction: vi.fn(),
  resumeApiAppAction: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { error: mocks.toastError, success: vi.fn() },
}));

import AppsTable, { type ApiAppRow } from "./apps-table";
import CreateAppDialog from "./create-app-dialog";
import { CredentialsDialog } from "./credentials-dialog";

/**
 * An action result, a moment later. `useAction` marks itself executing in a
 * timeout, so a result that arrives sooner leaves it executing for good.
 */
function later(result: unknown) {
  return () => new Promise((resolve) => setTimeout(() => resolve(result), 10));
}

const APP: ApiAppRow = {
  id: "00000000-0000-4000-8000-0000000000a1",
  name: "Planner",
  vendorName: "Planner BV",
  contactEmail: "dev@planner.example",
  oauthClientId: "client-1",
  maxScopes: ["certificates:read"],
  redirectUris: ["https://planner.example/callback"],
  liveConnections: 1,
  suspendedAt: null,
};

async function fillAndSubmitCreateForm() {
  await userEvent.click(screen.getByRole("button", { name: "App toevoegen" }));
  await userEvent.type(screen.getByLabelText("Naam van de app"), "Planner");
  await userEvent.type(screen.getByLabelText("Leverancier"), "Planner BV");
  await userEvent.type(
    screen.getByLabelText("Contactadres"),
    "dev@planner.example",
  );
  await userEvent.type(
    screen.getByLabelText("Redirect-adressen"),
    "https://planner.example/callback{enter}http://planner.example/callback",
  );
  const submit = screen
    .getAllByRole("button", { name: "App toevoegen" })
    .at(-1);
  if (!submit) throw new Error("no submit button");
  await userEvent.click(submit);
}

beforeEach(() => {
  vi.clearAllMocks();
  // Headless UI's menus measure themselves; jsdom has no ResizeObserver.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CreateAppDialog", () => {
  it("shows the message of an invalid redirect address in the list", async () => {
    mocks.createApiAppAction.mockImplementation(
      later({
        validationErrors: {
          redirectUris: {
            1: {
              _errors: [
                "Elk adres moet met https:// beginnen. Alleen http://localhost en http://127.0.0.1 mogen zonder https.",
              ],
            },
          },
        },
      }),
    );
    render(<CreateAppDialog />);

    await fillAndSubmitCreateForm();

    expect(
      await screen.findByText(
        "Elk adres moet met https:// beginnen. Alleen http://localhost en http://127.0.0.1 mogen zonder https.",
      ),
    ).toBeInTheDocument();
  });

  it("says so when the app was added but no secret came back", async () => {
    mocks.createApiAppAction.mockImplementation(later({}));
    render(<CreateAppDialog />);

    await fillAndSubmitCreateForm();

    await vi.waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        expect.stringContaining("Planner is toegevoegd"),
      ),
    );
    // The form is closed: submitting again would add a second app.
    await vi.waitFor(() =>
      expect(screen.queryByText("Naam van de app")).not.toBeInTheDocument(),
    );
  });

  it("shows the secret once when the app is added", async () => {
    mocks.createApiAppAction.mockImplementation(
      later({
        data: { clientId: "client-1", clientSecret: "secret-1" },
      }),
    );
    render(<CreateAppDialog />);

    await fillAndSubmitCreateForm();

    expect(await screen.findByDisplayValue("secret-1")).toBeInTheDocument();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });
});

describe("AppsTable", () => {
  it("says so when a new secret was made but did not come back", async () => {
    mocks.rotateApiAppSecretAction.mockImplementation(later({}));
    render(<AppsTable apps={[APP]} />);

    await userEvent.click(
      screen.getByRole("button", { name: "Acties voor Planner" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Nieuwe secret" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Secret vervangen" }),
    );

    await vi.waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "De nieuwe secret kon niet worden getoond. Maak opnieuw een nieuwe secret aan.",
      ),
    );
  });
});

describe("CredentialsDialog", () => {
  const credentials = {
    appName: "Planner",
    clientId: "client-1",
    clientSecret: "secret-1",
  };

  it("does not say copied when there is no clipboard", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    render(<CredentialsDialog credentials={credentials} onClose={vi.fn()} />);

    await userEvent.click(
      screen.getByRole("button", { name: "Client secret kopiëren" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Kopiëren is niet gelukt",
    );
    expect(screen.queryByText("Gekopieerd")).not.toBeInTheDocument();
  });

  it("says copied when the clipboard takes the value", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<CredentialsDialog credentials={credentials} onClose={vi.fn()} />);

    await userEvent.click(
      screen.getByRole("button", { name: "Client secret kopiëren" }),
    );

    expect(writeText).toHaveBeenCalledWith("secret-1");
    expect(await screen.findByText("Gekopieerd")).toBeInTheDocument();
  });
});
