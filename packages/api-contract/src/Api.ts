import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  OpenApi,
} from "effect/http-api";

import { API_ORIGIN } from "./constants.ts";
import {
  ConnectionInactive,
  InternalError,
  NotFound,
  RateLimited,
  ServiceUnavailable,
  ValidationFailed,
} from "./errors.ts";
import { transformOpenApi } from "./openapi-transform.ts";
import {
  CertificatePage,
  Connection,
  ConnectionHeaders,
  Curriculum,
  CurriculumBatch,
  ListCertificatesQuery,
  ListCurriculaQuery,
  ListProgramsQuery,
  ProgramPage,
  Uuid,
} from "./schemas.ts";
import { requiresNoScope, requiresScope } from "./scopes.ts";
import { AppBearer, ScopeGate } from "./security/AppBearer.ts";

/** Errors any operation behind the bearer can answer, besides 401 and 403 forbidden from the middleware. */
const commonErrors = [
  ValidationFailed,
  ConnectionInactive,
  NotFound,
  RateLimited,
  InternalError,
  ServiceUnavailable,
] as const;

/**
 * The operations an app calls with its token. The scope gate is added first
 * so that it runs inside the bearer: middleware added later runs earlier.
 */
export class PartnerGroup extends HttpApiGroup.make("partner", {
  topLevel: true,
})
  .add(
    HttpApiEndpoint.get("listCertificates", "/certificates", {
      headers: ConnectionHeaders,
      query: ListCertificatesQuery,
      success: CertificatePage,
      error: commonErrors,
    })
      .annotateMerge(requiresScope("certificates:read"))
      .annotateMerge(
        OpenApi.annotations({
          summary: "List certificates",
          description:
            "Lists the issued, not withdrawn, already visible certificates of the connection's location, sorted by issuedAt ascending, then id. Every item includes the holder ID, curriculum ID and awarded module IDs. The holder name, date of birth and certificate number are included only with certificate_holders:read. Page with nextCursor and repeat the same filters.",
        }),
      ),
    HttpApiEndpoint.get("getCurriculum", "/curricula/:id", {
      params: { id: Uuid },
      // An empty Effect struct accepts extra keys. No query value is valid here.
      query: Schema.Record(Schema.String, Schema.Never),
      headers: ConnectionHeaders,
      success: Curriculum,
      error: commonErrors,
    })
      .annotateMerge(requiresNoScope())
      .annotateMerge(
        OpenApi.annotations({
          summary: "Get a curriculum",
          description:
            "Returns a published curriculum revision, including its modules, competencies and Dutch requirements. Superseded revisions remain available. Requires a live school connection.",
        }),
      ),
    HttpApiEndpoint.get("listCurricula", "/curricula", {
      query: ListCurriculaQuery,
      headers: ConnectionHeaders,
      success: CurriculumBatch,
      error: commonErrors,
    })
      .annotateMerge(requiresNoScope())
      .annotateMerge(
        OpenApi.annotations({
          summary: "List curricula by ID",
          description:
            "Returns published curriculum revisions. Unknown and unpublished IDs are omitted. Each revision appears once. Match the returned items by ID. The order of items is unspecified. Requires a live school connection. When ids is supplied, nextCursor is always null.",
        }),
      ),
    HttpApiEndpoint.get("listPrograms", "/programs", {
      query: ListProgramsQuery,
      headers: ConnectionHeaders,
      success: ProgramPage,
      error: commonErrors,
    })
      .annotateMerge(requiresNoScope())
      .annotateMerge(
        OpenApi.annotations({
          summary: "List programmes",
          description:
            "Lists each programme with its current published curriculum, grouped by course and ordered within the course by degree rank and programme ID. Requires a live school connection.",
        }),
      ),
    HttpApiEndpoint.get("getConnection", "/connection", {
      headers: ConnectionHeaders,
      success: Connection,
      error: commonErrors,
    })
      .annotateMerge(requiresNoScope())
      .annotateMerge(
        OpenApi.annotations({
          summary: "Get the connection",
          description:
            "Returns the connection named in NWD-Connection: the location it stands for, the scopes in effect for this connection (those the school approved that the token and the app also carry) and when it was made. Needs no scope beyond a live connection.",
        }),
      ),
  )
  .middleware(ScopeGate)
  .middleware(AppBearer)
  .annotateMerge(
    OpenApi.annotations({ title: "Certificates, programmes and connections" }),
  ) {}

/** The public OpenAPI document; no credential and no connection header. */
export class DocumentGroup extends HttpApiGroup.make("document", {
  topLevel: true,
})
  .add(
    HttpApiEndpoint.get("getOpenApiDocument", "/openapi.json", {
      success: Schema.Record(Schema.String, Schema.Unknown).annotate({
        description: "This OpenAPI 3.1 document.",
      }),
      error: [NotFound, InternalError],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get the OpenAPI document",
        description:
          "Returns this document. Public: no token and no NWD-Connection header. May be cached for five minutes.",
      }),
    ),
  )
  .annotateMerge(OpenApi.annotations({ title: "Document" })) {}

/** API v1. */
export class NwdApi extends HttpApi.make("nwd-api-v1")
  .add(PartnerGroup, DocumentGroup)
  .prefix("/v1")
  .annotate(HttpApi.QueryParseOptions, { onExcessProperty: "error" })
  .annotateMerge(
    OpenApi.annotations({
      title: "Nationaal Watersportdiploma API",
      version: "1.0.0",
      description:
        "Read published curricula and the certificates a location issued, on behalf of a location that connected your app. Every request except the one for this document carries an access token from the client credentials grant and names the connection in the NWD-Connection header.",
      servers: [{ url: API_ORIGIN }],
      transform: transformOpenApi,
    }),
  ) {}
