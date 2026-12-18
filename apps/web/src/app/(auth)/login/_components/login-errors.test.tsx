import { describe, expect, it } from "vitest";
import { loginErrorMessage, verifyErrorMessage } from "./login-errors";

describe("verifyErrorMessage", () => {
  it.each([
    [
      { status: 400, code: "INVALID_OTP" },
      "Onjuiste pincode. Probeer het opnieuw.",
    ],
    [
      { status: 400, code: "OTP_EXPIRED" },
      "Deze pincode is verlopen. Vraag een nieuwe pincode aan.",
    ],
    [
      { status: 403, code: "TOO_MANY_ATTEMPTS" },
      "Te veel onjuiste pogingen. Vraag een nieuwe pincode aan.",
    ],
    [{ status: 429 }, "Te veel pogingen. Probeer het over een minuut opnieuw."],
    // Creating the account failed after the code was used (an invitation
    // created the address at the same moment): Better Auth answers 500.
    [{ status: 500 }, "Er is iets misgegaan. Vraag een nieuwe pincode aan."],
    [
      { status: 422, code: "FAILED_TO_CREATE_USER" },
      "Er is iets misgegaan. Vraag een nieuwe pincode aan.",
    ],
  ])("maps %j", (error, message) => {
    expect(verifyErrorMessage(error)).toBe(message);
  });
});

describe("loginErrorMessage", () => {
  it.each([
    [{ status: 429 }, "Te veel pogingen. Probeer het over een minuut opnieuw."],
    [{ status: 400 }, "Ongeldig e-mailadres"],
    [{ status: 500 }, "Er is iets misgegaan. Probeer het opnieuw."],
  ])("maps %j", (error, message) => {
    expect(loginErrorMessage(error)).toBe(message);
  });
});
