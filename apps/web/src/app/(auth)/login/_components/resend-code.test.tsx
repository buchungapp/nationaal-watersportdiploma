import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordCodeRequest, secondsUntilNewCode } from "./code-request-time";
import { ResendCode } from "./login-form";

const mocks = vi.hoisted(() => ({ sendVerificationOtp: vi.fn() }));

vi.mock("~/lib/auth/client", () => ({
  authClient: {
    emailOtp: { sendVerificationOtp: mocks.sendVerificationOtp },
  },
}));
vi.mock("~/app/_actions/auth/complete-login-action", () => ({
  completeLoginAction: vi.fn(),
}));

const email = "zeiler@example.com";
const start = new Date("2026-06-01T10:00:00Z").getTime();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(start);
  sessionStorage.clear();
  mocks.sendVerificationOtp.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("code request time", () => {
  it("counts down a minute from the request that sent a code", () => {
    recordCodeRequest("Zeiler@Example.com", start);
    expect(secondsUntilNewCode(email, start + 20_500)).toBe(40);
    // A request inside the minute sent nothing; the minute does not restart.
    recordCodeRequest(email, start + 30_000);
    expect(secondsUntilNewCode(email, start + 59_000)).toBe(1);
    expect(secondsUntilNewCode(email, start + 60_000)).toBe(0);
    expect(secondsUntilNewCode("ander@example.com", start + 1_000)).toBe(0);

    recordCodeRequest(email, start + 61_000);
    expect(secondsUntilNewCode(email, start + 61_000)).toBe(60);
  });
});

describe("ResendCode", () => {
  it("waits until the minute since the last code has passed", async () => {
    recordCodeRequest(email, start - 20_000);
    mocks.sendVerificationOtp.mockResolvedValue({ data: {}, error: null });

    render(<ResendCode email={email} />);
    const button = screen.getByRole("button");
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Opnieuw versturen kan over 40 seconden");

    await act(async () => {
      vi.advanceTimersByTime(40_000);
    });
    expect(button).toBeEnabled();
    expect(button).toHaveTextContent("Pincode opnieuw versturen");

    await act(async () => {
      fireEvent.click(button);
    });
    expect(mocks.sendVerificationOtp).toHaveBeenCalledWith({
      email,
      type: "sign-in",
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "We hebben de pincode opnieuw verstuurd.",
    );
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("over 60 seconden");
  });

  it("says so when the request does not reach the server", async () => {
    mocks.sendVerificationOtp.mockRejectedValue(
      new TypeError("Failed to fetch"),
    );

    render(<ResendCode email={email} />);
    const button = screen.getByRole("button");
    await act(async () => {
      fireEvent.click(button);
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Er is iets misgegaan. Controleer je internetverbinding en probeer het opnieuw.",
    );
    expect(button).toBeEnabled();
  });
});
