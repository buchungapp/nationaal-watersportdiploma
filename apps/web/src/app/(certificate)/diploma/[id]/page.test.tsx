// The diploma page has two views. With the certificate number and issue date
// that match the certificate it shows the full diploma. Without them, or with
// wrong ones, it shows the view behind the share link, which must not reveal
// who holds the diploma: not on the page, not in its metadata and not in any
// props sent to the browser. Only the data layer and the client components
// that need a Next.js router or a server action are replaced.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Page, { generateMetadata } from "./page";

const mocks = vi.hoisted(() => ({ retrieveCertificateById: vi.fn() }));

vi.mock("~/lib/nwd", () => ({
  retrieveCertificateById: mocks.retrieveCertificateById,
}));

vi.mock("../_utils/generate-advise", () => ({
  generateAdvise: async () => "Ga zo door!",
}));

vi.mock("./_components/confetti", () => ({
  Confetti: () => <div data-testid="confetti" />,
}));

vi.mock("./_components/toggle-pii", () => ({
  TogglePiiButton: (props: { currentState: string }) => (
    <button type="button" data-state={props.currentState} />
  ),
}));

// The diploma's background picture; outside Next.js it has no size.
vi.mock("next/image", () => ({ default: () => null }));

const ID = "0b7f8a46-2f0c-4b8e-9d1a-3c5e7f9a1b2c";
const FIRST_NAME = "Annefleur";
const LAST_NAME = "Brouwershaven";

const certificate = {
  id: ID,
  handle: "AB12CD34EF",
  issuedAt: "2026-05-01T09:30:00.000Z",
  student: {
    firstName: FIRST_NAME,
    lastNamePrefix: "van",
    lastName: LAST_NAME,
    dateOfBirth: "1986-03-09",
    birthCity: "Sneek",
  },
  location: {
    name: "Jachthaven",
    websiteUrl: null,
    logoCertificate: null,
  },
  gearType: { title: "Optimist" },
  program: {
    title: "Zwaardboot 1-mans Jeugd 1",
    course: {
      title: "Zwaardboot 1-mans Jeugd",
      handle: "zwaardboot-1-mans-jeugd",
      discipline: { handle: "zwaardboot" },
    },
    degree: { title: "1", rang: 1 },
  },
  curriculum: {
    modules: [
      {
        id: "module-1",
        handle: "basis",
        title: "Zeilklaar maken",
        isRequired: true,
        weight: 1,
        competencies: [
          {
            id: "competency-1",
            title: "Optuigen",
            requirement: "Tuigt de boot zelfstandig op.",
          },
        ],
      },
    ],
  },
  completedCompetencies: [{ curriculum_competency: { moduleId: "module-1" } }],
};

type AnyElement = ReactElement<Record<string, unknown>>;

/**
 * Replaces every server component in the tree by what it renders, as the
 * server does before anything reaches the browser. What is left are plain
 * elements and client components, with the props the browser receives.
 * A component that cannot run outside React's renderer uses hooks: it is a
 * client component and stays, with its props. A client component without
 * hooks is replaced as well; what it renders is still checked.
 */
async function resolve(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolve));
  if (!isValidElement(node)) return node;
  const element = node as AnyElement;

  if (typeof element.type === "function") {
    const component = element.type as (props: unknown) => ReactNode;
    let rendered: ReactNode;
    try {
      rendered = await component(element.props);
    } catch {
      rendered = undefined;
    }
    if (rendered !== undefined) return resolve(rendered);
  }

  const props: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(element.props)) {
    props[key] = await resolve(value as ReactNode);
  }
  return { ...element, props } as AnyElement;
}

/** Every string in the tree: rendered text and markup, and every prop value. */
async function everything(searchParams: Record<string, string>) {
  const tree = await resolve(
    await Page({
      params: Promise.resolve({ id: ID }),
      searchParams: Promise.resolve(searchParams),
    }),
  );
  return { html: renderToStaticMarkup(tree), props: propValues(tree) };
}

/** Every string and number in the props of the elements in the tree. */
function propValues(node: unknown, seen = new Set<unknown>()): string {
  if (typeof node === "string" || typeof node === "number") return `${node}`;
  if (node === null || typeof node !== "object" || seen.has(node)) return "";
  seen.add(node);
  const values = isValidElement(node)
    ? [(node as AnyElement).props]
    : Object.values(node);
  return values.map((value) => propValues(value, seen)).join("\n");
}

function metadata(searchParams: Record<string, string>) {
  return generateMetadata({
    params: Promise.resolve({ id: ID }),
    searchParams: Promise.resolve(searchParams),
  });
}

beforeEach(() => {
  mocks.retrieveCertificateById.mockReset();
  mocks.retrieveCertificateById.mockResolvedValue(certificate);
});

describe("diploma page", () => {
  it("shows no name behind the share link", async () => {
    const { html, props } = await everything({});

    for (const output of [html, props]) {
      expect(output).not.toContain(FIRST_NAME);
      expect(output).not.toContain(LAST_NAME);
    }
    expect(html).toContain("Gefeliciteerd! Een nieuw diploma!");
    expect(html).toContain("Zeilklaar maken");
  });

  it("shows no name when the number and date do not match", async () => {
    const { html, props } = await everything({
      nummer: "ZZ99ZZ99ZZ",
      datum: "20260501",
    });

    for (const output of [html, props]) {
      expect(output).not.toContain(FIRST_NAME);
      expect(output).not.toContain(LAST_NAME);
    }
    expect(html).toContain("Gefeliciteerd! Een nieuw diploma!");
    expect(html).toContain("Zeilklaar maken");
  });

  it("shows the name with the matching number and date", async () => {
    const { html } = await everything({
      nummer: certificate.handle,
      datum: "20260501",
    });

    expect(html).toContain(`Gefeliciteerd, ${FIRST_NAME}! Een nieuw diploma!`);
    expect(html).toContain(`${FIRST_NAME} van ${LAST_NAME}`);
  });

  it.each([
    ["without the number and date", {}],
    [
      "with the matching number and date",
      { nummer: "AB12CD34EF", datum: "20260501" },
    ],
  ])("keeps the name out of the metadata %s", async (_, searchParams) => {
    const result = await metadata(searchParams);

    expect(result.title).toBe("Bekijk dit NWD-diploma!");
    expect(result.description).toBe(
      "Een nieuw diploma voor Zwaardboot 1-mans Jeugd 1 bij Jachthaven!",
    );
    expect(result.openGraph).toMatchObject({
      title: result.title,
      description: result.description,
    });
    expect(JSON.stringify(result)).not.toContain(FIRST_NAME);
  });
});
