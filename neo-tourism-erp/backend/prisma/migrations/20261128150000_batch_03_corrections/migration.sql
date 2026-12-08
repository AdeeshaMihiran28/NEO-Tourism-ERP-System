-- Batch 03 corrective migration. This migration is deliberately non-destructive:
-- it aborts before changing folder data if canonical collisions or multiple
-- active schemes exist. Historical display values are preserved.

ALTER TYPE "AdminPcReplyStatus" ADD VALUE IF NOT EXISTS 'IN_REVIEW';

DO $$
DECLARE
  collision TEXT;
BEGIN
  SELECT canonical INTO collision
  FROM (
    SELECT COALESCE(
      "folderNumberCanonical",
      CASE
        WHEN btrim("folderNumber") ~ '[0-9]+$' THEN
          upper(regexp_replace(btrim("folderNumber"), '[0-9]+$', '')) ||
          COALESCE(NULLIF(ltrim(substring(btrim("folderNumber") from '([0-9]+)$'), '0'), ''), '0')
        ELSE upper(btrim("folderNumber"))
      END
    ) AS canonical
    FROM "Booking"
  ) candidates
  GROUP BY canonical
  HAVING count(*) > 1
  LIMIT 1;

  IF collision IS NOT NULL THEN
    RAISE EXCEPTION 'Folder canonical collision detected for %. Resolve the historical records before applying this migration.', collision;
  END IF;
END $$;

UPDATE "Booking"
SET "folderNumberCanonical" = CASE
  WHEN btrim("folderNumber") ~ '[0-9]+$' THEN
    upper(regexp_replace(btrim("folderNumber"), '[0-9]+$', '')) ||
    COALESCE(NULLIF(ltrim(substring(btrim("folderNumber") from '([0-9]+)$'), '0'), ''), '0')
  ELSE upper(btrim("folderNumber"))
END
WHERE "folderNumberCanonical" IS NULL;

ALTER TABLE "Booking" ALTER COLUMN "folderNumberCanonical" SET NOT NULL;

DO $$
BEGIN
  IF (SELECT count(*) FROM "FolderNumberScheme" WHERE "isActive" = true) > 1 THEN
    RAISE EXCEPTION 'Multiple active folder number schemes exist. Select one active scheme before applying this migration.';
  END IF;
END $$;

CREATE UNIQUE INDEX "FolderNumberScheme_single_active_key"
  ON "FolderNumberScheme" ("isActive")
  WHERE "isActive" = true;

INSERT INTO "Permission" ("id", "code", "description", "createdAt")
VALUES
  (gen_random_uuid(), 'booking.checklist.configure', 'Configure booking checklist applicability', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" role
CROSS JOIN "Permission" permission
WHERE role."name" IN ('SUPER_ADMIN', 'MANAGER')
  AND permission."code" = 'booking.checklist.configure'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
