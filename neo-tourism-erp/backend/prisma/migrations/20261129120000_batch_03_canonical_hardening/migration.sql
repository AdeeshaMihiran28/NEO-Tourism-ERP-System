-- Recalculate every folder canonical from the preserved display number.
-- This closes the edge case where a non-null value created before the Batch 03
-- correction used an older normalization rule. Abort before updating on any
-- collision; never merge, delete or renumber a Booking.

DO $$
DECLARE
  collision TEXT;
BEGIN
  SELECT canonical INTO collision
  FROM (
    SELECT CASE
      WHEN btrim("folderNumber") ~ '[0-9]+$' THEN
        upper(regexp_replace(btrim("folderNumber"), '[0-9]+$', '')) ||
        COALESCE(NULLIF(ltrim(substring(btrim("folderNumber") from '([0-9]+)$'), '0'), ''), '0')
      ELSE upper(btrim("folderNumber"))
    END AS canonical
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
END;
