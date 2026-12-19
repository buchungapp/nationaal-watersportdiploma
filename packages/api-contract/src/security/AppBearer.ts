import { Context } from "effect";
import { HttpApiMiddleware, HttpApiSecurity, OpenApi } from "effect/http-api";

import { Forbidden, Unauthorized } from "../errors.ts";
import { type Scope, SECURITY_SCHEME } from "../scopes.ts";

/**
 * Who is calling: the app behind the token and the connection named in the
 * `NWD-Connection` header, already checked by the transport.
 */
export class CurrentPrincipal extends Context.Service<
  CurrentPrincipal,
  {
    readonly appId: string;
    readonly connectionId: string;
    readonly locationId: string;
    /** The scopes granted on the connection. */
    readonly scopes: ReadonlyArray<Scope>;
  }
>()("@nawadi/api-contract/CurrentPrincipal") {}

/**
 * The bearer token of an app, obtained with the client credentials grant.
 * The transport verifies the token and the connection before HttpApi runs;
 * this middleware hands the result to handlers and declares the security
 * scheme for OpenAPI, where it becomes the `oauth2` scheme.
 */
export class AppBearer extends HttpApiMiddleware.Service<
  AppBearer,
  { provides: CurrentPrincipal; requires: never }
>()("@nawadi/api-contract/AppBearer", {
  security: {
    [SECURITY_SCHEME]: HttpApiSecurity.bearer.pipe(
      HttpApiSecurity.annotate(
        OpenApi.Description,
        "An access token from the client credentials grant.",
      ),
    ),
  },
  error: Unauthorized,
}) {}

/**
 * Checks that the connection has the scope the endpoint requires, before the
 * request is decoded. It reads the requirement with `getRequiredScope`; an
 * endpoint without one is a defect. Runs after {@link AppBearer}.
 */
export class ScopeGate extends HttpApiMiddleware.Service<
  ScopeGate,
  { requires: CurrentPrincipal }
>()("@nawadi/api-contract/ScopeGate", {
  error: Forbidden,
}) {}
