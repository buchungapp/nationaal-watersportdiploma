type JsonLdObject = { "@type": string } & Record<string, unknown>;

/** Structured data (schema.org) for search engines. Not visible on the page. */
export function JsonLd({ data }: { data: JsonLdObject }) {
  return (
    <script
      type="application/ld+json"
      suppressHydrationWarning
      // biome-ignore lint/security/noDangerouslySetInnerHtml: intentional
      dangerouslySetInnerHTML={{
        // Escape "<" so the data can never terminate the script element.
        __html: JSON.stringify({
          "@context": "https://schema.org",
          ...data,
        }).replace(/</g, "\\u003c"),
      }}
    />
  );
}
