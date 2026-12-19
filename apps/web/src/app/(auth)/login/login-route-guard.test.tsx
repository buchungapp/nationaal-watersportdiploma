// The login page sends a visitor who is already logged in on to `next` (or
// the profile). The real guard (`SessionCheck`) runs here; only the session
// helper is mocked.
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OtpForm, ResendCode } from "./_components/login-form";
import SessionCheck from "./_components/session-check";
import CodePage from "./code/page";
import LoginPage from "./page";

const mocks = vi.hoisted(() => ({ getSession: vi.fn() }));

vi.mock("~/lib/auth/server", () => ({ getSession: mocks.getSession }));

// The forms are client components that post to server actions; they are not
// what this test is about.
vi.mock("./_components/login-form", () => ({
  EmailForm: () => <form data-testid="email-form" />,
  OtpForm: () => <form data-testid="otp-form" />,
  ResendCode: () => <div data-testid="resend-code" />,
}));

vi.mock("~/app/_components/brand/logo", () => ({
  default: () => <div data-testid="logo" />,
}));

type AnyElement = ReactElement<Record<string, unknown>>;

/** Every element in a server component's returned tree, depth first. */
function elements(node: ReactNode): AnyElement[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement(node)) return [];
  const element = node as AnyElement;
  return [element, ...elements(element.props.children as ReactNode)];
}

/**
 * Runs the session check the page rendered: `SessionCheck` wraps the async
 * component that reads the session in a Suspense boundary.
 */
async function runSessionCheck(page: ReactNode) {
  const check = elements(page).find((element) => element.type === SessionCheck);
  if (!check) throw new Error("the page renders no SessionCheck");

  const suspense = SessionCheck(check.props as { next?: string }) as AnyElement;
  const logic = suspense.props.children as AnyElement;
  const component = logic.type as (props: unknown) => Promise<unknown>;

  return component(logic.props).then(
    () => null,
    (error: unknown) => {
      if (!isRedirectError(error)) throw error;
      // The digest is "NEXT_REDIRECT;<type>;<url>;<status>;".
      return error.digest.split(";")[2];
    },
  );
}

function loginPage(searchParams: Record<string, string>) {
  return LoginPage({ searchParams: Promise.resolve(searchParams) });
}

beforeEach(() => {
  mocks.getSession.mockReset();
});

describe("login session guard", () => {
  it("lets a visitor without a session stay on the login page", async () => {
    mocks.getSession.mockResolvedValue(null);

    expect(await runSessionCheck(await loginPage({}))).toBeNull();
  });

  it("sends a logged-in visitor to the profile", async () => {
    mocks.getSession.mockResolvedValue({ user: { id: "u" } });

    expect(await runSessionCheck(await loginPage({}))).toBe(
      "/profiel?_cacheBust=1",
    );
  });

  it("sends a logged-in visitor to a local next path", async () => {
    mocks.getSession.mockResolvedValue({ user: { id: "u" } });

    expect(
      await runSessionCheck(
        await loginPage({ next: "/koppelen?client_id=a&state=b%2Fc" }),
      ),
    ).toBe("/koppelen?client_id=a&state=b%2Fc");
  });

  it.each([
    "//example.com",
    "/.//example.com",
    "https://example.com",
  ])("ignores the next value %j", async (next) => {
    mocks.getSession.mockResolvedValue({ user: { id: "u" } });

    expect(await runSessionCheck(await loginPage({ next }))).toBe(
      "/profiel?_cacheBust=1",
    );
  });

  it("does not compete with OTP verification on the code page", async () => {
    const page = await CodePage({
      searchParams: Promise.resolve({ email: "sailor@example.com" }),
    });

    const rendered = elements(page);
    for (const form of [OtpForm, ResendCode]) {
      expect(
        rendered.find((element) => element.type === form)?.props.email,
      ).toBe("sailor@example.com");
    }
    expect(
      elements(page).some((element) => element.type === SessionCheck),
    ).toBe(false);
    expect(mocks.getSession).not.toHaveBeenCalled();
  });
});
