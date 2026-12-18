import { Auth } from "@nawadi/core";
import { toNextJsHandler } from "better-auth/next-js";

// Every login request (code request, sign-in, sign-out, session) goes through
// Better Auth's HTTP handler, which applies its rate limiter. An unexpected
// error is logged without its message (it can carry credentials).
export const { GET, POST } = toNextJsHandler((request) =>
  Auth.handleAuthRequest(request),
);
