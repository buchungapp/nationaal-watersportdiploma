import { constants } from "@nawadi/lib";
import type { MetadataRoute } from "next";
import {
  getHelpArticles,
  getHelpCategories,
  getHelpFaqs,
} from "~/lib/article-2";
import { getAllArticles } from "~/lib/articles";
import {
  getAllDiplomalijnConsumentenPages,
  getAllDiplomalijnInstructeurPages,
} from "~/lib/mdx-pages";
import { listCourses } from "~/lib/nwd";
import {
  getEigenvaardigheidPath,
  JACHTZEILEN_EV_BASE,
  JACHTZEILEN_EV_HANDLE,
} from "./(public)/diplomalijn/instructeur/_data/jachtzeilen-ev";
import { verenigingSegments } from "./(public)/vereniging/_utils/segments";

/** The discipline and course pages of the diplomalijn, from the database. */
async function listCoursePaths() {
  const [consumentCourses, instructeurCourses] = await Promise.all([
    listCourses("consument"),
    listCourses("instructeur"),
  ]);

  const consumentPaths = consumentCourses.flatMap((course) => {
    const discipline = `/diplomalijn/consument/disciplines/${course.discipline.handle}`;
    return [discipline, `${discipline}/${course.handle}`];
  });

  // Disciplines without an instructor course have a placeholder page, which is
  // left out.
  const instructeurPaths = instructeurCourses.flatMap((course) => {
    const path = getEigenvaardigheidPath(course, instructeurCourses);
    if (!path) return [];
    return course.discipline.handle === JACHTZEILEN_EV_HANDLE
      ? [JACHTZEILEN_EV_BASE, path]
      : [path];
  });

  return [...new Set([...consumentPaths, ...instructeurPaths])];
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const BASE_URL = constants.WEBSITE_URL;

  const [
    articles,
    dcPages,
    diPages,
    helpArticles,
    helpFaqs,
    helpCategories,
    coursePaths,
  ] = await Promise.all([
    getAllArticles(),
    getAllDiplomalijnConsumentenPages(),
    getAllDiplomalijnInstructeurPages(),
    getHelpArticles(),
    getHelpFaqs(),
    getHelpCategories(),
    listCoursePaths(),
  ]);

  const articleMaps: MetadataRoute.Sitemap = articles.map((article) => ({
    url: `${BASE_URL}/actueel/${article.slug}`,
    changeFrequency: "monthly",
    lastModified: new Date(article.date),
    priority: 0.8,
  }));

  const consument: MetadataRoute.Sitemap = dcPages.map((page) => ({
    url: `${BASE_URL}/diplomalijn/consument/${page.pathSegments.join("/")}${page.pathSegments.length > 0 ? "/" : ""}${page.slug ?? ""}`,
    changeFrequency: "monthly",
    priority: 0.7,
  }));

  const instructeur: MetadataRoute.Sitemap = diPages.map((page) => ({
    url: `${BASE_URL}/diplomalijn/instructeur/${page.pathSegments.join("/")}${page.pathSegments.length > 0 ? "/" : ""}${page.slug ?? ""}`,
    changeFrequency: "monthly",
    priority: 0.7,
  }));

  const courses: MetadataRoute.Sitemap = coursePaths.map((path) => ({
    url: `${BASE_URL}${path}`,
    changeFrequency: "monthly",
    priority: 0.7,
  }));

  const vereniging: MetadataRoute.Sitemap = verenigingSegments.map((page) => ({
    url: `${BASE_URL}/vereniging/${page.pathSegments.join("/")}${page.pathSegments.length > 0 ? "/" : ""}${page.slug ?? ""}`,
    changeFrequency: "monthly",
    priority: 0.7,
  }));

  const helpArticlePages: MetadataRoute.Sitemap = helpArticles.map(
    (article) => ({
      url: `${BASE_URL}/help/artikel/${article.slug}`,
      changeFrequency: "monthly",
      lastModified: new Date(article.metadata.lastUpdatedAt),
      priority: 0.8,
    }),
  );

  const helpFaqPages: MetadataRoute.Sitemap = helpFaqs.map((faq) => ({
    url: `${BASE_URL}/help/veelgestelde-vragen/${faq.slug}`,
    changeFrequency: "monthly",
    lastModified: new Date(faq.metadata.lastUpdatedAt),
    priority: 0.6,
  }));

  const helpCategoryPages: MetadataRoute.Sitemap = helpCategories.map(
    (category) => ({
      url: `${BASE_URL}/help/categorie/${category.slug}`,
      changeFrequency: "monthly",
      priority: 0.7,
    }),
  );

  return (
    [
      {
        url: `${BASE_URL}`,
        changeFrequency: "monthly",
        priority: 1,
      },
      {
        url: `${BASE_URL}/vaarlocaties`,
        changeFrequency: "monthly",
        priority: 0.8,
      },
      {
        url: `${BASE_URL}/voor-vaarlocaties`,
        changeFrequency: "monthly",
        priority: 0.8,
      },
      {
        url: `${BASE_URL}/vaarlocaties/kwaliteitsgarantie`,
        changeFrequency: "monthly",
        priority: 0.8,
      },
      {
        url: `${BASE_URL}/help`,
        changeFrequency: "monthly",
        priority: 0.8,
      },
      {
        url: `${BASE_URL}/contact`,
        changeFrequency: "monthly",
        priority: 0.8,
      },
      {
        url: `${BASE_URL}/actueel`,
        changeFrequency: "weekly",
        priority: 0.8,
      },
      {
        url: `${BASE_URL}/cashback`,
        changeFrequency: "weekly",
        priority: 0.8,
      },
      {
        url: `${BASE_URL}/erkenningen`,
        changeFrequency: "monthly",
        priority: 0.8,
      },
      {
        url: `${BASE_URL}/partners`,
        changeFrequency: "monthly",
        priority: 0.6,
      },
      ...articleMaps,
      ...consument,
      ...instructeur,
      ...courses,
      ...vereniging,
      {
        url: `${BASE_URL}/help/veelgestelde-vragen`,
        changeFrequency: "monthly",
        priority: 0.7,
      },
      ...helpArticlePages,
      ...helpFaqPages,
      ...helpCategoryPages,
      {
        url: `${BASE_URL}/merk`,
        changeFrequency: "monthly",
        priority: 0.6,
      },
      {
        url: `${BASE_URL}/privacy`,
        changeFrequency: "monthly",
        priority: 0.3,
      },
    ] as MetadataRoute.Sitemap
  ).map((page) => ({
    ...page,
    url: page.url.replace(/\/$/, ""),
  }));
}
