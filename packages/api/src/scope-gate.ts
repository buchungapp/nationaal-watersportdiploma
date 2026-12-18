import {
  CurrentPrincipal,
  getRequiredScope,
  ScopeGate,
} from "@nawadi/api-contract";
import { Effect, Layer, Option } from "effect";

import { apiError } from "./envelope.ts";
import { RequestContext } from "./request-context.ts";

/**
 * The scope gate: group-level middleware inside the bearer middleware. It
 * reads the scope the endpoint requires and refuses with 403 before the
 * request is decoded, so a connection without the scope learns nothing about
 * its query. An endpoint without a scope annotation is a defect (500), not an
 * open door; `requiresNoScope()` is the explicit "a live connection is
 * enough".
 */
export const scopeGateLayer = Layer.succeed(ScopeGate, (effect, { endpoint }) =>
  Effect.gen(function* () {
    const required = getRequiredScope(endpoint);
    if (required === undefined)
      return yield* Effect.die(
        new Error(`Endpoint ${endpoint.identifier} has no scope annotation`),
      );
    if (required === null) return yield* effect;
    const principal = yield* CurrentPrincipal;
    if (principal.scopes.includes(required)) return yield* effect;
    // The envelope renders the transport's request id; reading it here only
    // keeps the error value complete.
    const context = Option.getOrUndefined(
      yield* Effect.serviceOption(RequestContext),
    );
    return yield* apiError(
      {
        code: "forbidden",
        message: `The connection lacks the scope this operation requires: ${required}.`,
      },
      context?.requestId ?? "",
    );
  }),
);
