-- Roles per association and the roles each person holds (Integrata Standard 2.6, as VendorGate).
-- Built-in roles are created by the application on first use from the association's Web Menu by Role settings
-- (services/roles.service.ts ensureRoles), so nobody's access changes.
CREATE TABLE "roles" (
    "id"             UUID           NOT NULL DEFAULT gen_random_uuid(),
    "association_id" UUID           NOT NULL,
    "key"            VARCHAR(40)    NOT NULL,
    "name"           VARCHAR(80)    NOT NULL,
    "description"    VARCHAR(300),
    "permissions"    VARCHAR(60)[]  NOT NULL,
    "approvals"      VARCHAR(40)[]  NOT NULL DEFAULT ARRAY[]::VARCHAR(40)[],
    "built_in"       BOOLEAN        NOT NULL DEFAULT false,
    "created_at"     TIMESTAMPTZ    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"     TIMESTAMPTZ    NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "roles_association_id_key_key" ON "roles"("association_id", "key");
ALTER TABLE "roles" ADD CONSTRAINT "roles_association_id_fkey" FOREIGN KEY ("association_id") REFERENCES "associations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "user_roles" (
    "user_id"    UUID        NOT NULL,
    "role_id"    UUID        NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("user_id", "role_id")
);
CREATE INDEX "user_roles_role_id_idx" ON "user_roles"("role_id");
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
