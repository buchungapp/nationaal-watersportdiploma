import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AuthError from "../../error";
import { EmailForm, OtpForm } from "./login-form";

const mocks = vi.hoisted(() => ({
  sendVerificationOtp: vi.fn(),
  signIn: vi.fn(),
  completeLogin: vi.fn(),
  push: vi.fn(),
}));

vi.mock("~/lib/auth/client", () => ({
  authClient: {
    emailOtp: { sendVerificationOtp: mocks.sendVerificationOtp },
    signIn: { emailOtp: mocks.signIn },
  },
}));
vi.mock("~/app/_actions/auth/complete-login-action", () => ({
  completeLoginAction: mocks.completeLogin,
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: mocks.push }),
}));

// jsdom has no ResizeObserver; the code input (input-otp) needs one.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const NO_CONNECTION =
  "Er is iets misgegaan. Controleer je internetverbinding en probeer het opnieuw.";

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
});

afterEach(() => {
  cleanup();
});

async function submitCode(code = "123456") {
  const input = document.querySelector<HTMLInputElement>('input[name="otp"]');
  const form = input?.closest("form");
  if (!input || !form) throw new Error("no code form");
  await act(async () => {
    fireEvent.change(input, { target: { value: code } });
    fireEvent.submit(form);
  });
}

describe("OtpForm", () => {
  it("after a correct code, a failed redirect says the person is logged in", async () => {
    mocks.signIn.mockResolvedValue({ data: {}, error: null });
    mocks.completeLogin.mockResolvedValue({ serverError: "failed" });

    render(<OtpForm email="zeiler@example.com" next="/koppelen?x=1" />);
    await submitCode();

    expect(screen.getByRole("status")).toHaveTextContent(
      "Je bent ingelogd, maar doorsturen is niet gelukt.",
    );
    expect(screen.getByRole("link", { name: "Ga verder" })).toHaveAttribute(
      "href",
      "/koppelen?x=1",
    );
    expect(screen.queryByText(/pincode/i)).toBeNull();
  });

  it("after a correct code, an unreachable server also says so", async () => {
    mocks.signIn.mockResolvedValue({ data: {}, error: null });
    mocks.completeLogin.mockRejectedValue(new TypeError("Failed to fetch"));

    render(<OtpForm email="zeiler@example.com" />);
    await submitCode();

    expect(screen.getByRole("link", { name: "Ga verder" })).toHaveAttribute(
      "href",
      "/profiel",
    );
  });

  it("shows a message in the form when checking the code gets no answer", async () => {
    mocks.signIn.mockRejectedValue(new TypeError("Failed to fetch"));

    render(<OtpForm email="zeiler@example.com" />);
    await submitCode();

    expect(screen.getByText(NO_CONNECTION)).toBeInTheDocument();
    expect(mocks.completeLogin).not.toHaveBeenCalled();
  });
});

describe("EmailForm", () => {
  it("shows a message in the form when requesting a code gets no answer", async () => {
    mocks.sendVerificationOtp.mockRejectedValue(
      new TypeError("Failed to fetch"),
    );

    render(<EmailForm />);
    const input = screen.getByRole("textbox");
    await act(async () => {
      fireEvent.change(input, { target: { value: "zeiler@example.com" } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);
    });

    expect(screen.getByText(NO_CONNECTION)).toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();
  });
});

describe("the (auth) error page", () => {
  it("offers to try again without showing the error", () => {
    const reset = vi.fn();
    render(<AuthError error={new Error("secret detail")} reset={reset} />);

    expect(screen.queryByText(/secret detail/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Opnieuw proberen" }));
    expect(reset).toHaveBeenCalled();
  });
});
