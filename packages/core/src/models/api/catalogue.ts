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
    from ${catalogue} where ${published} and r.id=${id}
  `);
  return result.rows.at(0);
}
