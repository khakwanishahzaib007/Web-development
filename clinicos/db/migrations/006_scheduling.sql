-- Moving appointments, and time when a doctor or the whole clinic is away.

ALTER TABLE appointments ADD COLUMN moved_at TEXT;   -- when it was last given a new time

-- Messages belong to one appointment time, so a moved appointment gets its own.
UPDATE messages SET dedupe_key = dedupe_key || ':' || (
    SELECT a.appt_date || 'T' || a.start_time FROM appointments a WHERE a.clinic_id = messages.clinic_id AND a.id = messages.appointment_id)
  WHERE dedupe_key IS NOT NULL AND appointment_id IS NOT NULL;

CREATE TABLE time_off (
  id          TEXT PRIMARY KEY,
  clinic_id   TEXT NOT NULL REFERENCES clinics (id),
  doctor_id   TEXT,            -- NULL = the whole clinic is closed
  start_date  TEXT NOT NULL,
  end_date    TEXT NOT NULL,   -- the last day away, included
  start_time  TEXT,            -- both NULL = all day; otherwise these hours on each day
  end_time    TEXT,
  note        TEXT,
  created_by  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  CHECK (end_date >= start_date),
  CHECK ((start_time IS NULL) = (end_time IS NULL)),
  CHECK (start_time IS NULL OR end_time > start_time),
  FOREIGN KEY (clinic_id, doctor_id)  REFERENCES users (clinic_id, id),
  FOREIGN KEY (clinic_id, created_by) REFERENCES users (clinic_id, id)
);
CREATE INDEX time_off_dates ON time_off (clinic_id, end_date);
