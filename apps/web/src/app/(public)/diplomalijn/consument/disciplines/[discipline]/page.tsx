"use cache";

import { ChevronRightIcon } from "@heroicons/react/24/outline";
import type { Metadata, ResolvingMetadata } from "next";
import { cacheLife } from "next/cache";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  listCourses,
  listDisciplines,
  retrieveDisciplineByHandle,
} from "~/lib/nwd";
import { resolvePageMetadata } from "~/lib/page-metadata";
import { getConsumerDisciplineContent } from "../_data/discipline-content";

export async function generateStaticParams() {
  const disciplines = await listDisciplines();

  return disciplines.map((discipline) => ({ discipline: discipline.handle }));
}

export async function generateMetadata(
  props: { params: Promise<{ discipline: string }> },
  parent: ResolvingMetadata,
): Promise<Metadata> {
  cacheLife("days");

  const params = await props.params;
  const discipline = await retrieveDisciplineByHandle(params.discipline);

  if (!discipline) {
    notFound();
  }

  const title = discipline.title ?? discipline.handle;
  const content = getConsumerDisciplineContent(discipline.handle);

  return resolvePageMetadata(
    {
      title,
      description:
        content?.metaDescription ??
        `Bekijk welke cursussen en NWD-niveaus (1 t/m 4) er zijn binnen de discipline ${title} van het Nationaal Watersportdiploma.`,
      path: `/diplomalijn/consument/disciplines/${discipline.handle}`,
    },
    parent,
  );
}

export default async function Page(props: {
  params: Promise<{
    discipline: string;
  }>;
}) {
  cacheLife("days");

  const params = await props.params;
  const [discipline, courses] = await Promise.all([
    retrieveDisciplineByHandle(params.discipline),
    listCourses(),
  ]);

  if (!discipline) {
    notFound();
  }

  const coursesForDiscipline = courses.filter(
    (c) => c.discipline.id === discipline.id,
  );
  const disciplineContent = getConsumerDisciplineContent(discipline.handle);

  return (
    <div className="w-full">
      <h1 className="text-lg sm:text-xl lg:text-2xl font-semibold text-slate-900">
        {discipline.title ?? discipline.handle}
      </h1>

      {disciplineContent ? (
        <section className="mt-4 space-y-6">
          <div>
            <h2 className="text-lg/6 font-semibold text-slate-900 mt-0 mb-2">
              {disciplineContent.overviewHeading}
            </h2>
            <p className="mt-0">{disciplineContent.overview}</p>
          </div>

          <div className="not-prose grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <h3 className="text-sm font-semibold text-slate-900">
                {disciplineContent.typicalVesselsLabel}
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                {disciplineContent.typicalVessels}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Voor wie?
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                {disciplineContent.audience}
              </p>
            </div>
          </div>
        </section>
      ) : (
        <p>
          Op deze pagina vind je een overzicht van de cursussen die onder de
          discipline <strong>{discipline.title}</strong> vallen.
        </p>
      )}

      <section className="mt-8">
        <h2 className="text-lg/6 font-semibold text-slate-900 mb-3">
          Cursussen binnen {discipline.title ?? discipline.handle}
        </h2>
        <p className="mt-0">
          Kies een cursus hieronder om de vereisten, modules en niveaus (NWD 1
          t/m 4) te bekijken.
        </p>
        <ul className="list-none pl-0">
          {coursesForDiscipline.map((course) => (
            <li key={course.id} className="pl-0">
              <Link
                href={`/diplomalijn/consument/disciplines/${params.discipline}/${course.handle}`}
                className="flex justify-between items-center"
              >
                <h3 className="text-lg/6 font-semibold my-0 text-slate-900">
                  {course.title}
                </h3>
                <ChevronRightIcon className="size-6 text-slate-900" />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {params.discipline === "jachtzeilen" && (
        <div className="mt-12 border-t border-slate-200">
          <h2 className="text-lg/6 font-semibold mb-4">
            Vaarwateren voor jachtzeilen
          </h2>
          <p className="mb-6">
            Op onderstaande kaart zie je de verschillende vaarwateren voor
            jachtzeilen. De Hollandse kuststrook en de grote Zeeuwse meren
            kunnen gebruikt worden voor twee verschillende diplomalijnen. Welke
            diplomalijn van toepassing is, hangt af van de grootte van de boot
            en het niveau van de opleiding. Je vaarschool kan je precies
            vertellen welke diplomalijn voor jouw situatie van toepassing is.
          </p>
          <Image
            src={
              (await import("../../_assets/vaarwateren-jachtzeilen.png"))
                .default
            }
            alt="Vaarwateren jachtzeilen"
            className="mb-8"
          />

          <h2 className="text-lg/6 font-semibold mb-4">
            Niveaus in het jachtzeilen
          </h2>
          <p className="mb-6">
            Ook in het jachtzeilen werken we met vier niveaus. Elk niveau bouwt
            voort op het vorige en geeft aan wat je als zeiler kunt en mag doen.
            De niveaus zijn gebaseerd op je vaardigheden, kennis en ervaring met
            verschillende weersomstandigheden.
          </p>
          <table>
            <thead>
              <tr>
                <th>Niveau</th>
                <th>Benaming</th>
                <th>Omschrijving</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>1</td>
                <td>Opstapper</td>
                <td>
                  Kan veilig meevaren op een zeiljacht en daarbij de bemanning
                  in manoeuvres assisteren.
                </td>
              </tr>
              <tr>
                <td>2</td>
                <td>Bemanningslid</td>
                <td>
                  Kan aan boord van een zeiljacht zelfstandig benodigde taken
                  uitvoeren onder verantwoordelijkheid van de schipper.
                </td>
              </tr>
              <tr>
                <td>3</td>
                <td>Dagschipper</td>
                <td>
                  Kan schipper zijn op een zeiljacht gedurende dagtochten met
                  een windkracht van maximaal 4 beaufort.
                </td>
              </tr>
              <tr>
                <td>4</td>
                <td>Schipper</td>
                <td>
                  Kan schipper zijn op een zeiljacht gedurende dag en nacht met
                  een windkracht van maximaal 5 beaufort.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <div className="not-prose mt-10 rounded-xl border border-slate-200 bg-slate-50 p-5">
        <h2 className="text-base font-semibold text-slate-900">
          Starten of vergelijken
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
          Benieuwd waar je deze discipline kunt volgen of twijfel je nog tussen
          verschillende boottypen?
        </p>
        <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium">
          <li>
            <Link
              href="/vaarlocaties"
              className="text-branding-dark hover:underline"
            >
              Vind een erkende NWD-vaarlocatie →
            </Link>
          </li>
          <li>
            <Link
              href="/help/artikel/welke-discipline-past-bij-jou"
              className="text-branding-dark hover:underline"
            >
              Vergelijk alle disciplines →
            </Link>
          </li>
          {disciplineContent?.showKidsGuideLink ? (
            <li>
              <Link
                href="/help/artikel/zeildiploma-voor-kinderen"
                className="text-branding-dark hover:underline"
              >
                Zeildiploma voor kinderen (6–14 jaar) →
              </Link>
            </li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}
