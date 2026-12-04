-- Switching over to Integrata Ledger (schema.prisma: LedgerLink sync columns, LedgerOutbox), and the trigger that
-- queues every change to a connected association's journal. Nothing changes for associations that are not connected.

-- AlterTable
ALTER TABLE "ledger_links" ADD COLUMN     "masters_due" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sync_error" TEXT,
ADD COLUMN     "synced_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "ledger_outbox" (
    "id" BIGSERIAL NOT NULL,
    "association_id" UUID NOT NULL,
    "journal_entry_id" UUID NOT NULL,
    "queued_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,

    CONSTRAINT "ledger_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ledger_outbox_journal_entry_id_key" ON "ledger_outbox"("journal_entry_id");

-- CreateIndex
CREATE INDEX "ledger_outbox_association_id_queued_at_idx" ON "ledger_outbox"("association_id", "queued_at");

-- Hand-written: every insert, change or delete of a connected association's journal entry or its lines queues the
-- entry. A line whose entry is being deleted is skipped: the entry's own delete has queued it.
CREATE FUNCTION ledger_outbox_enqueue() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry UUID;
  assoc UUID;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN
    IF TG_OP = 'DELETE' THEN entry := OLD.id; assoc := OLD.association_id;
    ELSE entry := NEW.id; assoc := NEW.association_id; END IF;
  ELSE
    IF TG_OP = 'DELETE' THEN entry := OLD.journal_entry_id; ELSE entry := NEW.journal_entry_id; END IF;
    SELECT association_id INTO assoc FROM journal_entries WHERE id = entry;
    IF assoc IS NULL THEN RETURN NULL; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM ledger_links WHERE association_id = assoc AND status = 'CONNECTED') THEN
    INSERT INTO ledger_outbox (association_id, journal_entry_id) VALUES (assoc, entry)
    ON CONFLICT (journal_entry_id) DO UPDATE SET version = ledger_outbox.version + 1, queued_at = now(), tries = 0, last_error = NULL;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER journal_entries_ledger_outbox AFTER INSERT OR UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_outbox_enqueue();
CREATE TRIGGER journal_lines_ledger_outbox AFTER INSERT OR UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION ledger_outbox_enqueue();
