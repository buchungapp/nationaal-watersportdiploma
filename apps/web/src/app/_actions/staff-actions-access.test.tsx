// Every server action that the staff sections (/secretariaat, /penningmeester)
// use must refuse a caller without the role, on its own: a server action can be
// posted to from any path, so the proxy's path check does not cover it.
//
// The test calls every function a staff "use server" module exports, so a new
// action added to one of these modules without a role check fails here. The
// session is mocked; nothing reaches the database, because each call must be
// refused before its body runs.
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { redirect } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  STAFF_ACCESS_DENIED_MESSAGE,
  StaffAccessDeniedError,
} from "~/lib/staff-access";

const { getUserOrThrow, copyCurriculum } = vi.hoisted(() => ({
  getUserOrThrow: vi.fn(),
  copyCurriculum: vi.fn(),
}));

vi.mock("~/lib/nwd", () => ({
  getUserOrThrow,
  copyCurriculum,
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

// The staff modules, found by reading every "use server" module in src/app:
// a module that uses a staff action client or a staff `require*` helper is
// staff-only, by the role that client or helper checks. Each of them is
// tested below, so a new staff module cannot be left out by forgetting a list.
const APP_DIRECTORY = path.resolve(__dirname, "..");

const ROLE_MARKERS = {
  "system admin": /\b(?:systemAdminActionClient|requireSystemAdmin)\b/,
  "financial report":
    /\b(?:financialReportActionClient|requireFinancialReportViewer)\b/,
} as const;

type Role = keyof typeof ROLE_MARKERS;

/** Other role checks a staff module can make, outside the helpers above. */
const OTHER_ROLE_CHECK = /\bassertCanUseImpersonation\b/;

/**
 * Staff-only modules that check the role elsewhere and are tested there,
 * with the reason. Each must still exist and still be a server module.
 */
const CHECKED_ELSEWHERE: Record<string, string> = {
  // Its actions read their input first; startImpersonation and
  // stopImpersonation (lib/nwd.ts) check the role, with the helpers tested in
  // lib/impersonation.test.tsx and lib/get-user-or-throw.test.tsx.
  "_actions/admin/impersonation-actions.ts": "own role check in lib/nwd.ts",
};

function serverModules() {
  return readdirSync(APP_DIRECTORY, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts") && !file.includes(".test."))
    .map((file) => ({
      file: file.split(path.sep).join("/"),
      source: readFileSync(path.join(APP_DIRECTORY, file), "utf8"),
    }))
    .filter(({ source }) => /^\s*["']use server["']/.test(source));
}

function staffModules() {
  return serverModules().flatMap(({ file, source }) => {
    if (Object.hasOwn(CHECKED_ELSEWHERE, file)) return [];
    const role = (Object.keys(ROLE_MARKERS) as Role[]).find((name) =>
      ROLE_MARKERS[name].test(source),
    );
    return role
      ? [
          {
            name: file.replace(/\.ts$/, ""),
            role,
            load: () =>
              import(
                /* @vite-ignore */ path.join(APP_DIRECTORY, file)
              ) as Promise<Record<string, unknown>>,
          },
        ]
      : [];
  });
}

type AnyFunction = (...args: unknown[]) => Promise<unknown>;

async function exportedFunctions(load: () => Promise<Record<string, unknown>>) {
  const mod = await load();
  return Object.entries(mod).filter(
    (entry): entry is [string, AnyFunction] => typeof entry[1] === "function",
  );
}

// Call with no meaningful input: the role check must come before validation,
// so the input does not matter.
async function call(fn: AnyFunction) {
  try {
    return { result: await fn(undefined, undefined) };
  } catch (error) {
    return { error };
  }
}

function sessionUser(email: string, impersonating = false) {
  return {
    authUserId: "00000000-0000-0000-0000-000000000001",
    email,
    persons: [],
    _impersonation: impersonating
      ? {
          isImpersonating: true,
          originalUserId: "00000000-0000-0000-0000-000000000002",
          originalUser: { email: "info@nationaalwatersportdiploma.nl" },
          impersonatedUserId: "00000000-0000-0000-0000-000000000001",
        }
      : undefined,
  };
}

// A safe action reports the refusal as its server error; a plain exported
// function throws it.
function expectDenied(outcome: Awaited<ReturnType<typeof call>>) {
  if ("error" in outcome) {
    expect(outcome.error).toBeInstanceOf(StaffAccessDeniedError);
  } else {
    expect(outcome.result).toEqual({
      serverError: STAFF_ACCESS_DENIED_MESSAGE,
    });
  }
}

const cases = staffModules();

beforeEach(() => {
  getUserOrThrow.mockReset();
  copyCurriculum.mockReset();
});

describe("the staff module list", () => {
  it("finds the staff modules of both roles", () => {
    const names = cases.map(({ name, role }) => `${name} (${role})`);
    expect(names).toContain(
      "_actions/secretariat/copy-curriculum-action (system admin)",
    );
    expect(names).toContain(
      "(dashboard)/(management)/penningmeester/_actions/export (financial report)",
    );
  });

  it("lists only existing server modules as checked elsewhere", () => {
    const files = serverModules().map(({ file }) => file);
    for (const file of Object.keys(CHECKED_ELSEWHERE)) {
      expect(files).toContain(file);
    }
  });

  it("leaves no module with another role check untested", () => {
    const tested = new Set(cases.map(({ name }) => `${name}.ts`));
    const untested = serverModules()
      .filter(({ source }) => OTHER_ROLE_CHECK.test(source))
      .map(({ file }) => file)
      .filter(
        (file) => !tested.has(file) && !Object.hasOwn(CHECKED_ELSEWHERE, file),
      );
    expect(untested).toEqual([]);
  });
});

describe.each(cases)("$name ($role)", ({ load }) => {
  it("exports at least one action", async () => {
    expect((await exportedFunctions(load)).length).toBeGreaterThan(0);
  });

  it("redirects every action to the login without a session", async () => {
    getUserOrThrow.mockImplementation(async () => redirect("/login"));

    for (const [name, fn] of await exportedFunctions(load)) {
      const outcome = await call(fn);
      expect("error" in outcome, `${name} must not succeed`).toBe(true);
      expect(isRedirectError((outcome as { error: unknown }).error), name).toBe(
        true,
      );
    }
  });

  it("refuses every action for a logged-in user without the role", async () => {
    getUserOrThrow.mockResolvedValue(sessionUser("sailor@example.com"));

    for (const [, fn] of await exportedFunctions(load)) {
      expectDenied(await call(fn));
    }
    expect(copyCurriculum).not.toHaveBeenCalled();
  });

  it("refuses every action for a system admin impersonating a user without the role", async () => {
    getUserOrThrow.mockResolvedValue(sessionUser("sailor@example.com", true));

    for (const [, fn] of await exportedFunctions(load)) {
      expectDenied(await call(fn));
    }
  });
});

describe("staff action clients", () => {
  it("let a system admin through, with the user in ctx", async () => {
    const { systemAdminActionClient } = await import("./safe-action");
    const action = systemAdminActionClient
      .metadata({ name: "test.system-admin" })
      .action(async ({ ctx }) => ctx.user.email);
    getUserOrThrow.mockResolvedValue(
      sessionUser("info@nationaalwatersportdiploma.nl"),
    );

    expect(await action()).toEqual({
      data: "info@nationaalwatersportdiploma.nl",
    });
  });

  it("let the treasurer through the financial report client only", async () => {
    const { financialReportActionClient, systemAdminActionClient } =
      await import("./safe-action");
    const report = financialReportActionClient
      .metadata({ name: "test.report" })
      .action(async () => "ok");
    const admin = systemAdminActionClient
      .metadata({ name: "test.admin" })
      .action(async () => "ok");
    getUserOrThrow.mockResolvedValue(
      sessionUser("penningmeester@nationaalwatersportdiploma.nl"),
    );

    expect(await report()).toEqual({ data: "ok" });
    expect(await admin()).toEqual({ serverError: STAFF_ACCESS_DENIED_MESSAGE });
  });
});
