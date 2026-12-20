import { Context, Schema } from "effect";
import { OpenApi } from "effect/http-api";

import {
  SCOPE_CERTIFICATE_HOLDERS_READ,
  SCOPE_CERTIFICATES_READ,
} from "./constants.ts";

/** Every scope an app can be granted, with the text partners see in OpenAPI. */
export const SCOPES = {
  [SCOPE_CERTIFICATES_READ]:
    "Read the issued certificates of the connected location, including the modules on each certificate.",
  [SCOPE_CERTIFICATE_HOLDERS_READ]:
    "Also read the holder's first name, last name, date of birth and the certificate number.",
} as const;

export type Scope = keyof typeof SCOPES;

export const SCOPE_NAMES = Object.keys(SCOPES) as ReadonlyArray<Scope>;

export const Scope = Schema.Literals([
  SCOPE_CERTIFICATES_READ,
  SCOPE_CERTIFICATE_HOLDERS_READ,
]).annotate({
  identifier: "Scope",
  description: "A permission granted to an app on a connection.",
});

/**
 * The name of the OAuth security scheme in OpenAPI and of the security entry
 * of the bearer middleware. Both must be the same for the scopes to land on
 * the right requirement.
 */
export const SECURITY_SCHEME = "oauth2";

/**
 * The scope an endpoint behind the bearer middleware requires: a scope, or
 * `null` for "a live connection is enough". An endpoint behind the bearer
 * middleware without this annotation is a defect, not an open door: read it
 * with {@link getRequiredScope}.
 */
export class RequiredScope extends Context.Service<
  RequiredScope,
  Scope | null
>()("@nawadi/api-contract/RequiredScope") {}

const scopeAnnotations = (scope: Scope | null): Context.Context<never> =>
  Context.add(
    Context.make(RequiredScope, scope),
    OpenApi.Transform,
    (generated) => {
      const operation = generated as OpenApi.OpenAPISpecOperation;
      return {
        ...operation,
        security: operation.security.map((requirement) =>
          Object.hasOwn(requirement, SECURITY_SCHEME)
            ? {
                ...requirement,
                [SECURITY_SCHEME]: scope === null ? [] : [scope],
              }
            : requirement,
        ),
      };
    },
  );

/**
 * Annotates an endpoint with the scope it requires. The runtime gate reads it
 * and the OpenAPI document lists it in the operation's `security`. Apply with
 * `endpoint.annotateMerge(requiresScope(...))`.
 */
export const requiresScope = (scope: Scope): Context.Context<never> =>
  scopeAnnotations(scope);

/**
 * Annotates an endpoint that needs the bearer and a live connection but no
 * scope. Explicit, so a forgotten annotation stays distinguishable from a
 * deliberate "no scope".
 */
export const requiresNoScope = (): Context.Context<never> =>
  scopeAnnotations(null);

/**
 * The scope requirement on an endpoint's annotations: a scope, `null` for an
 * endpoint marked with {@link requiresNoScope}, or `undefined` when the
 * endpoint carries no annotation at all, which a runtime gate must treat as a
 * defect.
 */
export const getRequiredScope = (endpoint: {
  readonly annotations: Context.Context<never>;
}): Scope | null | undefined =>
  Context.getOrUndefined(endpoint.annotations, RequiredScope);
