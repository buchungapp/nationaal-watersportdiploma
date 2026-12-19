"use client";

import { CONNECTION_HEADER } from "@nawadi/api-contract/constants";
import { useOpenAPI } from "fumadocs-openapi";
import { createCodeUsageGeneratorRegistry } from "fumadocs-openapi/requests/generators";
import { curl } from "fumadocs-openapi/requests/generators/curl";
import { createOpenAPIPage } from "fumadocs-openapi/ui";

type Operation = {
  responses?: Record<string, unknown>;
};

type HeaderObject = { description?: string };
type ResponseObject = { headers?: Record<string, unknown> };
type OAuthScheme = {
  type?: string;
  flows?: { clientCredentials?: { tokenUrl?: string } };
};

// Only curl: every caller is a server, and curl shows the raw request. The
// library leaves the oauth2 token out of its samples; an operation that takes
// the connection header also takes the token, so add both as placeholders.
const codeUsages = createCodeUsageGeneratorRegistry();
codeUsages.add("curl", {
  ...curl,
  generate(data, context) {
    if (!(CONNECTION_HEADER in data.header))
      return curl.generate(data, context);
    const header = {
      Authorization: { value: "Bearer <access token>" },
      ...data.header,
      [CONNECTION_HEADER]: { value: "<connection id>" },
    };
    return curl.generate({ ...data, header }, context);
  },
});

/**
 * The token address of the client credentials flow. The library shows the
 * scheme and the scope of each operation, but not where to get a token.
 */
function TokenUrl() {
  const { doc } = useOpenAPI();
  const schemes = (doc.bundled.components?.securitySchemes ?? {}) as Record<
    string,
    OAuthScheme
  >;
  const urls = Object.values(schemes)
    .map((scheme) => scheme.flows?.clientCredentials?.tokenUrl)
    .filter((url): url is string => typeof url === "string");
  if (urls.length === 0) return null;
  return (
    <p className="mt-3 text-sm text-fd-muted-foreground">
      Token URL: <code>{urls.join(", ")}</code>. See{" "}
      <a href="/docs/api/authenticate">Authenticate</a>.
    </p>
  );
}

/**
 * The response headers of an operation, per header with the statuses that
 * carry it. fumadocs-openapi does not render response headers itself.
 */
function ResponseHeaders({ operation }: { operation: Operation }) {
  const { doc } = useOpenAPI();
  const byName = new Map<string, { description: string; statuses: string[] }>();
  for (const [status, raw] of Object.entries(operation.responses ?? {})) {
    const response = doc.resolve(raw) as ResponseObject;
    for (const [name, rawHeader] of Object.entries(response.headers ?? {})) {
      const header = doc.resolve(rawHeader) as HeaderObject;
      const entry = byName.get(name) ?? {
        description: header.description ?? "",
        statuses: [],
      };
      entry.statuses.push(status);
      byName.set(name, entry);
    }
  }
  if (byName.size === 0) return null;
  return (
    <section className="mt-10">
      <h2 id="response-headers">Response Headers</h2>
      <div className="not-prose overflow-x-auto rounded-xl border bg-fd-card text-sm">
        <table className="w-full border-collapse text-start">
          <thead>
            <tr className="border-b text-fd-muted-foreground">
              <th className="px-3 py-2 text-start font-medium">Header</th>
              <th className="px-3 py-2 text-start font-medium">On</th>
              <th className="px-3 py-2 text-start font-medium">Description</th>
            </tr>
          </thead>
          <tbody>
            {[...byName].map(([name, { description, statuses }]) => (
              <tr key={name} className="border-b last:border-b-0 align-top">
                <td className="px-3 py-2">
                  <code className="font-medium text-fd-primary">{name}</code>
                </td>
                <td className="px-3 py-2 font-mono text-xs">
                  {statuses.join(", ")}
                </td>
                <td className="px-3 py-2 text-fd-muted-foreground">
                  {description}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * The reference page of one operation. There is no playground: the API has
 * no sandbox and its data concerns minors, so the page shows the method and
 * path without a control that sends a request, and needs no proxy route.
 */
export const OpenAPIPage = createOpenAPIPage({
  codeUsages,
  playground: { enabled: false },
  content: {
    renderOperationLayout(slots, { operation }) {
      return (
        <div className="flex flex-col gap-x-6 gap-y-4 @4xl:flex-row @4xl:items-start">
          <div className="min-w-0 flex-1">
            {slots.header}
            {slots.apiPlayground}
            {slots.description}
            {slots.authSchemes}
            {slots.authSchemes ? <TokenUrl /> : null}
            {slots.parameters}
            {slots.body}
            {slots.responses}
            <ResponseHeaders operation={operation as Operation} />
            {slots.callbacks}
          </div>
          <div className="@4xl:sticky @4xl:top-[calc(var(--fd-docs-row-3,0px)+1rem)] @4xl:flex @4xl:max-h-[calc(var(--fd-docs-height,100dvh)-var(--fd-docs-row-3,0px)-2rem)] @4xl:w-[400px] @4xl:flex-col">
            {slots.apiExample}
          </div>
        </div>
      );
    },
  },
});
