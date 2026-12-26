// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import Breadcrumb from "~/app/(public)/_components/breadcrumb";
import { JsonLd } from "~/app/(public)/_components/json-ld";
import DiplomaTabs from "~/app/(public)/(landing)/_components/diplomalijn-tabs";
import { buildLlmsTxt } from "~/lib/llms-txt";
import {
  buildLocationsItemList,
  ORGANIZATION_DETAILS,
} from "~/lib/structured-data";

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

describe("ORGANIZATION_DETAILS and locations ItemList", () => {
  it("describes Vereniging Nationaal Watersportdiploma with KvK and address", () => {
    expect(ORGANIZATION_DETAILS.legalName).toBe(
      "Vereniging Nationaal Watersportdiploma",
    );
    expect(ORGANIZATION_DETAILS.identifier).toEqual({
      "@type": "PropertyValue",
      propertyID: "KvK",
      value: "92327249",
    });
    expect(ORGANIZATION_DETAILS.address.addressLocality).toBe("Den Haag");
  });

  it("sorts locations deterministically in ItemList structured data", () => {
    const list = buildLocationsItemList([
      {
        name: "Zeilschool Pean",
        websiteUrl: "https://pean.nl",
        city: "Nes",
        province: "Friesland",
      },
      {
        name: "De Brielse Zeilschool",
        websiteUrl: "https://debrielsezeilschool.nl",
      },
    ]);

    expect(list.numberOfItems).toBe(2);
    expect(list.itemListElement.map((entry) => entry.item.name)).toEqual([
      "De Brielse Zeilschool",
      "Zeilschool Pean",
    ]);
    expect(list.itemListElement[1]?.item.address).toEqual({
      "@type": "PostalAddress",
      addressLocality: "Nes",
      addressRegion: "Friesland",
      addressCountry: "NL",
    });
  });
});

describe("DiplomaTabs SSR output", () => {
  it("keeps all disciplines and course links in the rendered HTML", () => {
    const html = renderToStaticMarkup(
      <DiplomaTabs
        disciplines={[
          { id: "1", handle: "kielboot", title: "Kielboot" },
          { id: "2", handle: "windsurfen", title: "Windsurfen" },
        ]}
        courses={[
          {
            id: "c1",
            handle: "kielboot-jeugd",
            title: "Kielboot Jeugd",
            disciplineId: "1",
          },
          {
            id: "c2",
            handle: "windsurfen-jeugd",
            title: "Windsurfen Jeugd",
            disciplineId: "2",
          },
        ]}
      />,
    );

    expect(html).toContain(
      "/diplomalijn/consument/disciplines/kielboot/kielboot-jeugd",
    );
    expect(html).toContain(
      "/diplomalijn/consument/disciplines/windsurfen/windsurfen-jeugd",
    );
  });
});

describe("buildLlmsTxt", () => {
  it("lists legal identity, separated disciplines, and sorted locations", () => {
    const text = buildLlmsTxt({
      consumerDisciplines: [{ handle: "kielboot", title: "Kielboot" }],
      instructorOnlyDisciplines: [{ handle: "bijboot", title: "Bijboot" }],
      locations: [
        { name: "Zeilschool Pean", city: "Nes", province: "Friesland" },
        {
          name: "De Brielse Zeilschool",
          websiteUrl: "https://debrielsezeilschool.nl",
        },
      ],
      helpArticles: [
        {
          slug: "nwd-of-cwo-wat-is-het-beste-voor-jou",
          title: "NWD vs CWO",
          summary: "Vergelijking tussen NWD en CWO.",
        },
      ],
    });

    expect(text).toContain("Vereniging Nationaal Watersportdiploma");
    expect(text).toContain("KvK 92327249");
    expect(text).toContain(
      `${SITE}/diplomalijn/consument/disciplines/kielboot`,
    );
    expect(text).toContain(
      `${SITE}/diplomalijn/instructeur/eigenvaardigheid/bijboot`,
    );
    expect(text.indexOf("De Brielse Zeilschool")).toBeLessThan(
      text.indexOf("Zeilschool Pean"),
    );
  });
});
