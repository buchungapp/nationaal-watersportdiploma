import {
  CURSOR_VERSION,
  CurrentPrincipal,
  encodeCursor,
  encodeProgramCursor,
  filterHash,
  makeOpenApiDocument,
  programFilterHash,
  SCOPE_CERTIFICATE_HOLDERS_READ,
} from "@nawadi/api-contract";
import { Effect } from "effect";
import { HttpApiBuilder, type OpenApi } from "effect/http-api";

import { CoreBridge, type IssuedPage } from "./core-bridge.ts";
import { apiError } from "./envelope.ts";
import { RequestContext } from "./request-context.ts";
import { TransportApi } from "./transport-api.ts";

type IssuedItem = IssuedPage["items"][number];

/**
 * The variant without holder data: `holder` keeps only its id, the number is
 * dropped. The fields are absent, not null.
 */
export function withoutHolderData({
  holder,
  number: _number,
  ...certificate
}: IssuedItem) {
  return { ...certificate, holder: { id: holder.id } };
}

let openApiDocument: OpenApi.OpenAPISpec | undefined;

export const partnerHandlers = HttpApiBuilder.group(
  TransportApi,
  "partner",
  (handlers) =>
    handlers
      .handle("listCertificates", ({ query }) =>
        Effect.gen(function* () {
          const principal = yield* CurrentPrincipal;
          const context = yield* RequestContext;
          const core = yield* CoreBridge;
          // The location comes from the resolved connection only, never
          // from the request.
          const page = yield* core.listIssued({
            locationIds: [principal.locationId],
            ...(query.issuedAfter === undefined
              ? {}
              : { issuedAfter: query.issuedAfter }),
            ...(query.issuedBefore === undefined
              ? {}
              : { issuedBefore: query.issuedBefore }),
            ...(query.cursor === undefined
              ? {}
              : {
                  after: {
                    issuedAt: query.cursor.issuedAt,
                    id: query.cursor.id,
                  },
                }),
            limit: query.limit,
          });
          const items = principal.scopes.includes(
            SCOPE_CERTIFICATE_HOLDERS_READ,
          )
            ? page.items
            : page.items.map(withoutHolderData);
          context.audit.itemCount = items.length;
          return {
            items,
            nextCursor:
              page.nextAfter === null
                ? null
                : encodeCursor({
                    v: CURSOR_VERSION,
                    issuedAt: page.nextAfter.issuedAt,
                    id: page.nextAfter.id,
                    f: filterHash(query),
                  }),
          };
        }),
      )
      .handle("getCurriculum", ({ params }) =>
        Effect.gen(function* () {
          const context = yield* RequestContext;
          const core = yield* CoreBridge;
          const result = yield* core.getCurriculum(params.id);
          if (!result)
            return yield* apiError(
              {
                code: "not_found",
                message: "No published curriculum has this ID.",
              },
              context.requestId,
            );
          return result;
        }),
      )
      .handle("listCurricula", ({ query }) =>
        Effect.gen(function* () {
          const context = yield* RequestContext;
          const core = yield* CoreBridge;
          const items = yield* core.listCurricula(query.ids.split(","));
          context.audit.itemCount = items.length;
          return { items, nextCursor: null };
        }),
      )
      .handle("listPrograms", ({ query }) =>
        Effect.gen(function* () {
          const context = yield* RequestContext;
          const core = yield* CoreBridge;
          const page = yield* core.listPrograms(query);
          context.audit.itemCount = page.items.length;
          return {
            items: page.items,
            nextCursor:
              page.nextAfter === null
                ? null
                : encodeProgramCursor({
                    v: CURSOR_VERSION,
                    ...page.nextAfter,
                    f: programFilterHash(query.course),
                  }),
          };
        }),
      )
      .handle("getConnection", () =>
        Effect.gen(function* () {
          const principal = yield* CurrentPrincipal;
          const { connection } = yield* RequestContext;
          if (connection === undefined)
            return yield* Effect.die(
              new Error("The transport admitted no connection"),
            );
          return {
            id: principal.connectionId,
            location: connection.location,
            scopes: principal.scopes,
            connectedAt: connection.connectedAt,
          };
        }),
      ),
);

export const documentHandlers = HttpApiBuilder.group(
  TransportApi,
  "document",
  (handlers) =>
    handlers.handle("getOpenApiDocument", () =>
      Effect.sync(() => {
        openApiDocument ??= makeOpenApiDocument();
        return openApiDocument as unknown as Record<string, unknown>;
      }),
    ),
);
