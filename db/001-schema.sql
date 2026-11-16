-- Run once in the NEW reception database's Neon SQL Editor. Safe to rerun.
BEGIN;
CREATE TABLE IF NOT EXISTS settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  value jsonb NOT NULL DEFAULT '{}', updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO settings(id,value) VALUES(true,'{}') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS people (
  id uuid PRIMARY KEY, name text NOT NULL, department text NOT NULL DEFAULT '',
  designation text NOT NULL DEFAULT '', photo_url text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '', phone text NOT NULL DEFAULT '',
  is_poc boolean NOT NULL DEFAULT true, is_fixed boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS visits (
  id uuid PRIMARY KEY, reference text UNIQUE NOT NULL,
  request_key uuid UNIQUE NOT NULL, request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  visitor_name text NOT NULL, email text NOT NULL, phone text NOT NULL,
  purpose text NOT NULL, requested_names text[] NOT NULL,
  whatsapp_consent boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected')),
  finalized_at timestamptz, finalized_by text,
  is_final boolean NOT NULL DEFAULT false,
  decision_source text NOT NULL DEFAULT 'none' CHECK(decision_source IN('none','fixed','host')),
  host_responded boolean NOT NULL DEFAULT false,
  decision_version integer NOT NULL DEFAULT 0,
  settings_snapshot jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS approvals (
  id uuid PRIMARY KEY, visit_id uuid NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  name text NOT NULL, emails text[] NOT NULL DEFAULT '{}', phones text[] NOT NULL DEFAULT '{}',
  roles text[] NOT NULL DEFAULT '{}',
  decision text NOT NULL DEFAULT 'pending' CHECK(decision IN('pending','approve','reject')),
  reason text NOT NULL DEFAULT '', decided_at timestamptz, channel text,
  token_expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS approvals_visit_idx ON approvals(visit_id);
CREATE INDEX IF NOT EXISTS visits_created_idx ON visits(created_at DESC);
CREATE TABLE IF NOT EXISTS audit (
  id uuid PRIMARY KEY, visit_id uuid REFERENCES visits(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(), actor text NOT NULL,
  action text NOT NULL, channel text NOT NULL, detail jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS audit_visit_idx ON audit(visit_id,at);
CREATE TABLE IF NOT EXISTS jobs (
  id uuid PRIMARY KEY, visit_id uuid NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  dedupe_key text UNIQUE NOT NULL, channel text NOT NULL CHECK(channel IN('email','whatsapp')),
  kind text NOT NULL, recipient text NOT NULL, payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','processing','sent','failed','unknown','cancelled')),
  attempts integer NOT NULL DEFAULT 0, claim_token uuid, claimed_at timestamptz,
  provider_id text NOT NULL DEFAULT '', error text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_status_idx ON jobs(status,updated_at);
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket text PRIMARY KEY, hits integer NOT NULL, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS app_users (
 id uuid PRIMARY KEY, email text NOT NULL UNIQUE CHECK(email=lower(email)),
 name text NOT NULL DEFAULT '', role text NOT NULL CHECK(role IN('super_admin','admin','application_user')),
 permissions jsonb NOT NULL DEFAULT '{}', active boolean NOT NULL DEFAULT true,
 google_sub text UNIQUE, last_login_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;

-- Visitor operations upgrade (also available separately as 005).
BEGIN;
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
COMMIT;

-- Add date folders for new guest photos.
BEGIN;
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
COMMIT;
