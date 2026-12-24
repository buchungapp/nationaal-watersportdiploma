import type { Metadata, ResolvingMetadata } from "next";

interface PageMetadata {
  /** Without the site name: the layouts' title templates add it. */
  title: string;
  description: string;
  /** The page's own address, starting with a slash. */
  path: string;
}

/**
 * Title, description, canonical and Open Graph data of one page.
 *
 * Next.js replaces `openGraph` as a whole when a page sets it, so the fields
 * the page does not set (image, site name, locale) are copied from the layout.
 */
export async function resolvePageMetadata(
  { title, description, path }: PageMetadata,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const { openGraph } = await parent;

  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { ...openGraph, title, description, url: path },
  };
}

/** A `generateMetadata` for a page whose metadata is known in advance. */
export function createPageMetadata(page: PageMetadata) {
  return function generateMetadata(
    _props: unknown,
    parent: ResolvingMetadata,
  ): Promise<Metadata> {
    return resolvePageMetadata(page, parent);
  };
}

/** A `generateMetadata` for a layout that names its section in every title. */
export function createSectionMetadata(title: {
  template: string;
  default: string;
}) {
  return async function generateMetadata(
    _props: unknown,
    parent: ResolvingMetadata,
  ): Promise<Metadata> {
    const { openGraph } = await parent;

    return { title, openGraph: { ...openGraph, title } };
  };
}
