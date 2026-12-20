-- Read-only preflight for public API section 15. Resolve any rows before release.
-- Run standalone. Fail if a row policy would hide data from any check.
begin transaction isolation level repeatable read read only;
set local row_security = off;

-- Report only catalogue and certificate IDs. Include future visibility so a
-- scheduled diploma cannot introduce a broken reference after rollout.
select distinct cert.id as certificate_id, r.id as curriculum_id
from certificate cert
join student_curriculum sc on sc.id = cert.student_curriculum_id
join curriculum r on r.id = sc.curriculum_id
join program p on p.id = r.program_id
join course c on c.id = p.course_id
join discipline d on d.id = c.discipline_id
join degree l on l.id = p.degree_id
left join student_completed_competency done on done.certificate_id = cert.id
left join curriculum_competency cc on cc.id = done.curriculum_module_competency_id
left join competency k on k.id = cc.competency_id
left join curriculum_module cm on cm.curriculum_id = r.id and cm.module_id = cc.module_id
left join module m on m.id = cm.module_id
where cert.issued_at is not null and cert.deleted_at is null and (
  r.started_at is null or r.started_at > statement_timestamp() or r.deleted_at is not null
  or p.deleted_at is not null or c.deleted_at is not null or d.deleted_at is not null or l.deleted_at is not null
  or (done.certificate_id is not null and (
    done.student_curriculum_id <> sc.id or m.id is null or cc.curriculum_id <> r.id
    or cc.deleted_at is not null or k.deleted_at is not null or cm.deleted_at is not null or m.deleted_at is not null
  ))
);

-- Check published and scheduled revisions for empty modules and mixed
-- flags. Scheduled revisions become visible without another release.
select cm.curriculum_id, cm.module_id
from curriculum_module cm
join curriculum r on r.id = cm.curriculum_id
join program p on p.id = r.program_id and p.deleted_at is null
join course c on c.id = p.course_id and c.deleted_at is null
join discipline d on d.id = c.discipline_id and d.deleted_at is null
join degree l on l.id = p.degree_id and l.deleted_at is null
join module m on m.id = cm.module_id
left join curriculum_competency cc on cc.curriculum_id = r.id and cc.module_id = m.id and cc.deleted_at is null
left join competency k on k.id = cc.competency_id and k.deleted_at is null
where r.started_at is not null and r.deleted_at is null
  and cm.deleted_at is null and m.deleted_at is null
group by cm.curriculum_id, cm.module_id
having count(k.id) = 0 or count(distinct cc.is_required) filter (where k.id is not null) > 1;

-- Only flag stale links on revisions still reachable for issuance.
-- Existing awards on historical revisions are checked by the first query.
with candidates as (
  -- A school needs the discipline, matching gear and selectable competencies.
  -- Consider ties for latest start and revisions scheduled to take over.
  select r.id as curriculum_id, 'manual' as source
  from curriculum r
  join program p on p.id = r.program_id
  join course c on c.id = p.course_id
  where r.started_at is not null
    and exists (
      select 1 from location_resource_link offered
      join location_resource_link gear on gear.location_id = offered.location_id
      join curriculum_gear_link gl on gl.gear_type_id = gear.gear_type_id
      where offered.discipline_id = c.discipline_id and gl.curriculum_id = r.id
        and offered.deleted_at is null and gear.deleted_at is null and gl.deleted_at is null
    )
    and not exists (
      select 1 from curriculum newer
      where newer.program_id = r.program_id
        and newer.started_at > r.started_at
        and newer.started_at <= statement_timestamp()
    )
  union
  -- A cohort keeps its assigned revision even after a replacement starts.
  select sc.curriculum_id, 'cohort' as source
  from cohort_allocation a
  join cohort h on h.id = a.cohort_id and h.deleted_at is null
  join actor u on u.id = a.actor_id and u.type = 'student'
  join student_curriculum sc on sc.id = a.student_curriculum_id and sc.deleted_at is null
  where a.deleted_at is null
    and not exists (
      select 1 from certificate cert
      where cert.cohort_allocation_id = a.id and cert.deleted_at is null
    )
)
select distinct x.source, r.id as curriculum_id, p.id as program_id, links.module_id
from candidates x
join curriculum r on r.id = x.curriculum_id
join program p on p.id = r.program_id
join course c on c.id = p.course_id
join discipline d on d.id = c.discipline_id
join degree l on l.id = p.degree_id
left join (
  select cm.curriculum_id, cm.module_id,
    cm.deleted_at is not null or m.deleted_at is not null
    or cc.deleted_at is not null or k.deleted_at is not null as stale
  from curriculum_module cm
  join module m on m.id = cm.module_id
  join curriculum_competency cc on cc.curriculum_id = cm.curriculum_id and cc.module_id = cm.module_id
  join competency k on k.id = cc.competency_id
) links on links.curriculum_id = r.id
where (x.source = 'cohort' or links.module_id is not null)
  and (r.deleted_at is not null or p.deleted_at is not null or c.deleted_at is not null
    or d.deleted_at is not null or l.deleted_at is not null or links.stale
    or (x.source = 'cohort' and (r.started_at is null or r.started_at > statement_timestamp())));

commit;
