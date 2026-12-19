ALTER TYPE "public"."person_merge_audit_source" ADD VALUE 'script';
ALTER TABLE "person_merge_audit" ALTER COLUMN "performed_by_person_id" DROP NOT NULL;
ALTER TABLE "person_merge_audit" ALTER COLUMN "location_id" DROP NOT NULL;
ALTER TABLE "person_merge_audit" ADD CONSTRAINT "person_merge_audit_performer_location_required_check" CHECK ("person_merge_audit"."source"::text = 'script' OR ("person_merge_audit"."performed_by_person_id" IS NOT NULL AND "person_merge_audit"."location_id" IS NOT NULL));