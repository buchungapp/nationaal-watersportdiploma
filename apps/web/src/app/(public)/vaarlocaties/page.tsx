import Link from "next/link";
import { Badge } from "~/app/(dashboard)/_components/badge";
import { TouchTarget } from "~/app/(dashboard)/_components/button";
import FaqDisclosure from "~/app/(public)/_components/faq/faq";
import { JsonLd } from "~/app/(public)/_components/json-ld";
import type { SocialPlatform } from "~/lib/nwd";
import { createPageMetadata } from "~/lib/page-metadata";
import { buildLocationsItemList } from "~/lib/structured-data";
import { normalizeUrl } from "~/utils/normalize-url";
import { shuffle } from "~/utils/shuffle";
import {
  Facebook,
  Instagram,
  LinkedIn,
  TikTok,
  Whatsapp,
  X,
  YouTube,
} from "../../_components/socials";
import {
  LocationsMap,
  LocationsMapContainer,
  SelectedLocationProvider,
} from "../_components/locations-map";
import PageHero from "../_components/style/page-hero";
import LocationCard, {
  SetActiveLocationButton,
} from "./_components/location-card";
import {
  buildVaarlocatiesFaqJsonLd,
  groupLocationsByProvince,
  VAARLOCATIES_FAQ_ITEMS,
} from "./_lib/location-sections";
import { type Location, retrieveLocations } from "./_lib/retrieve-locations";

export const generateMetadata = createPageMetadata({
  title: "Vaarlocaties: erkende zeilscholen en vaarscholen in Nederland",
  description:
    "Vind een NWD-erkende zeilschool, vaarschool of vaarlocatie bij jou in de buurt. Bekijk alle aangesloten scholen op de kaart en per provincie.",
  path: "/vaarlocaties",
});

const platformComponents = {
  whatsapp: Whatsapp,
  instagram: Instagram,
  tiktok: TikTok,
  facebook: Facebook,
  youtube: YouTube,
  x: X,
  linkedin: LinkedIn,
} as const;

export default async function Page() {
  const locations = await retrieveLocations();
  const provinceGroups = groupLocationsByProvince(locations);

  return (
    <>
      <JsonLd data={buildLocationsItemList(locations)} />
      <JsonLd data={buildVaarlocatiesFaqJsonLd()} />
      <PageHero>
        <div className="px-4 lg:px-16">
          <div className="grid gap-6 text-white">
            <h1 className="max-w-lg text-4xl font-bold lg:text-5xl xl:text-6xl">
              Vaarlocaties
            </h1>
            <p className="text-xl">
              Vind een erkende zeilschool, vaarschool of vaarlocatie bij jou in
              de buurt.
            </p>
          </div>
        </div>
      </PageHero>
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
        <div className="max-w-prose prose">
          <p className="mt-0 text-lg">
            Op zoek naar een erkende zeilschool of vaarschool bij jou in de
            buurt? Hieronder vind je alle vaarlocaties die zijn aangesloten bij
            het Nationaal Watersportdiploma. Klik op de website van een locatie
            voor het cursusaanbod en meer informatie.
          </p>
          <p>
            Benieuwd wat je bij een NWD-vaarlocatie qua veiligheid, kwaliteit en
            plezier mag verwachten?{" "}
            <Link
              href="/vaarlocaties/kwaliteitsgarantie"
              className="text-branding-dark hover:underline"
            >
              Bekijk de kwaliteitsgarantie
            </Link>
            . Zoek je een zeilschool of zeilkamp voor je kind? Lees dan onze
            gids over het{" "}
            <Link
              href="/help/artikel/zeildiploma-voor-kinderen"
              className="text-branding-dark hover:underline"
            >
              zeildiploma voor kinderen en jongeren (6–14 jaar)
            </Link>
            .
          </p>
        </div>

        <LocationsMapContainer>
          <SelectedLocationProvider locations={locations}>
            <div className="mt-16 grid grid-cols-1 lg:grid-cols-3 gap-12">
              <LocationList locations={locations} />
              <div className="w-full lg:col-span-2 h-[80vh] rounded-sm overflow-hidden">
                <LocationsMap locations={locations} />
              </div>
            </div>
          </SelectedLocationProvider>
        </LocationsMapContainer>

        {provinceGroups.length > 0 && (
          <section
            aria-labelledby="zeilscholen-per-provincie"
            className="mt-20 border-t border-slate-200 pt-14"
          >
            <div className="max-w-3xl">
              <h2
                id="zeilscholen-per-provincie"
                className="text-2xl font-bold text-slate-900 sm:text-3xl"
              >
                Erkende zeilscholen en vaarscholen per provincie
              </h2>
              <p className="mt-3 text-base text-slate-600">
                Alle aangesloten NWD-vaarlocaties op een rij, gegroepeerd per
                provincie. Voor verenigingen en Scouting biedt het
                Watersportverbond dezelfde diplomalijn aan via de Watersport
                Academy.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {provinceGroups.map((group) => (
                <div
                  key={group.province}
                  className="rounded-xl border border-slate-200 bg-white p-5"
                >
                  <h3 className="text-lg font-semibold text-slate-900">
                    {group.province}
                  </h3>
                  <ul className="mt-3 space-y-2 text-sm text-slate-700">
                    {group.locations.map((location) => (
                      <li key={location.id} className="leading-relaxed">
                        {location.websiteUrl ? (
                          <a
                            href={location.websiteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-branding-dark hover:underline"
                          >
                            {location.name}
                          </a>
                        ) : (
                          <span className="font-medium text-slate-900">
                            {location.name}
                          </span>
                        )}
                        {location.city ? (
                          <span className="text-slate-500">
                            {" "}
                            — {location.city}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}

        <section
          aria-labelledby="veelgestelde-vragen-zeilscholen"
          className="mt-20 border-t border-slate-200 pt-14"
        >
          <div className="max-w-3xl">
            <h2
              id="veelgestelde-vragen-zeilscholen"
              className="text-2xl font-bold text-slate-900 sm:text-3xl"
            >
              Veelgestelde vragen over NWD-zeilscholen
            </h2>
            <p className="mt-3 text-base text-slate-600">
              Antwoorden op veelgestelde vragen over het keurmerk, de erkenning
              en de overstap van CWO naar het Nationaal Watersportdiploma.
            </p>
          </div>

          <dl className="mt-8 max-w-4xl divide-y divide-slate-900/10 rounded-lg border border-slate-900/10">
            {VAARLOCATIES_FAQ_ITEMS.map((item, index) => (
              <FaqDisclosure
                key={item.id}
                question={item.question}
                defaultOpen={index === 0}
              >
                <p className="text-sm text-slate-600 sm:text-base">
                  {item.answer}
                </p>
                {item.links.length > 0 ? (
                  <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium">
                    {item.links.map((link) => (
                      <li key={link.href}>
                        <Link
                          href={link.href}
                          className="text-branding-dark hover:underline"
                        >
                          {link.label} →
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </FaqDisclosure>
            ))}
          </dl>
        </section>
      </div>
    </>
  );
}

function LocationList({ locations }: { locations: Location[] }) {
  // for each possible color in the badge component, we want to assign a color to a province
  const provinceColors = {
    Friesland: "blue",
    "Noord-Holland": "orange",
    "Zuid-Holland": "green",
    Utrecht: "yellow",
    Flevoland: "sky",
    Overijssel: "rose",
    Gelderland: "purple",
    Drenthe: "violet",
    Groningen: "cyan",
    "Noord-Brabant": "amber",
    Limburg: "red",
    Zeeland: "teal",
  } as const;

  return (
    <div className="flex flex-col space-y-4 h-full lg:max-h-[80vh] lg:overflow-y-auto">
      {/* No location is always on top: each time the prerendered page refreshes
          (every hour, see retrieveLocations), it draws a new order. */}
      {shuffle(locations).map((location) => (
        <LocationCard key={location.id} location={location}>
          <div className="flex items-center justify-between">
            {/* Star rating */}
            {/* <Link
                        // Link to Google Maps page
                        href={location.googleUrl!}
                        target="_blank"
                        className="inline-flex items-center space-x-1"
                      >
                        <StarIcon className="size-4 text-branding-dark" />
                        <span className="font-semibold">{location.rating}</span>
                        <span className="text-sm text-slate-600">
                          ({location.user_ratings_total} reviews)
                        </span>
                      </Link> */}

            {location.province ? (
              <Badge
                color={
                  provinceColors[
                    location.province as keyof typeof provinceColors
                  ]
                }
              >
                {location.province}
              </Badge>
            ) : null}
          </div>

          <div className="block">
            <SetActiveLocationButton location={location}>
              <h3 className="text-lg mt-1.5 font-semibold leading-6 text-slate-900">
                {location.name}
              </h3>
            </SetActiveLocationButton>
          </div>
          {location.websiteUrl ? (
            <Link
              className="text-branding-dark hover:text-branding-light text-sm"
              href={location.websiteUrl}
              target="_blank"
            >
              {normalizeUrl(location.websiteUrl).split("//")[1]}
            </Link>
          ) : null}
          <address className="mt-3 space-y-1 text-sm not-italic leading-6 text-slate-600">
            <p>{location.city}</p>
          </address>

          {/* Socials */}
          <ul className="flex gap-x-5 mt-6">
            {location.socialMedia
              .sort((a, b) => {
                const order: SocialPlatform[] = [
                  "whatsapp",
                  "instagram",
                  "tiktok",
                  "facebook",
                  "youtube",
                  "linkedin",
                  "x",
                ];
                return order.indexOf(a.platform) - order.indexOf(b.platform);
              })
              .map(({ platform, url }) => {
                const IconComponent = platformComponents[platform];
                return IconComponent ? (
                  <li key={platform}>
                    <a href={url} target="_blank" rel="noopener noreferrer">
                      <TouchTarget>
                        <IconComponent className="size-4 text-branding-light/70 hover:text-branding-light" />
                      </TouchTarget>
                    </a>
                  </li>
                ) : null;
              })}
          </ul>
        </LocationCard>
      ))}
    </div>
  );
}
