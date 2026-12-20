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
-- Curriculum.list can still offer linked competencies during issuance
-- even when an underlying row was soft-deleted. Flag these links before
-- they can produce an award that the catalogue cannot resolve.
select cm.curriculum_id, cm.module_id
from curriculum_module cm
join curriculum r on r.id = cm.curriculum_id
join program p on p.id = r.program_id and p.deleted_at is null
join course c on c.id = p.course_id and c.deleted_at is null
join discipline d on d.id = c.discipline_id and d.deleted_at is null
join degree l on l.id = p.degree_id and l.deleted_at is null
join module m on m.id = cm.module_id
left join curriculum_competency cc on cc.curriculum_id = r.id and cc.module_id = m.id
left join competency k on k.id = cc.competency_id
where r.started_at is not null and r.deleted_at is null
  and (cc.id is not null or (cm.deleted_at is null and m.deleted_at is null))
group by cm.curriculum_id, cm.module_id
having count(k.id) = 0 or count(distinct cc.is_required) > 1
  or bool_or(cm.deleted_at is not null or m.deleted_at is not null
    or cc.deleted_at is not null or k.deleted_at is not null);

-- Manual issuance selects the latest start, including possible ties.
-- Check deleted revisions and ancestors when a school can still select
-- the discipline, an allowed gear type and at least one competency.
select r.id as curriculum_id, r.program_id
from curriculum r
join program p on p.id = r.program_id
join course c on c.id = p.course_id
join discipline d on d.id = c.discipline_id
join degree l on l.id = p.degree_id
where r.started_at is not null
  and (r.deleted_at is not null or p.deleted_at is not null or c.deleted_at is not null
    or d.deleted_at is not null or l.deleted_at is not null)
  and exists (
    select 1 from location_resource_link offered
    join location_resource_link gear on gear.location_id = offered.location_id
    join curriculum_gear_link gl on gl.gear_type_id = gear.gear_type_id
    where offered.discipline_id = d.id and gl.curriculum_id = r.id
      and offered.deleted_at is null and gear.deleted_at is null and gl.deleted_at is null
  )
  and exists (
    select 1 from curriculum_module cm
    join curriculum_competency cc on cc.curriculum_id = cm.curriculum_id and cc.module_id = cm.module_id
    where cm.curriculum_id = r.id
  )
  and not exists (
    select 1 from curriculum newer
    where newer.program_id = r.program_id
      and newer.started_at > r.started_at
      and newer.started_at <= statement_timestamp()
  );

-- Cohort issuance uses the allocated revision directly, even after a
-- replacement starts. Check live student allocations without a diploma.
select distinct r.id as curriculum_id, r.program_id
from cohort_allocation a
join cohort h on h.id = a.cohort_id and h.deleted_at is null
join actor u on u.id = a.actor_id and u.type = 'student'
join student_curriculum sc on sc.id = a.student_curriculum_id
join curriculum r on r.id = sc.curriculum_id
join program p on p.id = r.program_id
join course c on c.id = p.course_id
join discipline d on d.id = c.discipline_id
join degree l on l.id = p.degree_id
where a.deleted_at is null
  and not exists (
    select 1 from certificate cert
    where cert.cohort_allocation_id = a.id and cert.deleted_at is null
  )
  and (r.started_at is null or r.started_at > statement_timestamp() or r.deleted_at is not null
    or p.deleted_at is not null or c.deleted_at is not null or d.deleted_at is not null or l.deleted_at is not null);

commit;
