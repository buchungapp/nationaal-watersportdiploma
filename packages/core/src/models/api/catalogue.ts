import { sql } from "drizzle-orm";
import { useQuery } from "../../contexts/index.ts";

type Summary = { handle: string; title: string };
type Program = {
  id: string;
  course: Summary;
  discipline: Summary;
  degree: Summary & { rank: number };
  categories: (Summary & { type: Summary | null })[];
  isConsumer: boolean;
};

type Curriculum = {
  id: string;
  revision: string;
  startedAt: string;
  program: Program;
  gearTypes: Summary[];
  modules: {
    id: string;
    title: string;
    classification: "core" | "elective";
    competencies: {
      id: string;
      title: string;
      type: "knowledge" | "skill";
      requirement: string | null;
    }[];
  }[];
};

// All catalogue queries use the same publication boundary and aliases.
const published = sql`r.started_at <= statement_timestamp() and r.deleted_at is null
  and p.deleted_at is null and c.deleted_at is null and d.deleted_at is null and l.deleted_at is null`;
const catalogue = sql`curriculum r join program p on p.id=r.program_id
  join course c on c.id=p.course_id join discipline d on d.id=c.discipline_id
  join degree l on l.id=p.degree_id`;

// PostgreSQL trims spaces by default. Match String.trim() on certificates,
// including ECMAScript whitespace and line terminators.
const titleWhitespace =
  " \t\n\v\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";

function title(alias: string) {
  const name = sql.identifier(alias);
  return sql`coalesce(nullif(trim(both ${titleWhitespace} from ${name}.title),''),${name}.handle)`;
}

function summary(alias: string) {
  const name = sql.identifier(alias);
  return sql`jsonb_build_object('handle',${name}.handle,'title',${title(alias)})`;
}

// Consumer levels end at rank four on the NWD consumer course page.
const program = sql`jsonb_build_object(
  'id',p.id,'course',${summary("c")},'discipline',${summary("d")},
  'degree',${summary("l")} || jsonb_build_object('rank',l.rang),'isConsumer',l.rang<=4,
  'categories',coalesce((
    select jsonb_agg(${summary("a")} || jsonb_build_object('type',case when parent.id is not null then ${summary("parent")} end)
      order by parent.weight,parent.handle,a.weight,a.handle)
    from course_category ca join category a on a.id=ca.category_id
    left join category parent on parent.id=a.parent_category_id and parent.deleted_at is null
    where ca.course_id=c.id and ca.deleted_at is null and a.deleted_at is null
  ),'[]'))`;

export async function getCurriculum(id: string) {
  return (await listCurricula([id])).at(0);
}

export async function listCurricula(ids: readonly string[]) {
  // PostgreSQL UUID comparisons are case-insensitive.
  const orderedIds = [...new Set(ids.map((id) => id.toLowerCase()))];
  if (orderedIds.length === 0) return [];
  const result = await useQuery().execute<Curriculum>(sql`
    select r.id,r.revision,to_char(r.started_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "startedAt",
      ${program} as program,
      coalesce((select jsonb_agg(${summary("g")} order by g.handle)
        from curriculum_gear_link gl join gear_type g on g.id=gl.gear_type_id
        where gl.curriculum_id=r.id and gl.deleted_at is null and g.deleted_at is null),'[]') as "gearTypes",
      coalesce((select jsonb_agg(jsonb_build_object(
        'id',m.id,'title',${title("m")},
        'classification',case when skills.required is false then 'elective' else 'core' end,
        'competencies',coalesce(skills.items,'[]')) order by m.weight,m.handle)
        from curriculum_module cm join module m on m.id=cm.module_id
        cross join lateral (
          select bool_and(cc.is_required) as required,
            jsonb_agg(jsonb_build_object('id',cc.id,'type',k.type,'requirement',cc.requirement,
              'title',${title("k")}) order by k.weight,k.handle) as items
          from curriculum_competency cc join competency k on k.id=cc.competency_id
          where cc.curriculum_id=r.id and cc.module_id=m.id and cc.deleted_at is null and k.deleted_at is null
        ) skills
        where cm.curriculum_id=r.id and cm.deleted_at is null and m.deleted_at is null),'[]') as modules
    from ${catalogue} where ${published}
      and r.id in (${sql.join(
        orderedIds.map((id) => sql`${id}`),
        sql`, `,
      )})
  `);
  const byId = new Map(result.rows.map((row) => [row.id, row]));
  return orderedIds.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined ? [] : [row];
  });
}

// Resolve only the IDs in the authorized page. Group multiple competencies
// into one module and retain merge duplicates on their original diplomas.
export async function withModules<T extends { id: string }>(
  items: readonly T[],
) {
  if (!items.length) return [];
  const result = await useQuery().execute<{
    id: string;
    curriculumId: string;
    moduleIds: string[];
    valid: boolean;
  }>(sql`
    with page as (
      select cert.id, sc.id as enrolment, r.id as revision
      from ${catalogue}
      join student_curriculum sc on sc.curriculum_id = r.id
      join certificate cert on cert.student_curriculum_id = sc.id
      where ${published} and cert.id in (${sql.join(
        items.map((item) => sql`${item.id}`),
        sql`,`,
      )})
    ), awards as (
      select page.id as certificate_id, m.id, m.weight, m.handle,
        bool_and(
          done.student_curriculum_id = page.enrolment and cc.curriculum_id = page.revision
          and cm.curriculum_id is not null and cm.deleted_at is null and m.deleted_at is null
          and cc.deleted_at is null and k.deleted_at is null
        ) as valid
      from page
      -- Join by certificate alone so a mismatched enrolment fails validation.
      join student_completed_competency done on done.certificate_id = page.id
      join curriculum_competency cc on cc.id = done.curriculum_module_competency_id
      join competency k on k.id = cc.competency_id
      join module m on m.id = cc.module_id
      left join curriculum_module cm on cm.module_id = m.id and cm.curriculum_id = page.revision
      group by page.id, m.id
    )
    select page.id, page.revision as "curriculumId",
      coalesce(array_agg(awards.id order by awards.weight, awards.handle)
        filter (where awards.id is not null), '{}') as "moduleIds",
      coalesce(bool_and(awards.valid), true) as valid
    from page left join awards on awards.certificate_id = page.id
    group by page.id, page.revision
  `);
  const byId = new Map(result.rows.map((row) => [row.id, row]));
  return items.map((item) => {
    const refs = byId.get(item.id);
    if (!refs?.valid)
      throw new Error("Unresolvable certificate curriculum or module");
    return {
      ...item,
      curriculumId: refs.curriculumId,
      moduleIds: refs.moduleIds,
    };
  });
}

export async function listPrograms({
  course,
  limit,
  cursor,
}: {
  course?: string | undefined;
  limit: number;
  cursor?: { courseId: string; rank: number; id: string } | undefined;
}) {
  // The keyset uses only programme properties, so filtering before picking
  // a revision cannot change which revision wins for a programme.
  const result = await useQuery().execute<{
    courseId: string;
    item: Program & { curriculumId: string };
  }>(sql`
  select distinct on (c.id,l.rang,p.id) c.id as "courseId",
    ${program} || jsonb_build_object('curriculumId',r.id) as item
  from ${catalogue}
  where ${published}
    ${course === undefined ? sql.empty() : sql`and c.handle=${course}`}
    ${cursor === undefined ? sql.empty() : sql`and (c.id,l.rang,p.id)>(${cursor.courseId},${cursor.rank}::integer,${cursor.id})`}
  order by c.id,l.rang,p.id,r.started_at desc,r.id desc
  limit ${limit + 1}
 `);
  const rows = result.rows.slice(0, limit);
  const last = rows.at(-1);
  return {
    items: rows.map((row) => row.item),
    nextAfter:
      result.rows.length > limit && last
        ? {
            courseId: last.courseId,
            rank: last.item.degree.rank,
            id: last.item.id,
          }
        : null,
  };
}
