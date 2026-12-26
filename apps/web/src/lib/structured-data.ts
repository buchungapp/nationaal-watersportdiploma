import { constants } from "@nawadi/lib";

/** The NWD as author and publisher. The homepage describes it in full. */
export const ORGANIZATION = {
  "@type": "Organization",
  "@id": `${constants.WEBSITE_URL}/#organization`,
  name: constants.APP_NAME,
  url: constants.WEBSITE_URL,
  logo: {
    "@type": "ImageObject",
    url: `${constants.WEBSITE_URL}/logo.svg`,
  },
};

export const ORGANIZATION_DETAILS = {
  ...ORGANIZATION,
  legalName: "Vereniging Nationaal Watersportdiploma",
  alternateName: "NWD",
  foundingDate: "2024-01-24",
  description:
    "Vereniging Nationaal Watersportdiploma (NWD) is de vereniging van erkende commerciële vaarscholen in Nederland en beheert samen met het Koninklijk Nederlands Watersportverbond de landelijke modulaire diplomalijn.",
  email: "info@nationaalwatersportdiploma.nl",
  telephone: "+31857822777",
  address: {
    "@type": "PostalAddress",
    streetAddress: "Waldorpstraat 5",
    postalCode: "2521 CA",
    addressLocality: "Den Haag",
    addressCountry: "NL",
  },
  identifier: {
    "@type": "PropertyValue",
    propertyID: "KvK",
    value: "92327249",
  },
  sameAs: [
    constants.FACEBOOK_URL,
    constants.INSTAGRAM_URL,
    constants.LINKEDIN_URL,
    constants.TIKTOK_URL,
    constants.YOUTUBE_URL,
  ],
};

export interface StructuredLocation {
  name: string | null;
  websiteUrl?: string | null;
  city?: string;
  province?: string;
}

export function buildLocationsItemList(locations: StructuredLocation[]) {
  const sorted = locations
    .filter((location): location is StructuredLocation & { name: string } =>
      Boolean(location.name),
    )
    .sort((a, b) => a.name.localeCompare(b.name, "nl"));

  return {
    "@type": "ItemList",
    name: "Erkende NWD-vaarlocaties",
    numberOfItems: sorted.length,
    itemListElement: sorted.map((location, index) => ({
      "@type": "ListItem",
      position: index + 1,
      item: {
        "@type": "SportsActivityLocation",
        name: location.name,
        ...(location.websiteUrl ? { url: location.websiteUrl } : {}),
        ...(location.city || location.province
          ? {
              address: {
                "@type": "PostalAddress",
                ...(location.city ? { addressLocality: location.city } : {}),
                ...(location.province
                  ? { addressRegion: location.province }
                  : {}),
                addressCountry: "NL",
              },
            }
          : {}),
      },
    })),
  };
}

export const WEBSITE = {
  "@type": "WebSite",
  "@id": `${constants.WEBSITE_URL}/#website`,
  // One of the sources Google uses for the site name in its results:
  // https://developers.google.com/search/docs/appearance/site-names
  name: constants.APP_NAME,
  alternateName: "NWD",
  url: `${constants.WEBSITE_URL}/`,
  inLanguage: "nl-NL",
  publisher: { "@id": ORGANIZATION["@id"] },
};
