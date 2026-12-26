import { schema as s } from "@nawadi/db";
import { and, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { useQuery } from "../../contexts/index.ts";
import {
  generateCertificateID,
  singleOrArray,
  successfulCreateResponse,
  uuidSchema,
  withZod,
  wrapCommand,
} from "../../utils/index.ts";
import { insertSchema } from "./certificate.schema.ts";

export const startCertificate = wrapCommand(
  "student.certificate.start",
  withZod(
    insertSchema.pick({
      studentCurriculumId: true,
      locationId: true,
    }),
    successfulCreateResponse.extend({
      handle: z.string(),
    }),
    async (input) => {
      const query = useQuery();

      const [insert] = await query
        .insert(s.certificate)
        .values({
          handle: generateCertificateID(),
          studentCurriculumId: input.studentCurriculumId,
          locationId: input.locationId,
        })
        .returning({ id: s.certificate.id, handle: s.certificate.handle });

      if (!insert) {
        throw new Error("Failed to start certificate");
      }

      return insert;
    },
  ),
);

export const completeCompetency = wrapCommand(
  "student.certificate.completeCompetency",
  withZod(
    z.object({
      studentCurriculumId: uuidSchema,
      competencyId: singleOrArray(uuidSchema),
      certificateId: uuidSchema,
    }),
    z.void(),
    async (input) => {
      const query = useQuery();

      const certificate = await query
        .select({ id: s.certificate.id })
        .from(s.certificate)
        .where(
          and(
            eq(s.certificate.id, input.certificateId),
            eq(s.certificate.studentCurriculumId, input.studentCurriculumId),
            isNull(s.certificate.deletedAt),
            isNull(s.certificate.issuedAt),
          ),
        );

      if (certificate.length < 1) {
        throw new Error("No (mutable) certificate found");
      }

      const competencies = Array.from(
        new Set(
          Array.isArray(input.competencyId)
            ? input.competencyId
            : [input.competencyId],
        ),
      );

      // The form may predate a catalogue edit or a withdrawal. Check the
      // submitted revision and its links here, including when issuing a replacement.
      // A newer revision does not invalidate an older published one.
      const validCompetencies = await query
        .select({ competencyId: s.curriculumCompetency.id })
        .from(s.curriculumCompetency)
        .innerJoin(
          s.studentCurriculum,
          eq(
            s.curriculumCompetency.curriculumId,
            s.studentCurriculum.curriculumId,
          ),
        )
        .innerJoin(
          s.curriculum,
          eq(s.curriculum.id, s.studentCurriculum.curriculumId),
        )
        .innerJoin(s.program, eq(s.program.id, s.curriculum.programId))
        .innerJoin(s.course, eq(s.course.id, s.program.courseId))
        .innerJoin(s.discipline, eq(s.discipline.id, s.course.disciplineId))
        .innerJoin(s.degree, eq(s.degree.id, s.program.degreeId))
        .innerJoin(
          s.curriculumModule,
          and(
            eq(s.curriculumModule.curriculumId, s.curriculum.id),
            eq(s.curriculumModule.moduleId, s.curriculumCompetency.moduleId),
          ),
        )
        .innerJoin(s.module, eq(s.module.id, s.curriculumModule.moduleId))
        .innerJoin(
          s.competency,
          eq(s.competency.id, s.curriculumCompetency.competencyId),
        )
        .where(
          and(
            eq(s.studentCurriculum.id, input.studentCurriculumId),
            inArray(s.curriculumCompetency.id, competencies),
            lte(s.curriculum.startedAt, sql`statement_timestamp()`),
            isNull(s.curriculum.deletedAt),
            isNull(s.program.deletedAt),
            isNull(s.course.deletedAt),
            isNull(s.discipline.deletedAt),
            isNull(s.degree.deletedAt),
            isNull(s.curriculumModule.deletedAt),
            isNull(s.module.deletedAt),
            isNull(s.curriculumCompetency.deletedAt),
            isNull(s.competency.deletedAt),
          ),
        );

      const validCompetencyIds = validCompetencies.map((c) => c.competencyId);

      // Check if all provided competencies are valid
      const invalidCompetencies = competencies.filter(
        (id) => !validCompetencyIds.includes(id),
      );

      if (invalidCompetencies.length > 0) {
        throw new Error(
          "One or more competencies are unavailable in the student's published curriculum",
        );
      }

      const existingCompletedCompetencies = await query
        .select({
          competencyId: s.studentCompletedCompetency.competencyId,
        })
        .from(s.studentCompletedCompetency)
        .where(
          and(
            eq(
              s.studentCompletedCompetency.studentCurriculumId,
              input.studentCurriculumId,
            ),
            inArray(s.studentCompletedCompetency.competencyId, competencies),
            eq(s.studentCompletedCompetency.isMergeConflictDuplicate, false),
            isNull(s.studentCompletedCompetency.deletedAt),
          ),
        );

      if (existingCompletedCompetencies.length > 0) {
        throw new Error(
          `Competencies [${existingCompletedCompetencies.map((competency) => competency.competencyId).join(", ")}] already completed for this student curriculum`,
        );
      }

      await query.insert(s.studentCompletedCompetency).values(
        competencies.map((competencyId) => ({
          studentCurriculumId: input.studentCurriculumId,
          competencyId,
          certificateId: input.certificateId,
          isMergeConflictDuplicate: false,
        })),
      );

      return;
    },
  ),
);

export const completeCertificate = wrapCommand(
  "student.certificate.complete",
  withZod(
    insertSchema
      .pick({
        visibleFrom: true,
      })
      .extend({
        certificateId: uuidSchema,
      }),
    z.void(),
    async (input) => {
      const query = useQuery();

      const [res] = await query
        .update(s.certificate)
        .set({
          issuedAt: new Date().toISOString(),
          visibleFrom: input.visibleFrom,
        })
        .where(eq(s.certificate.id, input.certificateId))
        .returning({ id: s.certificate.id });

      if (!res) {
        throw new Error("Failed to complete certificate");
      }

      return;
    },
  ),
);
