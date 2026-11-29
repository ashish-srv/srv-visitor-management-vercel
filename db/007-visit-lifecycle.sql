-- Additive upgrade; new flow requires explicit activation.
BEGIN;
SELECT pg_advisory_xact_lock(762918453);
CREATE TABLE IF NOT EXISTS app_migrations(version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());

ALTER TABLE app_users DROP CONSTRAINT IF EXISTS app_users_role_check;
ALTER TABLE app_users ADD CONSTRAINT app_users_role_check CHECK(role IN('super_admin','admin','application_user','staff'));
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS offices text[] NOT NULL DEFAULT '{}';
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS notifications jsonb NOT NULL DEFAULT '{"mode":"off","events":[]}';
CREATE TABLE IF NOT EXISTS visitor_profiles(
 id uuid PRIMARY KEY, name text NOT NULL, email text NOT NULL DEFAULT '', phone text NOT NULL DEFAULT '',
 company text NOT NULL DEFAULT '', designation text NOT NULL DEFAULT '', category text NOT NULL DEFAULT 'regular' CHECK(category IN('regular','service','vip')),
 phone_verified boolean NOT NULL DEFAULT false, drive_file_id text NOT NULL DEFAULT '', photo_name text NOT NULL DEFAULT '',
 offices text[] NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS visitor_profile_verified_phone_idx ON visitor_profiles(phone) WHERE phone<>'' AND phone_verified;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS flow_version int NOT NULL DEFAULT 1;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS profile_id uuid REFERENCES visitor_profiles(id);
ALTER TABLE visits ADD COLUMN IF NOT EXISTS visitor_category text NOT NULL DEFAULT 'regular';
ALTER TABLE visits ADD COLUMN IF NOT EXISTS scheduled_at timestamptz;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS original_scheduled_at timestamptz;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS schedule_version int NOT NULL DEFAULT 0;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS entry_state text NOT NULL DEFAULT 'legacy';
ALTER TABLE visits ADD COLUMN IF NOT EXISTS entry_verified_at timestamptz;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS entry_verified_by text;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS entered_at timestamptz;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS entry_decided_by text;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS entry_decided_at timestamptz;
ALTER TABLE visit_members ADD COLUMN IF NOT EXISTS checked_in_at timestamptz;
UPDATE visit_members m SET checked_in_at=v.created_at FROM visits v WHERE v.id=m.visit_id AND v.flow_version=1 AND m.checked_in_at IS NULL;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS stage text NOT NULL DEFAULT 'booking';
CREATE TABLE IF NOT EXISTS visit_passes(
 id uuid PRIMARY KEY, visit_id uuid NOT NULL REFERENCES visits(id), purpose text NOT NULL CHECK(purpose IN('entry','exit')),
 code_hash text NOT NULL, code_sealed text NOT NULL, expires_at timestamptz NOT NULL,
 attempts int NOT NULL DEFAULT 0, verified_at timestamptz, verified_by text, used_at timestamptz,
 member_ids uuid[] NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(visit_id,purpose)
);
CREATE INDEX IF NOT EXISTS visit_flow_schedule_idx ON visits(scheduled_at) WHERE flow_version=2;
CREATE INDEX IF NOT EXISTS profile_lookup_idx ON visitor_profiles(phone);

-- Merge only previously verified phone profiles; never merge by visitor name.
INSERT INTO visitor_profiles(id,name,email,phone,company,designation,phone_verified,drive_file_id,photo_name,offices)
SELECT DISTINCT ON(v.phone) v.id,v.visitor_name,v.email,v.phone,v.company,v.designation,true,coalesce(m.drive_file_id,''),coalesce(m.photo_name,''),CASE WHEN v.office_location='' THEN '{}'::text[] ELSE ARRAY[v.office_location] END
FROM visits v LEFT JOIN visit_members m ON m.visit_id=v.id AND m.is_lead
WHERE v.flow_version=1 AND v.verification_status='verified' AND v.phone<>''
ORDER BY v.phone,v.created_at DESC,v.id
ON CONFLICT DO NOTHING;
UPDATE visits v SET profile_id=p.id FROM visitor_profiles p
WHERE v.profile_id IS NULL AND v.verification_status='verified' AND v.phone=p.phone AND p.phone_verified;

INSERT INTO app_migrations(version) VALUES('007-visit-lifecycle') ON CONFLICT DO NOTHING;
COMMIT;
