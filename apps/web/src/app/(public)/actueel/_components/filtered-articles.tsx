"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Suspense } from "react";
import type { ArticleCategory } from "~/lib/articles";

export interface FilterableArticle {
  slug: string;
  category: ArticleCategory;
  content: ReactNode;
}

function Articles({ articles }: { articles: FilterableArticle[] }) {
  return (
    <div className="flex flex-col justify-center gap-16">
      {articles.length < 1 ? (
        <p className="text-2xl text-slate-500">
          Er zijn geen artikelen gevonden.
        </p>
      ) : null}
      {articles.map((article) => (
        <div key={article.slug} className="grid gap-2 sm:grid-cols-[12rem_1fr]">
          {article.content}
        </div>
      ))}
    </div>
  );
}

function ArticlesForFilter({ articles }: { articles: FilterableArticle[] }) {
  // An empty `?filter=` counts as no filter.
  const filters = useSearchParams().getAll("filter").filter(Boolean);

  return (
    <Articles
      articles={
        filters.length > 0
          ? articles.filter((article) => filters.includes(article.category))
          : articles
      }
    />
  );
}

/**
 * The articles, filtered by `?filter=` in the browser. The filter is unknown
 * while prerendering, so the page's HTML holds the complete list.
 */
export function FilteredArticles({
  articles,
}: {
  articles: FilterableArticle[];
}) {
  return (
    <Suspense fallback={<Articles articles={articles} />}>
      <ArticlesForFilter articles={articles} />
    </Suspense>
  );
}
