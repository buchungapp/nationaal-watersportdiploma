import type { CurrentPrincipal } from "@nawadi/api-contract";
import { Context } from "effect";

/** What a handler records for the request's log line. */
export interface RequestAudit {
  /** The number of items in the response. */
  itemCount?: number;
  /** The error code of the response, when it is an error. */
  code?: string;
}

/**
 * What the transport hands to HttpApi for one request. It is provided per
 * request through the web handler's context, never in a layer: a layer is
 * built once and would share one principal between requests.
 */
export class RequestContext extends Context.Service<
  RequestContext,
  {
    readonly requestId: string;
    /** Absent for the public document; the bearer middleware refuses without it. */
    readonly principal: CurrentPrincipal["Service"] | undefined;
    /** The location's summary for `GET /v1/connection`. */
    readonly connection:
      | {
          readonly location: {
            readonly id: string;
            readonly handle: string;
            readonly name: string;
          };
          readonly connectedAt: string;
        }
      | undefined;
    readonly audit: RequestAudit;
    /** Renders an unexpected failure: logs it and answers 500. */
    readonly respondToDefect: (cause: unknown) => Response;
  }
>()("@nawadi/api/RequestContext") {}
