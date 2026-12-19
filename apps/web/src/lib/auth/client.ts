"use client";

import { emailOTPClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

// Same-origin: the handler lives at /api/auth on the site that serves the page.
export const authClient = createAuthClient({
  plugins: [emailOTPClient()],
});
