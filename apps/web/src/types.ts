export interface Page {
  title: string;
  /** Optional hero heading when the sidebar label (`title`) is too generic. */
  heading?: string;
  description?: React.ReactNode;
  order?: number;
}

export type PageWithMeta = Page & {
  slug: string | null;
  pathSegments: string[];
};
