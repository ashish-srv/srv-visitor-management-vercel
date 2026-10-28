-- Upgrade existing reception databases; preserves existing people and visit history.
BEGIN;
ALTER TABLE people ADD COLUMN IF NOT EXISTS designation text NOT NULL DEFAULT '';
ALTER TABLE people ADD COLUMN IF NOT EXISTS photo_url text NOT NULL DEFAULT '';
COMMIT;
