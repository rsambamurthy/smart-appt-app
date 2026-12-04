-- The association's books in Integrata Ledger (schema.prisma: LedgerLink). A new table only; nothing else changes.

-- CreateTable
CREATE TABLE "ledger_links" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "association_id" UUID NOT NULL,
    "ledger_url" VARCHAR(255) NOT NULL,
    "company_id" UUID NOT NULL,
    "posting_key" TEXT NOT NULL,
    "migration_key" TEXT NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PREPARED',
    "migration" JSONB,
    "migrated_at" TIMESTAMPTZ,
    "comparison" JSONB,
    "compared_at" TIMESTAMPTZ,
    "connected_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "ledger_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ledger_links_association_id_key" ON "ledger_links"("association_id");

-- AddForeignKey
ALTER TABLE "ledger_links" ADD CONSTRAINT "ledger_links_association_id_fkey" FOREIGN KEY ("association_id") REFERENCES "associations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
