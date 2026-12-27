-- Plans for clinics, guided set-up for new ones, and the audit log under its
-- final name with a reference to the exact record each entry is about.

-- One row per clinic. What a plan includes is in server/lib/plans.js; the two
-- limits are copied here so that one clinic can be given more room than its plan.
CREATE TABLE subscriptions (
  id                    TEXT PRIMARY KEY,
  clinic_id             TEXT NOT NULL UNIQUE REFERENCES clinics (id),
  plan                  TEXT NOT NULL CHECK (plan IN ('trial', 'starter', 'pro')),
  status                TEXT NOT NULL CHECK (status IN ('active', 'past_due', 'canceled')),
  trial_ends_at         TEXT,
  current_period_end    TEXT,       -- NULL = no end date
  max_doctors           INTEGER,    -- NULL = no limit
  max_patients          INTEGER,    -- NULL = no limit
  external_customer_id  TEXT,       -- the payment provider's name for this clinic
  updated_at            TEXT NOT NULL
);
CREATE INDEX subscriptions_customer ON subscriptions (external_customer_id);

-- Clinics from before plans existed keep everything they had.
INSERT INTO subscriptions (id, clinic_id, plan, status, updated_at)
  SELECT id, id, 'pro', 'active', created_at FROM clinics;

-- Progress through guided set-up, as JSON. NULL = not being guided.
ALTER TABLE clinic_settings ADD COLUMN onboarding TEXT;

-- Still one append-only, hash-chained log. Entries made before this have NULL in the new columns.
ALTER TABLE audit_log RENAME TO audit_logs;
ALTER TABLE audit_logs RENAME COLUMN actor_id TO user_id;
ALTER TABLE audit_logs RENAME COLUMN at TO created_at;
ALTER TABLE audit_logs ADD COLUMN entity_type TEXT;
ALTER TABLE audit_logs ADD COLUMN entity_id TEXT;
ALTER TABLE audit_logs ADD COLUMN metadata_json TEXT;   -- figures and field names, never clinical content
