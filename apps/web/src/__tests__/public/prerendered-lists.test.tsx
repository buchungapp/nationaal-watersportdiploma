// The article filter must leave the full list in the prerendered HTML, and the
// location list is drawn in a random order.
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { shuffle } from "~/utils/shuffle";

const mocks = vi.hoisted(() => ({ search: "", isPrerender: false }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => {
    // Next.js stops rendering here up to the nearest Suspense boundary.
    if (mocks.isPrerender) throw new Error("no search params yet");
    return new URLSearchParams(mocks.search);
  },
}));

const { FilteredArticles } = await import(
  "~/app/(public)/actueel/_components/filtered-articles"
);

const articles = [
  { slug: "a", category: "consument" as const, content: <p>Artikel A</p> },
  { slug: "b", category: "pers" as const, content: <p>Artikel B</p> },
  { slug: "c", category: "achterban" as const, content: <p>Artikel C</p> },
];

const shown = () =>
  screen.queryAllByText(/^Artikel/).map((node) => node.textContent);

afterEach(() => {
  cleanup();
  mocks.search = "";
  mocks.isPrerender = false;
  vi.restoreAllMocks();
});

describe("article filter", () => {
  it("holds every article in the prerendered HTML", () => {
    mocks.isPrerender = true;
    const html = renderToString(<FilteredArticles articles={articles} />);
    for (const name of ["Artikel A", "Artikel B", "Artikel C"]) {
      expect(html).toContain(name);
    }
  });

  it.each([
    ["", ["Artikel A", "Artikel B", "Artikel C"]],
    ["filter=", ["Artikel A", "Artikel B", "Artikel C"]],
    ["filter=pers", ["Artikel B"]],
    ["filter=pers&filter=consument", ["Artikel A", "Artikel B"]],
  ])("shows the articles for ?%s", (search, expected) => {
    mocks.search = search;
    render(<FilteredArticles articles={articles} />);
    expect(shown()).toEqual(expected);
  });

  it("says so when nothing matches", () => {
    mocks.search = "filter=onbekend";
    render(<FilteredArticles articles={articles} />);
    expect(screen.getByText("Er zijn geen artikelen gevonden.")).toBeTruthy();
  });
});

describe("shuffle", () => {
  it("draws an order without losing an item or changing the list", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const list = ["1", "2", "3"];

    expect(shuffle(list)).toEqual(["2", "3", "1"]);
    expect(list).toEqual(["1", "2", "3"]);
  });
});
