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
  alternateName: "NWD",
  sameAs: [
    constants.FACEBOOK_URL,
    constants.INSTAGRAM_URL,
    constants.LINKEDIN_URL,
    constants.TIKTOK_URL,
    constants.YOUTUBE_URL,
  ],
};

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
