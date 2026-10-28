-- Run in the reception Neon SQL Editor before using Google sign-in or user management.
BEGIN;
CREATE TABLE IF NOT EXISTS app_users (
 id uuid PRIMARY KEY, email text NOT NULL UNIQUE CHECK(email=lower(email)),
 name text NOT NULL DEFAULT '', role text NOT NULL CHECK(role IN('super_admin','admin','application_user')),
 permissions jsonb NOT NULL DEFAULT '{}', active boolean NOT NULL DEFAULT true,
 google_sub text UNIQUE, last_login_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
