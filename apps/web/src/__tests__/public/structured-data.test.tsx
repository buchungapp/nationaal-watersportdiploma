// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import Breadcrumb from "~/app/(public)/_components/breadcrumb";
import { JsonLd } from "~/app/(public)/_components/json-ld";

const mocks = vi.hoisted(() => ({ listCourses: vi.fn() }));

vi.mock("~/lib/nwd", () => ({ listCourses: mocks.listCourses }));
vi.mock("~/lib/mdx-pages", () => ({
  getAllDiplomalijnConsumentenPages: async () => [
    { title: "Introductie", slug: null, pathSegments: [] },
  ],
  getAllDiplomalijnInstructeurPages: async () => [],
}));
vi.mock("~/lib/articles", () => ({
  getAllArticles: async () => [
    { slug: "abc-nieuws", date: "2026-03-16T10:00:00Z" },
  ],
}));
vi.mock("~/lib/article-2", () => ({
  getHelpArticles: async () => [],
  getHelpCategories: async () => [],
  getHelpFaqs: async () => [],
}));

const { default: sitemap } = await import("~/app/sitemap");

const SITE = "https://www.nationaalwatersportdiploma.nl";

function readJsonLd(html: string) {
  const json = html.match(
    /<script type="application\/ld\+json">(.*?)<\/script>/,
  )?.[1];
  return JSON.parse(json ?? "null");
}

describe("JsonLd", () => {
  it("cannot be closed by its own data", () => {
    const name = "</script><script>alert(1)</script>";
    const html = renderToStaticMarkup(
      <JsonLd data={{ "@type": "Thing", name }} />,
    );

    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(readJsonLd(html)).toEqual({
      "@context": "https://schema.org",
      "@type": "Thing",
      name,
    });
  });

  it("describes the breadcrumb that is on the page", () => {
    const html = renderToStaticMarkup(
      <Breadcrumb
        items={[
          { label: "Helpcentrum", href: "/help" },
          { label: "Alle vragen", href: "/help/veelgestelde-vragen" },
        ]}
      />,
    );

    expect(readJsonLd(html).itemListElement).toEqual([
      {
        "@type": "ListItem",
        position: 1,
        name: "Helpcentrum",
        item: `${SITE}/help`,
      },
      {
        "@type": "ListItem",
        position: 2,
        name: "Alle vragen",
        item: `${SITE}/help/veelgestelde-vragen`,
      },
    ]);
  });
});

describe("sitemap", () => {
  it("lists the discipline and course pages once each", async () => {
    const course = (discipline: string, handle: string) => ({
      handle,
      discipline: { handle: discipline },
    });
    mocks.listCourses.mockImplementation(async (type: string) =>
      type === "consument"
        ? [course("kielboot", "jeugd"), course("kielboot", "volwassenen")]
        : [
            course("kielboot", "kielboot-instructeurs"),
            course("jachtzeilen", "zee-instructeurs"),
            // Two courses: this discipline's page answers 404.
            course("windsurfen", "windsurfen-instructeurs"),
            course("windsurfen", "windsurfen-instructeurs-oud"),
          ],
    );

    const pages = await sitemap();
    const paths = pages.map((page) => page.url.replace(SITE, ""));

    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toContain("/partners");
    expect(
      paths.filter((path) => /disciplines|eigenvaardigheid/.test(path)),
    ).toEqual([
      "/diplomalijn/consument/disciplines/kielboot",
      "/diplomalijn/consument/disciplines/kielboot/jeugd",
      "/diplomalijn/consument/disciplines/kielboot/volwassenen",
      "/diplomalijn/instructeur/eigenvaardigheid/kielboot",
      "/diplomalijn/instructeur/eigenvaardigheid/jachtzeilen",
      "/diplomalijn/instructeur/eigenvaardigheid/jachtzeilen/zee-instructeurs",
    ]);
    expect(
      pages.find((page) => page.url.endsWith("/actueel/abc-nieuws"))
        ?.lastModified,
    ).toEqual(new Date("2026-03-16T10:00:00Z"));
  });
});
