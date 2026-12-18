// What a failed server action returns to the browser. Run by vitest.
import { CoreError } from "@nawadi/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { actionClientWithMeta } from "./safe-action";
import { DEFAULT_SERVER_ERROR_MESSAGE } from "./utils";

vi.mock("~/lib/nwd", () => ({
  getUserOrThrow: vi.fn(),
  supabaseConfig: {},
}));

vi.mock("~/lib/posthog", () => ({
  default: { capture: vi.fn(), shutdown: vi.fn() },
}));

// `after` needs a request scope, which a unit test does not have.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));

const SECRET = "bind-value-0123456789";

/**
 * A PostgreSQL error as the pg driver throws it; some messages carry a
 * value. (Drizzle's own error class is covered in core's error.test.ts.)
 */
function postgresError() {
  return Object.assign(
    new Error(`invalid input syntax for type uuid: "${SECRET}"`),
    { code: "22P02", severity: "ERROR" },
  );
}

/** A failed query as Drizzle reports it: the SQL and values, with the cause. */
function failedQuery(cause: Error = postgresError()) {
  return new Error(`Failed query: select $1\nparams: ${SECRET}`, { cause });
}

function actionThrowing(error: unknown) {
  return actionClientWithMeta
    .metadata({ name: "test-action" })
    .action(async () => {
      throw error;
    });
}

describe("actionClientWithMeta", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["a PostgreSQL error", postgresError()],
    ["a failed query", failedQuery()],
    ["a core error made from one", CoreError.fromUnknown(failedQuery())],
  ])("returns the generic message for %s, and logs no message", async (_, error) => {
    expect((error as Error).message).toContain(SECRET);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await actionThrowing(error)();

    expect(result).toEqual({ serverError: DEFAULT_SERVER_ERROR_MESSAGE });
    expect(log).toHaveBeenCalledWith(
      "[server action] database error",
      expect.objectContaining({ action: "test-action" }),
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
  });

  it.each([
    ["an action's own message", new Error("Persoon niet gevonden.")],
    [
      "a core error that is not a database error",
      CoreError.fromUnknown(new Error("Geen data gevonden.")),
    ],
  ])("returns %s as it is", async (_, error) => {
    const result = await actionThrowing(error)();
    expect(result).toEqual({ serverError: error.message });
  });
});
