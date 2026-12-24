import type { Metadata, ResolvingMetadata } from "next";
import { ORGANIZATION_DETAILS, WEBSITE } from "~/lib/structured-data";
import { JsonLd } from "../_components/json-ld";
import PageHero from "../_components/style/page-hero";
import Comparison from "./_components/comparison";
import Diplomalijn from "./_components/diplomalijn";
import Faq from "./_components/faq";
import Locations from "./_components/locations";
import News from "./_components/news";
import Photos from "./_components/photos";
import Seperator from "./_components/seperator";
import Stats from "./_components/stats";
import Welcome from "./_components/welcome";

// Title and description come from the layout.
export async function generateMetadata(
  _props: unknown,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const { title, openGraph } = await parent;

  return {
    alternates: { canonical: "/" },
    openGraph: {
      ...openGraph,
      // As a plain string it would get the site name appended again.
      title: { absolute: title?.absolute ?? "" },
      url: "/",
    },
  };
}

export default function Home() {
  return (
    <main className="flex flex-col items-center">
      <JsonLd data={ORGANIZATION_DETAILS} />
      <JsonLd data={WEBSITE} />
      <PageHero>
        <Welcome />
      </PageHero>
      <div className="mt-8 flex w-full max-w-(--breakpoint-2xl) mx-auto flex-col gap-16 px-4 pb-16 lg:mt-12 lg:gap-24 lg:px-8">
        <Photos />
        <Comparison />
        <Stats />
        <Diplomalijn />
        <News />
        <Locations />
        <Faq />
        <Seperator />
      </div>
    </main>
  );
}
