// cspell:ignore unstub
// The course pages are prerendered, so the requirement texts, which only
// active instructors may read, come from the server in a separate request.
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { cleanup, render, screen } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  useSession: vi.fn(),
  fetch: vi.fn(),
  getIsActiveInstructor: vi.fn(),
  listProgramsForCourse: vi.fn(),
  listCurriculaByProgram: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("~/lib/auth/client", () => ({
  authClient: { useSession: mocks.useSession },
}));
vi.mock("~/lib/nwd", () => ({
  getIsActiveInstructor: mocks.getIsActiveInstructor,
  listProgramsForCourse: mocks.listProgramsForCourse,
  listCurriculaByProgram: mocks.listCurriculaByProgram,
}));

const { GET } = await import("~/app/api/courses/[courseId]/requirements/route");
const { Requirement } = await import(
  "~/app/(public)/diplomalijn/_components/requirement"
);

const session = { user: { id: "user-1" } };

function curriculum(
  competencies: { id: string; requirement: string | null }[],
) {
  return { modules: [{ competencies }] };
}

async function read() {
  const response = await GET(new Request("http://localhost"), {
    params: Promise.resolve({ courseId: "course-1" }),
  });
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return response.json();
}

function renderRequirements(...competencyIds: string[]) {
  return render(
    <SWRConfig value={{ provider: () => new Map() }}>
      {competencyIds.map((id) => (
        <Requirement key={id} courseId="course-1" competencyId={id} />
      ))}
    </SWRConfig>,
  );
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  vi.stubGlobal("fetch", mocks.fetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("GET /api/courses/[courseId]/requirements", () => {
  beforeEach(() => {
    mocks.listProgramsForCourse.mockResolvedValue([
      { id: "program-1" },
      { id: "program-2" },
    ]);
    mocks.listCurriculaByProgram.mockImplementation(async (id: string) => [
      id === "program-1"
        ? curriculum([
            { id: "a", requirement: "Vaart overstag" },
            { id: "b", requirement: null },
          ])
        : curriculum([{ id: "c", requirement: "Vaart een gijp" }]),
    ]);
  });

  it("answers null to anyone but an active instructor", async () => {
    mocks.getIsActiveInstructor.mockResolvedValue(false);
    expect(await read()).toBeNull();
    expect(mocks.listProgramsForCourse).not.toHaveBeenCalled();
  });

  it("gives an active instructor the texts of every program", async () => {
    mocks.getIsActiveInstructor.mockResolvedValue(true);
    expect(await read()).toEqual({ a: "Vaart overstag", c: "Vaart een gijp" });
    expect(mocks.listProgramsForCourse).toHaveBeenCalledWith("course-1");
  });
});

describe("requirement on a course page", () => {
  it("asks the server nothing without a session", () => {
    mocks.useSession.mockReturnValue({ data: null });
    const { container } = renderRequirements("a");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe("");
  });

  it("shows each competency its own text, from one request", async () => {
    mocks.useSession.mockReturnValue({ data: session });
    mocks.fetch.mockResolvedValue(
      Response.json({ a: "Vaart overstag", c: "Vaart een gijp" }),
    );
    const { container } = renderRequirements("a", "b", "c");
    await screen.findByText("Vaart overstag");
    expect(
      [...container.querySelectorAll("p")].map((p) => p.textContent),
    ).toEqual(["Vaart overstag", "Vaart een gijp"]);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).toHaveBeenCalledWith(
      "/api/courses/course-1/requirements",
    );
  });
});
