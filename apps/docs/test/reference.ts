// The reference pages the site generates from the OpenAPI document.
import document from "@nawadi/api-contract/openapi.json" with { type: "json" };
import { REFERENCE_DIR, referenceSlug } from "../lib/reference.ts";

const methods = ["get", "put", "post", "delete", "patch"] as const;

export interface ReferenceOperation {
  readonly operationId: string;
  readonly method: string;
  readonly path: string;
  readonly url: string;
}

export const openApiDocument = document;

export const referenceOperations: ReadonlyArray<ReferenceOperation> =
  Object.entries(document.paths).flatMap(([apiPath, item]) =>
    methods.flatMap((method) => {
      const operation = (item as Record<string, { operationId?: string }>)[
        method
      ];
      if (operation?.operationId === undefined) return [];
      return [
        {
          operationId: operation.operationId,
          method,
          path: apiPath,
          url: `/docs/${REFERENCE_DIR}/${referenceSlug(operation.operationId)}`,
        },
      ];
    }),
  );
