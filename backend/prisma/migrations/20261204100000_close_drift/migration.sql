-- Closes the drift the old migration history left between the live database and schema.prisma (read from the
-- start-up's drift SQL, 4 Dec 2026). Principle: **no delete behaviour changes in production.** Where the live database
-- and the schema disagreed on a rule, the live rule is kept and schema.prisma now says it; this migration brings a
-- database built from the baseline (tests, new installations) to the same rules. Every statement is safe on both:
-- on the live database the foreign keys are re-created with the rules they already have, and renames / indexes use
-- IF EXISTS / IF NOT EXISTS.

-- One transaction: if any statement fails, Postgres undoes them all, so no foreign key is ever left dropped and the
-- start-up stops with the previous release still serving. No statement reads or changes a row.
BEGIN;

-- Foreign keys: the live rules (deleting an association removes its provisions, API keys, menu settings and WhatsApp
-- log; audit rows, ticket logs and tickets keep their user / unit; expense provisions keep their links to the journal
-- entries and expense that settled them).

ALTER TABLE "audit_logs" DROP CONSTRAINT IF EXISTS "audit_logs_association_id_fkey";
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_association_id_fkey" FOREIGN KEY ("association_id") REFERENCES "associations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "audit_logs" DROP CONSTRAINT IF EXISTS "audit_logs_performed_by_fkey";
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_performed_by_fkey" FOREIGN KEY ("performed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "election_candidates" DROP CONSTRAINT IF EXISTS "election_candidates_unit_id_fkey";
ALTER TABLE "election_candidates" ADD CONSTRAINT "election_candidates_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "expense_provisions" DROP CONSTRAINT IF EXISTS "expense_provisions_association_id_fkey";
ALTER TABLE "expense_provisions" ADD CONSTRAINT "expense_provisions_association_id_fkey" FOREIGN KEY ("association_id") REFERENCES "associations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "expense_provisions" DROP CONSTRAINT IF EXISTS "expense_provisions_recurring_expense_id_fkey";
ALTER TABLE "expense_provisions" ADD CONSTRAINT "expense_provisions_recurring_expense_id_fkey" FOREIGN KEY ("recurring_expense_id") REFERENCES "recurring_expenses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "expense_provisions" DROP CONSTRAINT IF EXISTS "expense_provisions_provisioning_journal_entry_id_fkey";
ALTER TABLE "expense_provisions" ADD CONSTRAINT "expense_provisions_provisioning_journal_entry_id_fkey" FOREIGN KEY ("provisioning_journal_entry_id") REFERENCES "journal_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "expense_provisions" DROP CONSTRAINT IF EXISTS "expense_provisions_settled_expense_id_fkey";
ALTER TABLE "expense_provisions" ADD CONSTRAINT "expense_provisions_settled_expense_id_fkey" FOREIGN KEY ("settled_expense_id") REFERENCES "expenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "expense_provisions" DROP CONSTRAINT IF EXISTS "expense_provisions_settlement_journal_entry_id_fkey";
ALTER TABLE "expense_provisions" ADD CONSTRAINT "expense_provisions_settlement_journal_entry_id_fkey" FOREIGN KEY ("settlement_journal_entry_id") REFERENCES "journal_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "financial_year_closes" DROP CONSTRAINT IF EXISTS "financial_year_closes_association_id_fkey";
ALTER TABLE "financial_year_closes" ADD CONSTRAINT "financial_year_closes_association_id_fkey" FOREIGN KEY ("association_id") REFERENCES "associations"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "financial_year_closes" DROP CONSTRAINT IF EXISTS "financial_year_closes_closed_by_id_fkey";
ALTER TABLE "financial_year_closes" ADD CONSTRAINT "financial_year_closes_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE "financial_year_closes" DROP CONSTRAINT IF EXISTS "financial_year_closes_reopened_by_id_fkey";
ALTER TABLE "financial_year_closes" ADD CONSTRAINT "financial_year_closes_reopened_by_id_fkey" FOREIGN KEY ("reopened_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE "integration_api_keys" DROP CONSTRAINT IF EXISTS "integration_api_keys_association_id_fkey";
ALTER TABLE "integration_api_keys" ADD CONSTRAINT "integration_api_keys_association_id_fkey" FOREIGN KEY ("association_id") REFERENCES "associations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "maintenance_tickets" DROP CONSTRAINT IF EXISTS "maintenance_tickets_unit_id_fkey";
ALTER TABLE "maintenance_tickets" ADD CONSTRAINT "maintenance_tickets_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "menu_group_config" DROP CONSTRAINT IF EXISTS "menu_group_config_association_id_fkey";
ALTER TABLE "menu_group_config" ADD CONSTRAINT "menu_group_config_association_id_fkey" FOREIGN KEY ("association_id") REFERENCES "associations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ticket_status_logs" DROP CONSTRAINT IF EXISTS "ticket_status_logs_changed_by_fkey";
ALTER TABLE "ticket_status_logs" ADD CONSTRAINT "ticket_status_logs_changed_by_fkey" FOREIGN KEY ("changed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "whatsapp_messages" DROP CONSTRAINT IF EXISTS "whatsapp_messages_association_id_fkey";
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_association_id_fkey" FOREIGN KEY ("association_id") REFERENCES "associations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Defaults the live database has.
ALTER TABLE "payment_claims" ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "bill_penalties" ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "whatsapp_messages" ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "committee_members" ALTER COLUMN "appointed_on" SET DEFAULT CURRENT_DATE;
ALTER TABLE "membership_nominees" ALTER COLUMN "recorded_on" SET DEFAULT CURRENT_DATE;

-- The index the live database has on meetings by committee.
CREATE INDEX IF NOT EXISTS "meetings_committee_id_idx" ON "meetings"("committee_id");

-- Index names: the live database's older names become Prisma's (no change in what they do).
ALTER INDEX IF EXISTS "bill_penalties_charged_idx" RENAME TO "bill_penalties_association_id_charged_on_idx";
ALTER INDEX IF EXISTS "expense_provisions_recurring_expense_id_period_year_period_mo" RENAME TO "expense_provisions_recurring_expense_id_period_year_period__key";
ALTER INDEX IF EXISTS "payment_claims_assoc_status_idx" RENAME TO "payment_claims_association_id_status_idx";
ALTER INDEX IF EXISTS "whatsapp_messages_assoc_created_idx" RENAME TO "whatsapp_messages_association_id_created_at_idx";
ALTER INDEX IF EXISTS "whatsapp_messages_reference_idx" RENAME TO "whatsapp_messages_reference_type_reference_id_idx";

-- WhatsApp message ids: the live index is unique only where the id is set; a plain unique index does the same (NULLs
-- never clash) and is what schema.prisma's @unique means.
DROP INDEX IF EXISTS "whatsapp_messages_wa_message_id_key";
CREATE UNIQUE INDEX "whatsapp_messages_wa_message_id_key" ON "whatsapp_messages"("wa_message_id");

COMMIT;
