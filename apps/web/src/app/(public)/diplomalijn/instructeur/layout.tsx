"use cache";
import { constants } from "@nawadi/lib";

import type { ResolvingMetadata } from "next";
import { cacheLife } from "next/cache";
import MdxPageHeader from "~/app/(public)/_components/mdx-page-header";
import { Prose } from "~/app/(public)/_components/prose";
import { getAllDiplomalijnInstructeurPages } from "~/lib/mdx-pages";
import { createSectionMetadata } from "~/lib/page-metadata";
import SideNav from "./_components/side-nav";

const sectionMetadata = createSectionMetadata({
  template: `%s - Instructeurslijn | ${constants.APP_NAME}`,
  default: "Instructeurslijn",
});

export async function generateMetadata(
  props: unknown,
  parent: ResolvingMetadata,
) {
  cacheLife("days");

  return sectionMetadata(props, parent);
}

export default async function Layout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  cacheLife("days");

  const pages = await getAllDiplomalijnInstructeurPages();

  return (
    <main>
      <MdxPageHeader pages={pages} />
      <div className="mt-12 grid grid-cols-1 items-start gap-12 px-4 sm:grid-cols-[1fr_3fr] lg:px-16">
        <div className="flex justify-end h-full">
          <SideNav />
        </div>
        <Prose className="max-w-4xl" data-mdx-content>
          {children}
        </Prose>
      </div>
    </main>
  );
}
