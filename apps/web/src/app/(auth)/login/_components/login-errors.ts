// Dutch messages for the errors Better Auth's client returns to the login
// forms. Kept apart from the forms so the mapping can be tested.

export type AuthClientError = { status: number; code?: string };

const TOO_MANY_REQUESTS =
  "Te veel pogingen. Probeer het over een minuut opnieuw.";
export const SOMETHING_WENT_WRONG =
  "Er is iets misgegaan. Probeer het opnieuw.";
const REQUEST_NEW_CODE = "Er is iets misgegaan. Vraag een nieuwe pincode aan.";
/** No answer from the server at all, for instance without a connection. */
export const REQUEST_FAILED =
  "Er is iets misgegaan. Controleer je internetverbinding en probeer het opnieuw.";

/** For requesting a code. */
export function loginErrorMessage(error: AuthClientError) {
  if (error.status === 429) {
    return TOO_MANY_REQUESTS;
  }

  if (error.status === 400) {
    return "Ongeldig e-mailadres";
  }

  return SOMETHING_WENT_WRONG;
}

/**
 * For submitting a code. Any error we do not recognise may come after the
 * code was used up (for instance an invitation creating the same address at
 * the moment of first login, which makes creating the account fail), so the
 * only safe advice is to request a new code; retrying the same one fails.
 */
export function verifyErrorMessage(error: AuthClientError) {
  switch (error.code) {
    case "INVALID_OTP":
      return "Onjuiste pincode. Probeer het opnieuw.";
    case "OTP_EXPIRED":
      return "Deze pincode is verlopen. Vraag een nieuwe pincode aan.";
    case "TOO_MANY_ATTEMPTS":
      return "Te veel onjuiste pogingen. Vraag een nieuwe pincode aan.";
  }

  if (error.status === 429) {
    return TOO_MANY_REQUESTS;
  }

  return REQUEST_NEW_CODE;
}
