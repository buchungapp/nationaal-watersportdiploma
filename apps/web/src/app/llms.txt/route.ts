import { cacheLife, cacheTag } from "next/cache";
import { retrieveLocations } from "~/app/(public)/vaarlocaties/_lib/retrieve-locations";
import { getHelpArticles } from "~/lib/article-2";
import { buildLlmsTxt } from "~/lib/llms-txt";
import { listCourses, listDisciplines } from "~/lib/nwd";

async function renderLlmsTxt() {
  "use cache";
  cacheLife("hours");
  cacheTag("locations");

  const [disciplines, consumerCourses, locations, helpArticles] =
    await Promise.all([
      listDisciplines(),
      listCourses("consument"),
      retrieveLocations(),
      getHelpArticles(),
    ]);

  const consumerDisciplineIds = new Set(
    consumerCourses.map((course) => course.discipline.id),
  );
  const consumerDisciplines = disciplines.filter((d) =>
    consumerDisciplineIds.has(d.id),
  );
  const instructorOnlyDisciplines = disciplines.filter(
    (d) => !consumerDisciplineIds.has(d.id),
  );

  const featuredHelp = helpArticles
    .filter(
      (article) =>
        article.category === "diplomalijn" ||
        article.category === "vereniging" ||
        article.category === "zeilkampen",
    )
    .map((article) => ({
      slug: article.slug,
      title: article.metadata.title,
      summary: article.metadata.summary,
    }));

  return buildLlmsTxt({
    consumerDisciplines,
    instructorOnlyDisciplines,
    locations,
    helpArticles: featuredHelp,
  });
}

export async function GET() {
  const body = await renderLlmsTxt();

  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
