-- AI mock exams keep their own provenance instead of being folded into generic
-- Quiz Center attempts. The unified assessment view and GradePilot sync both
-- use this source, while existing rows are unchanged.
begin;

alter table grade_assessments drop constraint if exists grade_assessments_source_check;
alter table grade_assessments
  add constraint grade_assessments_source_check
  check (source in ('manual','assignment','grade','quiz_center','mock_exam'));

commit;
