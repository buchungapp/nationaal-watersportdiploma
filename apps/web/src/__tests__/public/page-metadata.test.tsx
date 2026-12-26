// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { cleanup, render, screen } from "@testing-library/react";
import type { ResolvedMetadata } from "next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getEigenvaardigheidPath } from "~/app/(public)/diplomalijn/instructeur/_data/jachtzeilen-ev";
import { excerpt } from "~/lib/excerpt";
import { createPageMetadata } from "~/lib/page-metadata";

const mocks = vi.hoisted(() => ({ segments: [] as string[] }));

vi.mock("next/navigation", () => ({
  useSelectedLayoutSegments: () => mocks.segments,
}));

const { default: MdxPageHeader } = await import(
  "~/app/(public)/_components/mdx-page-header"
);
const { HelpHeading } = await import(
  "~/app/(public)/help/_components/help-heading"
);

afterEach(cleanup);

describe("createPageMetadata", () => {
  it("describes the page itself and keeps the layout's image and site name", async () => {
    const parent = Promise.resolve({
      openGraph: {
        title: { absolute: "NWD", template: null },
        description: "Homepage",
        url: "https://example.com/",
        siteName: "NWD",
        images: [{ url: "https://example.com/og.png" }],
      },
    } as unknown as ResolvedMetadata);

    const metadata = await createPageMetadata({
      title: "Bestuur",
      description: "Over het bestuur",
      path: "/vereniging/bestuur",
    })({}, parent);

    expect(metadata).toEqual({
      title: "Bestuur",
      description: "Over het bestuur",
      alternates: { canonical: "/vereniging/bestuur" },
      openGraph: {
        title: "Bestuur",
        description: "Over het bestuur",
        url: "/vereniging/bestuur",
        siteName: "NWD",
        images: [{ url: "https://example.com/og.png" }],
      },
    });
  });
});

describe("getEigenvaardigheidPath", () => {
  it.each([
    ["kielboot", "/diplomalijn/instructeur/eigenvaardigheid/kielboot"],
    [
      "jachtzeilen",
      "/diplomalijn/instructeur/eigenvaardigheid/jachtzeilen/zee-instructeurs",
    ],
  ])("leads to the page of a %s course", (discipline, path) => {
    const course = {
      handle: "zee-instructeurs",
      discipline: { handle: discipline },
    };
    expect(getEigenvaardigheidPath(course, [course])).toBe(path);
  });

  it("leads nowhere for a discipline with two courses, whose page is a 404", () => {
    const course = { handle: "a", discipline: { handle: "kielboot" } };
    expect(
      getEigenvaardigheidPath(course, [course, { ...course, handle: "b" }]),
    ).toBeNull();
  });
});

describe("excerpt", () => {
  it("returns a short Markdown text as plain text", () => {
    expect(
      excerpt("Zie [het CBR](https://www.cbr.nl) & de *app*.\n\nTot ziens!"),
    ).toBe("Zie het CBR & de app. Tot ziens!");
  });

  it("cuts a long text between words", () => {
    expect(excerpt("Een twee, drie vier", 11)).toBe("Een twee…");
  });
});

describe("one main heading per page", () => {
  const pages = [
    {
      title: "Introductie",
      heading: "Diplomalijn consumenten",
      slug: null,
      pathSegments: [],
    },
    { title: "Eigenvaardigheid", slug: "eigenvaardigheid", pathSegments: [] },
  ];

  it.each([
    // [layout segments, hero text, whether the hero is the page's h1]
    [[], "Diplomalijn consumenten", true],
    [["eigenvaardigheid"], "Eigenvaardigheid", true],
    [["eigenvaardigheid", "disciplines"], "Disciplines", true],
    [["eigenvaardigheid", "kielboot"], "Eigenvaardigheid", false],
    [["disciplines", "kielboot"], "Disciplines", false],
    [["disciplines", "kielboot", "jeugd"], "Disciplines", false],
  ])("diplomalijn hero for %j", (segments, text, isHeading) => {
    mocks.segments = segments;
    render(<MdxPageHeader pages={pages} />);
    expect(screen.getByText(text).tagName).toBe(isHeading ? "H1" : "P");
  });

  it.each([
    [[], "H1"],
    [["artikel", "een-artikel"], "P"],
  ])("help centre hero for %j", (segments, tag) => {
    mocks.segments = segments;
    render(<HelpHeading />);
    expect(screen.getByText("Hoe kunnen we helpen?").tagName).toBe(tag);
  });
});
