import { notFoundResponse, requestIdOf } from "@nawadi/api/mount";

// Every path on the API host outside /v1 is rewritten here (see the
// rewrites in next.config.mjs), so nothing of the main site is served on
// that host. Answers the API's enveloped 404 without loading the API.
const handler = (request: Request) => notFoundResponse(requestIdOf(request));

export const GET = handler;
export const HEAD = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
