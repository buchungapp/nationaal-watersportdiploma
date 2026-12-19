import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { SimpleSpanProcessor } from "@opentelemetry/sdk-trace-node";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";

const sdk = new NodeSDK({
  resource: resourceFromAttributes({
    [ATTR_SERVICE_NAME]: "web",
  }),
  spanProcessor: new SimpleSpanProcessor(
    new OTLPTraceExporter({
      url: "https://api.axiom.co/v1/traces",
      headers: {
        Authorization: `Bearer ${process.env.AXIOM_API_KEY}`,
        "X-Axiom-Dataset": `${process.env.AXIOM_OTEL_DATASET_NAME}`,
      },
    }),
  ),
  instrumentations: [
    getNodeAutoInstrumentations({
      "@opentelemetry/instrumentation-pg": {
        // Off: it records every query's bind values on the span, and those
        // include session tokens, login codes and OAuth secrets that Better
        // Auth reads and writes. The statement text, with placeholders, is
        // still recorded.
        enhancedDatabaseReporting: false,
      },
    }),
  ],
});

sdk.start();
