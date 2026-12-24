import type { Metadata, ResolvingMetadata } from "next";
import { notFound } from "next/navigation";
import {
  listCourses,
  retrieveCourseByHandle,
  retrieveDisciplineByHandle,
} from "~/lib/nwd";
import { resolvePageMetadata } from "~/lib/page-metadata";
import { EigenvaardigheidCourseDetail } from "../../../_components/eigenvaardigheid-course-detail";
import {
  JACHTZEILEN_EV_BASE,
  JACHTZEILEN_EV_HANDLE,
} from "../../../_data/jachtzeilen-ev";

export async function generateStaticParams() {
  const courses = await listCourses("instructeur");

  return courses
    .filter((course) => course.discipline.handle === JACHTZEILEN_EV_HANDLE)
    .map((course) => ({ course: course.handle }));
}

export const generateMetadata = async (
  props: { params: Promise<{ course: string }> },
  parent: ResolvingMetadata,
): Promise<Metadata> => {
  const { course: courseHandle } = await props.params;
  const course = await retrieveCourseByHandle(courseHandle);
  if (!course) return {};

  const title = course.title ?? courseHandle;

  return resolvePageMetadata(
    {
      title: `Eigenvaardigheid ${title}`,
      description: `De eigenvaardigheid voor instructeurs in ${title}: NWD-A en NWD-B toon je aan met een examen, NWD-C in een afrondingsweekend.`,
      path: `${JACHTZEILEN_EV_BASE}/${courseHandle}`,
    },
    parent,
  );
};

export default async function Page(props: {
  params: Promise<{ course: string }>;
}) {
  const { course: courseHandle } = await props.params;

  const [discipline, course] = await Promise.all([
    retrieveDisciplineByHandle(JACHTZEILEN_EV_HANDLE),
    retrieveCourseByHandle(courseHandle),
  ]);

  if (!discipline || !course) {
    notFound();
  }

  if (course.discipline.id !== discipline.id) {
    notFound();
  }

  if (!course.handle.endsWith("-instructeurs")) {
    notFound();
  }

  const disciplineTitle = discipline.title ?? "Jachtzeilen";
  const courseTitle = course.title ?? courseHandle;

  return (
    <EigenvaardigheidCourseDetail
      course={course}
      disciplineId={discipline.id}
      disciplineTitle={disciplineTitle}
      heading={`Eigenvaardigheid ${courseTitle}`}
      breadcrumbs={[
        {
          label: "Eigenvaardigheid",
          href: "/diplomalijn/instructeur/eigenvaardigheid",
        },
        {
          label: disciplineTitle,
          href: JACHTZEILEN_EV_BASE,
        },
        {
          label: courseTitle,
          href: `${JACHTZEILEN_EV_BASE}/${courseHandle}`,
        },
      ]}
    />
  );
}
