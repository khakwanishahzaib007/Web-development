-- Email: confirmations, reminders, staff links, and a queue that survives restarts.

ALTER TABLE clinics ADD COLUMN email TEXT;                                      -- where replies go
ALTER TABLE clinics ADD COLUMN email_confirmations INTEGER NOT NULL DEFAULT 1;
ALTER TABLE clinics ADD COLUMN email_reminders INTEGER NOT NULL DEFAULT 1;
ALTER TABLE clinics ADD COLUMN reminder_hours INTEGER NOT NULL DEFAULT 24;

ALTER TABLE users ADD COLUMN email_verified_at TEXT;
ALTER TABLE users ADD COLUMN link_sent_at TEXT;                                 -- limits how often one inbox is written to
UPDATE users SET email_verified_at = created_at WHERE clinic_id IN (SELECT id FROM clinics WHERE is_demo = 1);

ALTER TABLE patients ADD COLUMN reminders INTEGER NOT NULL DEFAULT 1;           -- 0 = asked not to be reminded
ALTER TABLE appointments ADD COLUMN contact_email TEXT;                         -- encrypted; typed when booking online

CREATE TABLE messages (
  id               TEXT PRIMARY KEY,
  clinic_id        TEXT NOT NULL REFERENCES clinics (id),
  kind             TEXT NOT NULL,
  dedupe_key       TEXT,             -- one reminder per appointment, however often the scheduler looks
  patient_id       TEXT,
  appointment_id   TEXT,
  user_id          TEXT,
  recipient        TEXT NOT NULL,    -- encrypted
  content          TEXT,             -- encrypted JSON; erased once sent or given up, as it can hold sign-in links
  status           TEXT NOT NULL CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  attempts         INTEGER NOT NULL DEFAULT 0,
  next_attempt_at  TEXT NOT NULL,
  expires_at       TEXT NOT NULL,    -- pointless after this, so not sent
  last_error       TEXT,
  created_at       TEXT NOT NULL,
  sent_at          TEXT,
  UNIQUE (clinic_id, dedupe_key),
  FOREIGN KEY (clinic_id, patient_id)     REFERENCES patients (clinic_id, id),
  FOREIGN KEY (clinic_id, appointment_id) REFERENCES appointments (clinic_id, id),
  FOREIGN KEY (clinic_id, user_id)        REFERENCES users (clinic_id, id)
);
CREATE INDEX messages_due ON messages (status, next_attempt_at);
CREATE INDEX messages_recent ON messages (clinic_id, created_at);
