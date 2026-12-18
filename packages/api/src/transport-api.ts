import { AppBearer, NwdApi } from "@nawadi/api-contract";
import { HttpApiMiddleware } from "effect/http-api";

import type { RequestContext } from "./request-context.ts";

/**
 * The one error path inside HttpApi: decoding failures, handler failures,
 * middleware refusals and defects all become the contract's envelope here.
 * Added last, so it runs first and wraps everything else.
 */
export class Envelope extends HttpApiMiddleware.Service<
  Envelope,
  { requires: RequestContext }
>()("@nawadi/api/Envelope") {}

/** The contract's API with the runtime's own outermost middleware. */
export const TransportApi = NwdApi.middleware(Envelope);

export interface Route {
  /** `group.endpoint`, the operation's name in the log. */
  readonly operation: string;
  /** Behind the bearer: needs a token and a connection. */
  readonly secured: boolean;
}

const routes = new Map<string, Route>();
for (const group of Object.values(TransportApi.groups))
  for (const endpoint of Object.values(group.endpoints))
    routes.set(`${endpoint.method} ${endpoint.path}`, {
      operation: endpoint.identifier,
      secured: endpoint.middlewares.has(AppBearer),
    });

/**
 * The declared operation for a method and path, or `undefined` (404). v1 has
 * no path parameters, so this is an exact match; a trailing slash is another
 * path.
 */
export function findRoute(method: string, pathname: string): Route | undefined {
  return routes.get(`${method} ${pathname}`);
}
