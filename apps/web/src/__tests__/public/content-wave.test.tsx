// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { JsonLd } from "~/app/(public)/_components/json-ld";
import {
  CONSUMER_DISCIPLINE_CONTENT,
  getConsumerDisciplineContent,
} from "~/app/(public)/diplomalijn/consument/disciplines/_data/discipline-content";
import {
  buildVaarlocatiesFaqJsonLd,
  groupLocationsByProvince,
  VAARLOCATIES_FAQ_ITEMS,
} from "~/app/(public)/vaarlocaties/_lib/location-sections";

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

const { getHelpArticles } = await import("~/lib/article-2");

describe("consumer discipline content", () => {
  const expectedHandles = [
    "zwaardboot-1-mans",
    "zwaardboot-2-mans",
    "kielboot",
    "catamaran",
    "windsurfen",
    "jachtzeilen",
  ];

  it("provides factual overview, vessels, audience and metadata for all 6 consumer disciplines", () => {
    expect(Object.keys(CONSUMER_DISCIPLINE_CONTENT)).toEqual(expectedHandles);

    for (const handle of expectedHandles) {
      const content = getConsumerDisciplineContent(handle);
      expect(content).toBeDefined();
      expect(content?.metaDescription).toContain("NWD 1 t/m 4");
      expect(content?.overviewHeading.length).toBeGreaterThan(5);
      expect(content?.overview.length).toBeGreaterThan(40);
      expect(content?.typicalVessels.length).toBeGreaterThan(15);
      expect(content?.audience.length).toBeGreaterThan(25);
    }
  });

  it("returns undefined for unknown discipline handles", () => {
    expect(
      getConsumerDisciplineContent("onbekende-discipline"),
    ).toBeUndefined();
  });
});

describe("vaarlocaties province grouping and FAQ structured data", () => {
  it("groups named locations by province alphabetically and sorts schools within each province", () => {
    const groups = groupLocationsByProvince([
      {
        id: "1",
        name: "Zeilschool Pean",
        city: "Nes",
        province: "Friesland",
        websiteUrl: "https://pean.nl",
      },
      {
        id: "2",
        name: "De Morra",
        city: "Hemelum",
        province: "Friesland",
        websiteUrl: "https://demorra.nl",
      },
      {
        id: "3",
        name: "Zeilschool De Vinkeveense Plassen",
        city: "Vinkeveen",
        province: "Utrecht",
      },
      {
        id: "4",
        name: "Locatie Zonder Provincie",
        city: "Onbekend",
      },
      {
        id: "5",
        name: null,
        province: "Noord-Holland",
      },
    ]);

    expect(groups.map((g) => g.province)).toEqual([
      "Friesland",
      "Utrecht",
      "Overige locaties",
    ]);
    expect(groups[0]?.locations.map((l) => l.name)).toEqual([
      "De Morra",
      "Zeilschool Pean",
    ]);
    expect(groups[2]?.locations.map((l) => l.name)).toEqual([
      "Locatie Zonder Provincie",
    ]);
  });

  it("builds valid FAQPage JSON-LD covering all 4 vaarlocaties questions and links key pages", () => {
    const schema = buildVaarlocatiesFaqJsonLd();
    const html = renderToStaticMarkup(<JsonLd data={schema} />);
    const parsed = JSON.parse(
      html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1] ??
        "null",
    );

    expect(parsed["@type"]).toBe("FAQPage");
    expect(parsed.mainEntity).toHaveLength(4);
    expect(parsed.mainEntity[0]).toEqual({
      "@type": "Question",
      name: VAARLOCATIES_FAQ_ITEMS[0]?.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: VAARLOCATIES_FAQ_ITEMS[0]?.answer,
      },
    });

    const allLinks = VAARLOCATIES_FAQ_ITEMS.flatMap((item) =>
      item.links.map((link) => link.href),
    );
    expect(allLinks).toContain("/erkenningen");
    expect(allLinks).toContain("/vaarlocaties/kwaliteitsgarantie");
    expect(allLinks).toContain("/diplomalijn/consument/overgang-cwo");
    expect(allLinks).toContain("/help/artikel/zeildiploma-voor-kinderen");
  });
});

describe("help articles loading", () => {
  it("loads the zeildiploma-voor-kinderen guide with valid frontmatter and expected sections", async () => {
    const articles = await getHelpArticles();
    const kidsGuide = articles.find(
      (article) => article.slug === "zeildiploma-voor-kinderen",
    );

    expect(kidsGuide).toBeDefined();
    expect(kidsGuide?.category).toBe("diplomalijn");
    expect(kidsGuide?.metadata).toMatchObject({
      title: "Zeildiploma voor kinderen en jongeren (6–14 jaar)",
      publishedAt: "2026-12-26",
      lastUpdatedAt: "2026-12-26",
      isPopulair: true,
    });
    expect(kidsGuide?.content).toContain("KvK 92327249");
    expect(kidsGuide?.content).toContain("Jeugd (6–12 jaar)");
    expect(kidsGuide?.content).toContain("Jongeren (10–14 jaar)");
    expect(kidsGuide?.content).toContain("/vaarlocaties/kwaliteitsgarantie");
    expect(kidsGuide?.content).toContain("<Faq question=");
  });
});

function collectMdxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectMdxFiles(fullPath));
    } else if (entry.name.endsWith(".mdx")) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("public MDX table rendering guard", () => {
  const publicDir = path.resolve(process.cwd(), "src/app/(public)");
  const pipeTableSeparator = /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/m;

  it("does not use Markdown pipe tables in public MDX files (neither mdxRs nor HelpArticle enable GFM tables)", () => {
    const mdxFiles = collectMdxFiles(publicDir);
    expect(mdxFiles.length).toBeGreaterThan(0);

    for (const filePath of mdxFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content, `Markdown pipe table found in ${filePath}`).not.toMatch(
        pipeTableSeparator,
      );
    }
  });

  it("renders CWO comparison tables as semantic HTML tables", () => {
    const files = [
      path.join(publicDir, "diplomalijn/consument/overgang-cwo/page.mdx"),
      path.join(
        publicDir,
        "help/artikel/_content/diplomalijn/nwd-of-cwo-wat-is-het-beste-voor-jou.mdx",
      ),
    ];

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content).toContain("<table>");
      expect(content).not.toMatch(pipeTableSeparator);
    }
  });
});
