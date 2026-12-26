-- Two-factor sign-in, account pausing after failed sign-ins, audit log.

ALTER TABLE users ADD COLUMN totp_secret TEXT;                          -- encrypted; set = two-factor is on
ALTER TABLE users ADD COLUMN totp_pending TEXT;                         -- encrypted; waiting for its first code
ALTER TABLE users ADD COLUMN totp_last_step INTEGER NOT NULL DEFAULT 0; -- a code is accepted once
ALTER TABLE users ADD COLUMN recovery_codes TEXT NOT NULL DEFAULT '[]'; -- JSON array of keyed hashes
ALTER TABLE users ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN locked_until TEXT;
ALTER TABLE clinics ADD COLUMN require_two_factor INTEGER NOT NULL DEFAULT 0;

-- Append-only. Each row's hash covers the row and the hash before it, keyed
-- with a secret kept outside the database, so an edited or removed row shows.
CREATE TABLE audit_log (
  id          TEXT PRIMARY KEY,
  clinic_id   TEXT NOT NULL REFERENCES clinics (id),
  seq         INTEGER NOT NULL,
  at          TEXT NOT NULL,
  actor_id    TEXT,                 -- NULL for patients booking online and for the server operator
  actor_name  TEXT NOT NULL,        -- as it was at the time
  ip          TEXT,
  action      TEXT NOT NULL,
  patient_id  TEXT,
  subject     TEXT,                 -- what was acted on: an invoice number, a staff member
  detail      TEXT,                 -- which fields or which state, never clinical content
  hash        TEXT NOT NULL,
  UNIQUE (clinic_id, seq),
  FOREIGN KEY (clinic_id, actor_id)   REFERENCES users (clinic_id, id),
  FOREIGN KEY (clinic_id, patient_id) REFERENCES patients (clinic_id, id)
);
CREATE INDEX audit_log_patient ON audit_log (clinic_id, patient_id, seq);
CREATE INDEX audit_log_actor ON audit_log (clinic_id, actor_id, seq);
