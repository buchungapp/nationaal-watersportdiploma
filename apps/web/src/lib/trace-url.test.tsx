import type { Attributes } from "@opentelemetry/api";
import type {
  ReadableSpan,
  SpanProcessor,
} from "@opentelemetry/sdk-trace-node";
import { describe, expect, it } from "vitest";
import { SensitiveQuerySpanProcessor, scrubSpanAttributes } from "./trace-url";

const SIGNED_QUERY = new URLSearchParams({
  response_type: "code",
  client_id: "abc",
  state: "s1",
  redirect_uri: "https://partner.example/cb",
  code_challenge: "ch",
  exp: "1",
  sig: "xyz",
}).toString();
const CERTIFICATE_QUERY = "nummer=1234567890&datum=2025-07-01";

/** The HTTP instrumentation's server span, old semantic conventions. */
function httpSpanAttributes(target: string): Attributes {
  return {
    "http.method": "GET",
    "http.target": target,
    "http.url": `https://www.example.nl${target}`,
    "http.host": "www.example.nl",
  };
}

/** The same span under the stable semantic conventions. */
function stableSpanAttributes(path: string, query: string): Attributes {
  return {
    "http.request.method": "GET",
    "url.path": path,
    "url.query": query,
    "url.full": `https://www.example.nl${path}?${query}`,
  };
}

describe("scrubSpanAttributes", () => {
  it.each([
    ["/koppelen", SIGNED_QUERY],
    ["/login", new URLSearchParams({ next: `/koppelen?${SIGNED_QUERY}` })],
    ["/diploma", CERTIFICATE_QUERY],
    ["/diploma/0b7c1f9e-1d1a-4f5b-9a55-0e7f2a1c3d4e", CERTIFICATE_QUERY],
  ])("removes the query of %s from every address attribute", (path, query) => {
    const scrubbed = scrubSpanAttributes({
      ...httpSpanAttributes(`${path}?${query}`),
      ...stableSpanAttributes(path, `${query}`),
    });
    expect(scrubbed).toEqual({
      "http.method": "GET",
      "http.target": path,
      "http.url": `https://www.example.nl${path}`,
      "http.host": "www.example.nl",
      "http.request.method": "GET",
      "url.path": path,
      "url.full": `https://www.example.nl${path}`,
    });
  });

  it("removes the query from Next.js's own request span", () => {
    expect(
      scrubSpanAttributes({
        "http.method": "GET",
        "http.target": `/koppelen?${SIGNED_QUERY}`,
        "next.span_type": "BaseServer.handleRequest",
        "next.route": "/koppelen",
      }),
    ).toEqual({
      "http.method": "GET",
      "http.target": "/koppelen",
      "next.span_type": "BaseServer.handleRequest",
      "next.route": "/koppelen",
    });
  });

  it("keeps the query of every other page, and returns the same object", () => {
    for (const attributes of [
      httpSpanAttributes("/api/auth/oauth2/token?x=1"),
      httpSpanAttributes("/secretariaat?page=2"),
      httpSpanAttributes("/koppelen"),
      stableSpanAttributes("/zoeken", "q=zeilen"),
      // `url.query` without `url.path`: no path to judge by.
      { "url.query": SIGNED_QUERY },
      { "http.target": 42, "db.statement": "select $1" },
    ]) {
      expect(scrubSpanAttributes(attributes)).toBe(attributes);
    }
  });

  it("does not change the attributes it is given", () => {
    const attributes = httpSpanAttributes(`/koppelen?${SIGNED_QUERY}`);
    const copy = { ...attributes };
    scrubSpanAttributes(attributes);
    expect(attributes).toEqual(copy);
  });
});

describe("SensitiveQuerySpanProcessor", () => {
  function recordingProcessor() {
    const ended: ReadableSpan[] = [];
    const processor: SpanProcessor = {
      onStart() {},
      onEnd(span) {
        ended.push(span);
      },
      forceFlush: async () => {},
      shutdown: async () => {},
    };
    return { ended, processor };
  }

  function finishedSpan(attributes: Attributes): ReadableSpan {
    const context = {
      traceId: "t".repeat(32),
      spanId: "s".repeat(16),
      traceFlags: 1,
    };
    return {
      name: "GET /koppelen",
      kind: 1,
      spanContext: () => context,
      startTime: [1, 0],
      endTime: [2, 0],
      status: { code: 0 },
      attributes,
      links: [],
      events: [],
      duration: [1, 0],
      ended: true,
      resource: {} as ReadableSpan["resource"],
      instrumentationScope: { name: "next.js" },
      droppedAttributesCount: 0,
      droppedEventsCount: 0,
      droppedLinksCount: 0,
    };
  }

  it("passes the span on without the query, everything else unchanged", () => {
    const { ended, processor } = recordingProcessor();
    const span = finishedSpan(httpSpanAttributes(`/koppelen?${SIGNED_QUERY}`));
    new SensitiveQuerySpanProcessor(processor).onEnd(span);

    expect(ended).toHaveLength(1);
    const exported = ended[0] as ReadableSpan;
    expect(exported.attributes["http.target"]).toBe("/koppelen");
    expect(exported.attributes["http.url"]).toBe(
      "https://www.example.nl/koppelen",
    );
    expect(JSON.stringify(exported)).not.toContain("sig=");
    const { attributes: _scrubbed, spanContext, ...rest } = exported;
    const { attributes: _original, spanContext: _context, ...expected } = span;
    expect(rest).toEqual(expected);
    expect(spanContext()).toBe(span.spanContext());
  });

  it("passes a span with nothing to remove on as it is", () => {
    const { ended, processor } = recordingProcessor();
    const span = finishedSpan(httpSpanAttributes("/secretariaat?page=2"));
    new SensitiveQuerySpanProcessor(processor).onEnd(span);
    expect(ended[0]).toBe(span);
  });
});
