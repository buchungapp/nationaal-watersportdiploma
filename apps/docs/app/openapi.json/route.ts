import { OPENAPI_CACHE_CONTROL } from "@nawadi/api-contract/constants";
import document from "@nawadi/api-contract/openapi.json";

// The document changes only with a deployment.
export const dynamic = "force-static";

export function GET() {
  return Response.json(document, {
    headers: {
      // The same lifetime the API gives the document it serves itself.
      "Cache-Control": OPENAPI_CACHE_CONTROL,
      "Content-Disposition": 'inline; filename="nwd-api-v1-openapi.json"',
    },
  });
}
