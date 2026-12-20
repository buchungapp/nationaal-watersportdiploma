-- The certificate page checks all completion rows, including merge duplicates.
CREATE INDEX "student_completed_competency_idx_certificate" ON "student_completed_competency" USING btree ("certificate_id");
