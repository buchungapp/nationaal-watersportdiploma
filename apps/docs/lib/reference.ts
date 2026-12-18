/**
 * Where the API reference lives and how its pages are named. Shared by the
 * page source and the tests, so a link check knows every reference page.
 */

/** The folder of the reference pages below /docs. */
export const REFERENCE_DIR = "api/reference";

/** The id under which the OpenAPI document is registered with fumadocs-openapi. */
export const OPENAPI_SCHEMA_ID = "nwd-api-v1";

/**
 * The page name of an operation: its operationId in kebab case, so
 * `listCertificates` lives at /docs/api/reference/list-certificates.
 * "OpenApi" is kept as one word.
 */
export function referenceSlug(operationId: string): string {
  return operationId
    .replace(/OpenApi/g, "Openapi")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();
}
