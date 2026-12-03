import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, onTestFinished, vi } from "vitest";
import { listCohortsForLocation, moveAllocationById } from "~/lib/nwd";
import { MoveStudentAllocationDialog } from "./actions";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ location: "test-location" }),
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("~/lib/nwd", () => ({
  listCohortsForLocation: vi.fn(),
  moveAllocationById: vi.fn(),
}));
vi.mock("~/lib/posthog", () => ({ default: {} }));

it("passes the selected destination cohort to the server action", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  onTestFinished(() => {
    // cSpell:ignore unstub
    vi.unstubAllGlobals();
  });

  const user = userEvent.setup();
  const locationId = "eaf87da1-9679-4bf8-94e3-1d24013accca";
  const allocationId = "40487cc3-e612-46e9-8aa4-43628a1f2058";
  const accessStartTime = new Date(Date.now() - 60_000).toISOString();
  const accessEndTime = new Date(Date.now() + 60_000).toISOString();
  const source = {
    id: "c6358206-43be-4c3a-a304-bcf0c06dae35",
    handle: "jachtzeilen-nwd-1",
    label: "Jachtzeilen NWD1",
    locationId,
    accessStartTime,
    accessEndTime,
    certificatesVisibleFrom: null,
    createdAt: accessStartTime,
    updatedAt: accessStartTime,
    deletedAt: null,
  };
  const destination = {
    ...source,
    id: "79738514-dd99-4713-99cf-abffe17d055a",
    handle: "jachtzeilen-nwd-2",
    label: "Jachtzeilen NWD2",
  };
  const cohorts = [source, destination];
  vi.mocked(listCohortsForLocation).mockResolvedValue(cohorts);
  vi.mocked(moveAllocationById).mockResolvedValue({ id: allocationId });

  render(
    <MoveStudentAllocationDialog
      cohortId={source.id}
      studentAllocationId={allocationId}
      locationId={locationId}
      cohorts={cohorts}
      isOpen
      close={vi.fn()}
    />,
  );

  const combobox = screen.getByRole("combobox", { name: "Cohort" });
  const submit = screen.getByRole("button", { name: "Verplaats" });
  expect(submit).toBeDisabled();
  await user.type(combobox, "NWD2");
  await user.keyboard("{ArrowDown}{Enter}");
  expect(combobox).toHaveValue(destination.label);
  await user.click(submit);

  await waitFor(() => {
    expect(moveAllocationById).toHaveBeenCalledExactlyOnceWith({
      locationId,
      allocationId,
      cohortId: source.id,
      newCohortId: destination.id,
    });
  });
});
