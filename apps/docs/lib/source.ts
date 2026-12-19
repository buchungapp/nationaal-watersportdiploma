import { docs } from "collections/server";
import { loader, multiple } from "fumadocs-core/source";
import { openapi } from "./openapi";
import { REFERENCE_DIR, referenceSlug } from "./reference";

export const source = loader({
  baseUrl: "/docs",
  source: multiple({
    docs: docs.toFumadocsSource(),
    // One page per operation of the API, under /docs/api/reference.
    openapi: await openapi.staticSource({
      per: "operation",
      baseDir: REFERENCE_DIR,
      name(entry) {
        if (entry.type !== "operation")
          throw new Error("The API has no webhooks");
        const operationId = this.fromExtractedOperation(entry.item)?.operation
          .operationId;
        if (!operationId) throw new Error("Every operation needs an id");
        return referenceSlug(operationId);
      },
    }),
  }),
  plugins: [openapi.loaderPlugin()],
});
