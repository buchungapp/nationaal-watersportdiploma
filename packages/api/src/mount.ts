/**
 * The light half of the API: what the web app's route needs while the API is
 * switched off. It imports only the contract's constants (no `effect`, no
 * core, no database), so a disabled API costs nothing to load. A test pins
 * that boundary.
 */
import { randomUUID } from "node:crypto";

import {
  ERRORS_DOC_URL,
  PRIVATE_CACHE_CONTROL,
  REQUEST_ID_HEADER,
  REQUEST_ID_PATTERN,
} from "@nawadi/api-contract/constants";

/** The caller's request id when it is 1 to 128 characters of `[\w.-]`, otherwise a new uuid. */
export function requestIdOf(request: Request): string {
  const supplied = request.headers.get(REQUEST_ID_HEADER);
  return supplied !== null && REQUEST_ID_PATTERN.test(supplied)
    ? supplied
    : randomUUID();
}

/** Headers on every response except the OpenAPI document. No CORS headers: the API is called from servers. */
export function standardHeaders(requestId: string): Headers {
  return new Headers({
    [REQUEST_ID_HEADER]: requestId,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": PRIVATE_CACHE_CONTROL,
  });
}

/**
 * An enveloped error built without the contract's schemas, for the mount and
 * the API host's fallback route. A test checks the output against the schemas.
 */
function plainErrorResponse(
  status: 404 | 500,
  code: "not_found" | "internal_error",
  message: string,
  requestId: string,
): Response {
  const headers = standardHeaders(requestId);
  headers.set("Content-Type", "application/json");
  return new Response(
    JSON.stringify({
      error: {
        code,
        message,
        docUrl: `${ERRORS_DOC_URL}#${code}`,
        requestId,
      },
    }),
    { status, headers },
  );
}

/** The enveloped 404, for the switched-off API and for every path on the API host outside `/v1`. */
export const notFoundResponse = (requestId: string): Response =>
  plainErrorResponse(
    404,
    "not_found",
    "There is no such operation.",
    requestId,
  );

/** What the lazily loaded runtime offers the mount. */
export interface ApiRuntime {
  readonly handleRequest: (
    request: Request,
    options: { readonly defer: (task: () => Promise<void>) => void },
  ) => Promise<Response>;
}

/**
 * Reads the switch. `API_V1_ENABLED=1` (or `true`) turns the API on; anything
 * else, including unset, leaves it off. Production only, never Preview
 * (section 12 of the build spec).
 */
export function apiEnabled(
  environment: Readonly<Record<string, string | undefined>>,
): boolean {
  const value = environment.API_V1_ENABLED;
  return value === "1" || value === "true";
}

/**
 * The route handler of `app/api/v1/[[...path]]`. With the switch off it
 * answers the enveloped 404 and never calls `load`. With it on, it strips the
 * `/api` prefix (the host rewrite sends `api.<domain>/v1/...` to
 * `/api/v1/...`) and hands the request to the runtime, which is loaded on
 * first use. `defer` is Next's `after()`.
 */
export function createApiMount(options: {
  readonly enabled: () => boolean;
  readonly load: () => Promise<ApiRuntime>;
  readonly defer: (task: () => Promise<void>) => void;
  /**
   * Called when the runtime cannot be loaded or throws, with the request id
   * (the caller's own when it matches `REQUEST_ID_PATTERN`) and the error
   * class; never with other request data.
   */
  readonly report?: (
    event: string,
    fields: Record<string, string | undefined>,
  ) => void;
}) {
  return async (request: Request): Promise<Response> => {
    const requestId = requestIdOf(request);
    if (!options.enabled()) return notFoundResponse(requestId);
    const url = new URL(request.url);
    url.pathname = url.pathname.replace(/^\/api(?=\/v1(?:\/|$))/, "");
    // v1 has no operation that reads a body, so the body is not forwarded.
    const headers = new Headers(request.headers);
    // The runtime keeps this id, so a failure here and there carry the same one.
    headers.set(REQUEST_ID_HEADER, requestId);
    const forwarded = new Request(url, {
      method: request.method,
      headers,
      signal: request.signal,
    });
    try {
      const runtime = await options.load();
      return await runtime.handleRequest(forwarded, { defer: options.defer });
    } catch (error) {
      options.report?.("api_mount_failure", {
        request_id: requestId,
        error_class: error instanceof Error ? error.name : typeof error,
      });
      return plainErrorResponse(
        500,
        "internal_error",
        "An unexpected error occurred. Quote the requestId when reporting it.",
        requestId,
      );
    }
  };
}
