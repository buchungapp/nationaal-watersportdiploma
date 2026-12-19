import assert from "node:assert";
import test from "node:test";
import { INVALID_SPAN_CONTEXT, type Tracer, trace } from "@opentelemetry/api";
import { withTestTransaction } from "../../contexts/index.ts";
import { wrapQuery } from "../../utils/index.ts";
import { byToken } from "./api-key.ts";

// A tracer that records the attributes every span starts with. The query
// wrapper asks for its tracer on every call, so this is the one it gets.
const started: Array<{ name: string; attributes: Record<string, unknown> }> =
  [];
// The API's span that records nothing, with every method a span has.
const span = trace.wrapSpanContext(INVALID_SPAN_CONTEXT);
const tracer = {
  // (name, fn) or (name, options, fn), as the API allows.
  startActiveSpan(name: string, ...rest: unknown[]) {
    const fn = rest.at(-1) as (active: typeof span) => unknown;
    const options =
      rest.length > 1
        ? (rest[0] as { attributes?: Record<string, unknown> })
        : {};
    started.push({ name, attributes: options.attributes ?? {} });
    return fn(span);
  },
} as unknown as Tracer;
trace.setGlobalTracerProvider({ getTracer: () => tracer });

test("the query wrapper records its arguments, unless told not to", async () => {
  started.length = 0;
  await wrapQuery("traced", async (value: string) => value)("visible");
  await wrapQuery("untraced", async (value: string) => value, {
    traceInput: false,
  })("hidden");
  assert.deepStrictEqual(started, [
    {
      name: "traced",
      attributes: { operation: "traced", "input.0": "visible" },
    },
    { name: "untraced", attributes: { operation: "untraced" } },
  ]);
});

test("apiKey.byToken never records the token on its span", () =>
  withTestTransaction(async () => {
    started.length = 0;
    const token = "api-key-token-0123456789";
    // No such key: the lookup fails, after the span has started.
    await byToken(token).catch(() => undefined);
    assert.ok(started.some((entry) => entry.name === "apiKey.byToken"));
    assert.ok(!JSON.stringify(started).includes(token));
  }));
