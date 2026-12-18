import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CodePage from "./code/page";
import LoginPage from "./page";

vi.mock("~/app/_components/brand/logo", () => ({
  default: () => <div data-testid="logo" />,
}));

vi.mock("./_components/login-form", () => ({
  EmailForm: () => <form data-testid="email-form" />,
  OtpForm: () => <form data-testid="otp-form" />,
}));

vi.mock("./_components/session-check", () => ({
  default: ({ next }: { next?: string }) => (
    <div data-testid="session-check" data-next={next ?? ""} />
  ),
}));

describe("login session guard", () => {
  it("redirects existing sessions away from the login entry page", async () => {
    render(await LoginPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByTestId("session-check")).toBeInTheDocument();
  });

  it("hands a local next path to the session check", async () => {
    render(
      await LoginPage({ searchParams: Promise.resolve({ next: "/profiel" }) }),
    );

    expect(screen.getByTestId("session-check")).toHaveAttribute(
      "data-next",
      "/profiel",
    );
  });

  it("drops a next value that leaves the site", async () => {
    render(
      await LoginPage({
        searchParams: Promise.resolve({ next: "//example.com" }),
      }),
    );

    expect(screen.getByTestId("session-check")).toHaveAttribute(
      "data-next",
      "",
    );
  });

  it("does not compete with OTP verification on the code page", async () => {
    const page = await CodePage({
      searchParams: Promise.resolve({ email: "sailor@example.com" }),
    });

    render(page);

    expect(screen.queryByTestId("session-check")).not.toBeInTheDocument();
    expect(screen.getByTestId("otp-form")).toBeInTheDocument();
  });
});
