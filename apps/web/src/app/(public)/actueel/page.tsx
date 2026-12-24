import { createPageMetadata } from "~/lib/page-metadata";
import PageHero from "../_components/style/page-hero";
import ArticlesList from "./_components/articles-list";
import SideNavActueel from "./_components/side-nav";

export const generateMetadata = createPageMetadata({
  title: "Actueel: nieuws over het NWD",
  description:
    "Nieuws, achtergronden en persberichten van het Nationaal Watersportdiploma, voor watersporters, instructeurs en vaarscholen.",
  path: "/actueel",
});

export default function Page() {
  return (
    <main>
      <PageHero>
        <div className="px-4 lg:px-16">
          <div className="grid gap-6 text-white">
            <h1 className="max-w-lg text-4xl font-bold lg:text-5xl xl:text-6xl">
              Actueel
            </h1>
            <p className="text-xl">
              Blijf op de hoogte van het laatste nieuws en vereniging updates.
            </p>
          </div>
        </div>
      </PageHero>
      <div className="mt-12 grid grid-cols-1 gap-12 px-4 sm:grid-cols-[1fr_3fr] lg:px-16">
        <div className="flex justify-end">
          <SideNavActueel />
        </div>
        <ArticlesList />
      </div>
    </main>
  );
}
