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

// Match a single nonempty segment. Effect validates its UUID after admission.
export function findRoute(method: string, pathname: string): Route | undefined {
  const path = pathname.replace(
    /^\/v1\/curricula\/[^/]+$/u,
    "/v1/curricula/:id",
  );
  return routes.get(`${method} ${path}`);
}
