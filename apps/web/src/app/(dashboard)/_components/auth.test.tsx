import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LogOutDropdownItem } from "./auth";

const mocks = vi.hoisted(() => ({
  signOut: vi.fn(),
  toastError: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("~/lib/auth/client", () => ({
  authClient: { signOut: mocks.signOut },
}));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));
// The dropdown needs a menu around it; a button is enough here.
vi.mock("./dropdown", () => ({
  DropdownItem: ({
    onClick,
    children,
  }: PropsWithChildren<{ onClick: () => void }>) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
}));

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
});
afterEach(() => {
  cleanup();
});

describe("LogOutDropdownItem", () => {
  it("says so when logging out gets no answer", async () => {
    mocks.signOut.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<LogOutDropdownItem>Afmelden</LogOutDropdownItem>);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Afmelden" }));
    });

    expect(mocks.toastError).toHaveBeenCalledWith(
      "Er is iets misgegaan bij het afmelden.",
    );
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("goes to the home page after logging out", async () => {
    mocks.signOut.mockResolvedValue({ data: { success: true }, error: null });
    render(<LogOutDropdownItem>Afmelden</LogOutDropdownItem>);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Afmelden" }));
    });

    expect(mocks.push).toHaveBeenCalledWith("/");
    expect(mocks.toastError).not.toHaveBeenCalled();
  });
});
