"use client";

import { useSelectedLayoutSegments } from "next/navigation";
import PageHero from "~/app/(public)/_components/style/page-hero";
import type { PageWithMeta } from "../../../types";

export default function MdxPageHeader({ pages }: { pages: PageWithMeta[] }) {
  const currentSegments = useSelectedLayoutSegments();

  if (!currentSegments.includes("disciplines")) {
    const normalizedPages = pages.map((page) => ({
      title: page.heading ?? page.title,
      segments: [...page.pathSegments, page.slug].filter(Boolean),
      description: page.description,
    }));

    const activePage = normalizedPages
      .filter(
        (page) =>
          page.segments.length <= currentSegments.length &&
          page.segments.every(
            (segment, index) => currentSegments[index] === segment,
          ),
      )
      .sort((a, b) => b.segments.length - a.segments.length)[0];

    // Pages below the active one, such as a discipline, bring their own h1.
    const Heading =
      activePage && activePage.segments.length < currentSegments.length
        ? "p"
        : "h1";

    return (
      <PageHero>
        <div className="px-4 lg:px-16">
          <div className="grid gap-6 text-white">
            <Heading className="text-4xl font-bold lg:text-5xl xl:text-6xl">
              {activePage?.title}
            </Heading>
            {activePage?.description ? (
              <p className="text-xl">{activePage.description}</p>
            ) : null}
          </div>
        </div>
      </PageHero>
    );
  }

  // `disciplines` as the last segment is a page without an h1 of its own.
  const Heading = currentSegments.at(-1) === "disciplines" ? "h1" : "p";

  return (
    <PageHero>
      <div className="px-4 lg:px-16">
        <div className="grid gap-6 text-white">
          <Heading className="text-4xl font-bold lg:text-5xl xl:text-6xl">
            {"Disciplines"}
          </Heading>
        </div>
      </div>
    </PageHero>
  );
}
