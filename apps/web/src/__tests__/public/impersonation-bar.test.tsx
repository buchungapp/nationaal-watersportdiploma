// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

// `useAction` marks an action as running in a timer, so one that answers at
// once, unlike a real one, would never count as finished.
const answerLater = () =>
  new Promise((resolve) => setTimeout(() => resolve({}), 10));

vi.mock("~/app/_actions/admin/impersonation-actions", () => ({
  startImpersonationAction: () => answerLater(),
  stopImpersonationAction: () => answerLater(),
}));

const { ImpersonationBar } = await import(
  "~/app/(dashboard)/_components/impersonation-bar"
);

afterEach(cleanup);

// On the public pages this callback is the only thing that refreshes the bar.
it("reports that impersonation started", async () => {
  const onChange = vi.fn();
  render(<ImpersonationBar isImpersonating={false} onChange={onChange} />);

  fireEvent.click(screen.getByRole("button", { name: "Impersoneren" }));
  fireEvent.change(screen.getByLabelText("Gebruikers-ID"), {
    target: { value: "00000000-0000-4000-8000-00000000000b" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Start impersonatie" }));

  await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
});

it("reports that impersonation stopped", async () => {
  const onChange = vi.fn();
  render(<ImpersonationBar isImpersonating onChange={onChange} />);

  fireEvent.click(screen.getByRole("button"));

  await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
});
