import { AppBearer, CurrentPrincipal } from "@nawadi/api-contract";
import { Cause, Context, Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import type { CoreBridge } from "./core-bridge.ts";
import {
  apiError,
  errorResponse,
  type Failure,
  failureOfApiError,
  isApiError,
  schemaDetails,
} from "./envelope.ts";
import { documentHandlers, partnerHandlers } from "./handlers.ts";
import { RequestContext } from "./request-context.ts";
import { scopeGateLayer } from "./scope-gate.ts";
import { Envelope, TransportApi } from "./transport-api.ts";

/** Request decoding failures are 400 with details; response encoding failures are defects. */
const DECODED_PARTS = {
  Params: "path",
  Query: "query",
  Headers: "header",
} as const;

/** Renders any failure inside HttpApi as the envelope. */
function render(error: unknown, context: RequestContext["Service"]): Response {
  const failure: Failure | undefined = isApiError(error)
    ? failureOfApiError(error)
    : HttpApiError.HttpApiSchemaError.is(error) && error.kind in DECODED_PARTS
      ? {
          code: "validation_failed",
          details: schemaDetails(
            DECODED_PARTS[error.kind as keyof typeof DECODED_PARTS],
            error.cause.issue,
          ),
        }
      : undefined;
  if (failure === undefined) return context.respondToDefect(error);
  context.audit.code = failure.code;
  return errorResponse(failure, context.requestId);
}

const envelopeLayer = Layer.succeed(Envelope, (effect) =>
  Effect.gen(function* () {
    const context = yield* RequestContext;
    return yield* effect.pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause)
          : Effect.succeed(
              HttpServerResponse.fromWeb(render(Cause.squash(cause), context)),
            ),
      ),
    );
  }),
);

/**
 * The bearer middleware trusts only the principal the transport admitted for
 * this request, and refuses (401) without one. The transport has already
 * verified the token and the connection.
 */
const appBearerLayer = Layer.succeed(AppBearer, {
  oauth2: (effect) =>
    Effect.gen(function* () {
      const context = Option.getOrUndefined(
        yield* Effect.serviceOption(RequestContext),
      );
      if (context?.principal === undefined)
        return yield* apiError(
          { code: "unauthorized" },
          context?.requestId ?? "",
        );
      return yield* Effect.provideService(
        effect,
        CurrentPrincipal,
        context.principal,
      );
    }),
});

export interface HttpApiHandler {
  readonly handle: (
    request: Request,
    context: RequestContext["Service"],
  ) => Promise<Response>;
  readonly dispose: () => Promise<void>;
}

/** HttpApi as a web handler, with the core bridge it is given. */
export function createHttpApi(core: Layer.Layer<CoreBridge>): HttpApiHandler {
  const api = HttpApiBuilder.layer(TransportApi).pipe(
    Layer.provide(
      Layer.mergeAll(partnerHandlers, documentHandlers).pipe(
        Layer.provide(
          Layer.mergeAll(envelopeLayer, appBearerLayer, scopeGateLayer, core),
        ),
      ),
    ),
    Layer.provide(HttpServer.layerServices),
  );
  // RequestContext is provided per request through the handler's context,
  // never in a layer: a layer is built once, and HttpApi merges build-time
  // services over request services, which would share one principal between
  // requests. Effect 4.2.1 types middleware requirements as layer
  // requirements, so they are marked as request requirements here. It also
  // types every handler requirement as a request requirement, although the
  // group layer captures the services it was built with (the core bridge
  // above) and provides them to its handlers; the pipeline tests run the
  // handlers through this layer.
  const requestScoped = api as Layer.Layer<
    Layer.Success<typeof api>,
    Layer.Error<typeof api>,
    | Exclude<
        Layer.Services<typeof api>,
        RequestContext | HttpRouter.Request<"Requires", CoreBridge>
      >
    | HttpRouter.Request<"Requires", RequestContext>
  >;
  // Effect's own request logger is off: it would write each request's
  // address, query string included, to the console. The transport writes the
  // one log line per request.
  const web = HttpRouter.toWebHandler(requestScoped, {
    disableLogger: true,
    // A semicolon belongs to the path segment. Only ? starts the query.
    routerConfig: { useSemicolonDelimiter: false },
  });
  return {
    handle: (request, context) =>
      web.handler(request, Context.make(RequestContext, context)),
    dispose: web.dispose,
  };
}
