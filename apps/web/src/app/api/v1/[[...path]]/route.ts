import { apiEnabled, createApiMount } from "@nawadi/api/mount";
import { after } from "next/server";

// The mount of API v1. `@nawadi/api/mount` imports nothing but the
// contract's constants; the runtime (Effect, core, the database, Redis) is
// imported only once the switch is on and a request arrives.
//
// It runs on the Node.js runtime, the default for route handlers. The
// segment config `export const runtime = "nodejs"` cannot be stated here:
// Next refuses it while `experimental.useCache` is on.

const handler = createApiMount({
  enabled: () => apiEnabled(process.env),
  load: async () => {
    const api = await import("@nawadi/api");
    // The real token and connection checks while the OAuth provider is on
    // (OAUTH_PROVIDER_ENABLED=1); with it off every token is refused.
    return api.createApiRuntime({
      ports: api.admissionPorts(process.env),
      environment: process.env,
    });
  },
  defer: (task) => after(task),
  report: (event, fields) =>
    console.error(JSON.stringify({ component: "api-v1", event, ...fields })),
});

// Every method reaches the mount, which answers enveloped errors.
export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
