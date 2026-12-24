// cspell:ignore unstub
// The public pages are prerendered, so the parts of their layout that depend
// on the visitor read the session in the browser.
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ useSession: vi.fn(), fetch: vi.fn() }));

vi.mock("~/lib/auth/client", () => ({
  authClient: { useSession: mocks.useSession },
}));
vi.mock("~/app/(dashboard)/_components/impersonation-bar", () => ({
  ImpersonationBar: (props: {
    isImpersonating: boolean;
    onChange?: () => void;
  }) => (
    <button type="button" onClick={props.onChange}>
      {props.isImpersonating ? "Impersonatie actief" : "Impersoneren"}
    </button>
  ),
}));

const { AccountLink } = await import(
  "~/app/(public)/_components/header/account-link"
);
const { PublicImpersonationBar } = await import(
  "~/app/(public)/_components/public-impersonation-bar"
);

const session = { user: { id: "user-1", email: "zeiler@example.com" } };

function renderBar() {
  return render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <PublicImpersonationBar />
    </SWRConfig>,
  );
}

beforeEach(() => {
  mocks.useSession.mockReset();
  mocks.fetch.mockReset();
  vi.stubGlobal("fetch", mocks.fetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("account link", () => {
  it("is a login link in the prerendered HTML", () => {
    mocks.useSession.mockReturnValue({ data: null, isPending: true });

    const html = renderToString(<AccountLink />);

    expect(html).toContain('href="/login"');
    expect(html).toContain("Login");
  });

  it("leads a visitor with a session to their profile", () => {
    mocks.useSession.mockReturnValue({ data: session, isPending: false });

    render(<AccountLink />);

    expect(
      screen.getByRole("link", { name: "Account" }).getAttribute("href"),
    ).toBe("/profiel?_cacheBust=1");
  });
});

describe("impersonation bar on the public pages", () => {
  it("asks the server nothing without a session", () => {
    mocks.useSession.mockReturnValue({ data: null, isPending: false });

    const { container } = renderBar();

    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe("");
  });

  it("stays hidden when the server answers null", async () => {
    mocks.useSession.mockReturnValue({ data: session, isPending: false });
    mocks.fetch.mockResolvedValue(Response.json(null));

    renderBar();

    // Longer than the bar takes to appear once the answer is in.
    await expect(
      screen.findByRole("button", {}, { timeout: 300 }),
    ).rejects.toThrow();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("shows the bar to an admin and refreshes it after a change", async () => {
    mocks.useSession.mockReturnValue({ data: session, isPending: false });
    mocks.fetch.mockResolvedValueOnce(Response.json({ isImpersonating: true }));
    mocks.fetch.mockResolvedValueOnce(
      Response.json({ isImpersonating: false }),
    );

    renderBar();

    (await screen.findByText("Impersonatie actief")).click();
    await screen.findByText("Impersoneren");
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });
});
