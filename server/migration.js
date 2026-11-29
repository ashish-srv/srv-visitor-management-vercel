import {visitFlowSql} from './visit-flow-schema.js';
// Kept in sync with db/005-visitor-operations.sql. No visitor history is deleted.
export const upgradeSql = `
ALTER TABLE people ADD COLUMN IF NOT EXISTS offices text[] NOT NULL DEFAULT '{}';
ALTER TABLE visits ADD COLUMN IF NOT EXISTS office_location text NOT NULL DEFAULT '';
ALTER TABLE visits ADD COLUMN IF NOT EXISTS company text NOT NULL DEFAULT '';
ALTER TABLE visits ADD COLUMN IF NOT EXISTS designation text NOT NULL DEFAULT '';
ALTER TABLE visits ADD COLUMN IF NOT EXISTS registration_type text NOT NULL DEFAULT 'individual';
ALTER TABLE visits ADD COLUMN IF NOT EXISTS group_size integer NOT NULL DEFAULT 1;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'unverified';
ALTER TABLE visits ADD COLUMN IF NOT EXISTS phone_verified_at timestamptz;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS privacy_consent boolean NOT NULL DEFAULT false;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS registered_by text NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS visit_members (
 id uuid PRIMARY KEY, visit_id uuid NOT NULL REFERENCES visits(id), name text NOT NULL,
 is_lead boolean NOT NULL DEFAULT false, drive_file_id text NOT NULL DEFAULT '', photo_name text NOT NULL DEFAULT '',
 checked_out_at timestamptz, checkout_recorded_at timestamptz, checked_out_by text, checkout_channel text
);
CREATE INDEX IF NOT EXISTS visit_members_visit_idx ON visit_members(visit_id);
INSERT INTO visit_members(id,visit_id,name,is_lead) SELECT v.id,v.id,v.visitor_name,true FROM visits v WHERE NOT EXISTS(SELECT 1 FROM visit_members m WHERE m.visit_id=v.id) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS visitor_otp (
 id uuid PRIMARY KEY, phone text NOT NULL, request_key uuid NOT NULL, code_hash text NOT NULL,
 expires_at timestamptz NOT NULL, attempts integer NOT NULL DEFAULT 0,
 verified_at timestamptz, consumed_at timestamptz, cancelled_at timestamptz,
 delivery text NOT NULL DEFAULT 'pending', provider_id text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visitor_otp_phone_idx ON visitor_otp(phone,created_at);
CREATE UNIQUE INDEX IF NOT EXISTS visitor_otp_provider_idx ON visitor_otp(provider_id) WHERE provider_id<>'';
CREATE TABLE IF NOT EXISTS visitor_uploads (
 id uuid PRIMARY KEY, request_key uuid NOT NULL, member_id uuid NOT NULL, visitor_name text NOT NULL,
 file_id text NOT NULL, file_name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 visit_id uuid REFERENCES visits(id), UNIQUE(request_key,member_id)
);
CREATE TABLE IF NOT EXISTS google_storage (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), refresh_token text NOT NULL,
 folder_id text NOT NULL, sheet_id text NOT NULL, owner_email text NOT NULL DEFAULT '', connected_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sheet_outbox (
 visit_id uuid PRIMARY KEY REFERENCES visits(id), generation integer NOT NULL DEFAULT 1,
 synced_generation integer NOT NULL DEFAULT 0, lease_token uuid, lease_until timestamptz,
 retry_after timestamptz, error text NOT NULL DEFAULT '', updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO sheet_outbox(visit_id) SELECT id FROM visits ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS integration_locks (name text PRIMARY KEY, token uuid, expires_at timestamptz);
`;
export const guestPhotoUpgradeSql = `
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
`;

const migrations = [
 ['005-visitor-operations', upgradeSql],
 ['006-guest-photo-folders', guestPhotoUpgradeSql],
 ['007-visit-lifecycle', visitFlowSql]
];

export async function ensureUpgrade(db) {
 const marker = await db.query("SELECT to_regclass('app_migrations') AS marker");
 if (marker.rows[0]?.marker) {
  const applied = await db.query('SELECT version FROM app_migrations WHERE version=ANY($1::text[])', [migrations.map(([version]) => version)]);
  if (applied.rows.length === migrations.length) return;
 }
 await db.transaction(async client => {
  await client.query("SELECT pg_advisory_xact_lock(762918453)");
  await client.query("CREATE TABLE IF NOT EXISTS app_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  for (const [version, sql] of migrations) {
   const applied = await client.query('SELECT version FROM app_migrations WHERE version=$1', [version]);
   if (applied.rows.length) continue;
   await client.query(sql);
   await client.query('INSERT INTO app_migrations(version) VALUES($1)', [version]);
  }
 });
}
