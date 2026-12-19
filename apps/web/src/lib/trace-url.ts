// What request traces may record about a request's address: the same rule
// as analytics (lib/analytics-url.ts). Every address loses its query string
// and fragment, except campaign parameters and the query of a few public
// pages. That keeps out the signed authorization request, the login code
// page's email address, the certificate PDF link's number and date, and the
// API's paging cursors, among others.
//
// Request spans record the address with its query string in:
//
// - `http.target` and `http.url`: the HTTP instrumentation's server span
//   (its default, the old semantic conventions), and `http.target` on
//   Next.js's own request span (`BaseServer.handleRequest`, set to
//   `req.url`);
// - `url.query`, next to `url.path`, and `url.full`: the stable semantic
//   conventions (OTEL_SEMCONV_STABILITY_OPT_IN=http).
//
// The HTTP instrumentation's `startIncomingSpanHook` can override its
// attributes but not remove `url.query`, and Next.js offers no hook for its
// span, so one span processor rewrites the attributes of every finished span
// before it is exported.
//
// cspell:ignore semconv

import type { Attributes, Context } from "@opentelemetry/api";
import type {
  ReadableSpan,
  Span,
  SpanProcessor,
} from "@opentelemetry/sdk-trace-node";

import { allowedQuery, withoutSensitiveQuery } from "./analytics-url";

/** Attributes that hold an address, absolute or from its path on. */
const ADDRESS_ATTRIBUTES = ["http.target", "http.url", "url.full"];
const PATH_ATTRIBUTE = "url.path";
const QUERY_ATTRIBUTE = "url.query";

/**
 * `attributes` with every address reduced by the rule above, and `url.query`
 * reduced to what `url.path` may keep (removed when nothing is left; without
 * `url.path`, judged as any other page). Returns `attributes` itself when
 * nothing changes.
 */
export function scrubSpanAttributes(attributes: Attributes): Attributes {
  let result: Attributes | undefined;
  for (const key of ADDRESS_ATTRIBUTES) {
    const value = attributes[key];
    if (typeof value !== "string") continue;
    const scrubbed = withoutSensitiveQuery(value);
    if (scrubbed !== value) {
      result ??= { ...attributes };
      result[key] = scrubbed;
    }
  }
  const query = attributes[QUERY_ATTRIBUTE];
  if (QUERY_ATTRIBUTE in attributes && query !== "") {
    const path = attributes[PATH_ATTRIBUTE];
    const kept =
      typeof query === "string"
        ? allowedQuery(typeof path === "string" ? path : "", query).slice(1)
        : "";
    if (kept !== query) {
      result ??= { ...attributes };
      if (kept) result[QUERY_ATTRIBUTE] = kept;
      else delete result[QUERY_ATTRIBUTE];
    }
  }
  return result ?? attributes;
}

function withAttributes(
  span: ReadableSpan,
  attributes: Attributes,
): ReadableSpan {
  return {
    name: span.name,
    kind: span.kind,
    spanContext: () => span.spanContext(),
    parentSpanContext: span.parentSpanContext,
    startTime: span.startTime,
    endTime: span.endTime,
    status: span.status,
    attributes,
    links: span.links,
    events: span.events,
    duration: span.duration,
    ended: span.ended,
    resource: span.resource,
    instrumentationScope: span.instrumentationScope,
    droppedAttributesCount: span.droppedAttributesCount,
    droppedEventsCount: span.droppedEventsCount,
    droppedLinksCount: span.droppedLinksCount,
  };
}

/**
 * Hands every finished span to `next` (the exporting processor) with
 * `scrubSpanAttributes` applied; a span with nothing to remove is passed on
 * as it is.
 */
export class SensitiveQuerySpanProcessor implements SpanProcessor {
  constructor(private readonly next: SpanProcessor) {}

  onStart(span: Span, parentContext: Context): void {
    this.next.onStart(span, parentContext);
  }

  onEnding(span: Span): void {
    this.next.onEnding?.(span);
  }

  onEnd(span: ReadableSpan): void {
    const attributes = scrubSpanAttributes(span.attributes);
    this.next.onEnd(
      attributes === span.attributes ? span : withAttributes(span, attributes),
    );
  }

  forceFlush(): Promise<void> {
    return this.next.forceFlush();
  }

  shutdown(): Promise<void> {
    return this.next.shutdown();
  }
}
