import "server-only";
import {
  getIsActiveInstructor,
  listCurriculaByProgram,
  listProgramsForCourse,
} from "~/lib/nwd";

/** The requirement texts of a course, by the id of the curriculum's competency. */
export type CourseRequirements = Record<string, string>;

/**
 * The requirement texts in the current curricula of a course, or `null` for
 * anyone but an active instructor.
 */
export async function getCourseRequirements(
  courseId: string,
): Promise<CourseRequirements | null> {
  if (!(await getIsActiveInstructor())) return null;

  const programs = await listProgramsForCourse(courseId);
  const curricula = await Promise.all(
    programs.map((program) => listCurriculaByProgram(program.id)),
  );

  return Object.fromEntries(
    curricula
      .flat()
      .flatMap((curriculum) => curriculum.modules)
      .flatMap((module) => module.competencies)
      .flatMap(({ id, requirement }) =>
        requirement ? [[id, requirement]] : [],
      ),
  );
}
