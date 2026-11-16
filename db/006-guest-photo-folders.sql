-- Optional manual migration if the application role cannot alter the schema.
BEGIN;
SELECT pg_advisory_xact_lock(762918453);
ALTER TABLE visitor_uploads ADD COLUMN IF NOT EXISTS filing_pending boolean NOT NULL DEFAULT false;
ALTER TABLE visitor_uploads ADD COLUMN IF NOT EXISTS filing_retry_after timestamptz;

CREATE TABLE IF NOT EXISTS guest_photo_folders (
  parent_id text NOT NULL,
  name text NOT NULL,
  drive_id text NOT NULL,
  ready boolean NOT NULL DEFAULT false,
  PRIMARY KEY (parent_id, name)
);

CREATE INDEX IF NOT EXISTS visitor_uploads_filing_idx
  ON visitor_uploads (created_at) WHERE filing_pending AND visit_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS app_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
INSERT INTO app_migrations (version) VALUES ('006-guest-photo-folders') ON CONFLICT DO NOTHING;
COMMIT;
