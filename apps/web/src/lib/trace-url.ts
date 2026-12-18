// What request traces may record about a request's address. The pages whose
// query string stays out of analytics (lib/analytics-url.ts: the signed
// authorization request on /koppelen and /login, the certificate number and
// issue date on /diploma) keep it out of traces too.
//
// Incoming request spans record the address with its query string in:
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

import { isPageWithoutQuery, withoutSensitiveQuery } from "./analytics-url";

/** Attributes that hold an address, absolute or from its path on. */
const ADDRESS_ATTRIBUTES = ["http.target", "http.url", "url.full"];
const PATH_ATTRIBUTE = "url.path";
const QUERY_ATTRIBUTE = "url.query";

/**
 * `attributes` without the query string of the pages above: shortened
 * addresses, and no `url.query` when `url.path` is one of those pages.
 * Returns `attributes` itself when nothing changes.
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
  const path = attributes[PATH_ATTRIBUTE];
  if (
    QUERY_ATTRIBUTE in attributes &&
    typeof path === "string" &&
    isPageWithoutQuery(path)
  ) {
    result ??= { ...attributes };
    delete result[QUERY_ATTRIBUTE];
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
