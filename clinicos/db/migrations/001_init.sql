-- Portable DDL: runs on SQLite today and PostgreSQL unchanged.
--   * ids are application-generated UUIDs stored as TEXT
--   * instants are ISO-8601 UTC text; calendar dates/times are clinic-local text
--   * money is integer cents
-- Every tenant table carries clinic_id, and every cross-table reference is a
-- composite (clinic_id, x_id) key, so the database itself refuses a row that
-- points into another clinic.

CREATE TABLE clinics (
  id          TEXT PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  phone       TEXT,
  address     TEXT,
  timezone    TEXT NOT NULL,
  currency    TEXT NOT NULL DEFAULT 'USD',
  is_demo     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);

CREATE TABLE users (
  id             TEXT PRIMARY KEY,
  clinic_id      TEXT NOT NULL REFERENCES clinics (id),
  email          TEXT NOT NULL UNIQUE,
  password_hash  TEXT NOT NULL,
  full_name      TEXT NOT NULL,
  role           TEXT NOT NULL CHECK (role IN ('owner', 'doctor', 'receptionist')),
  specialty      TEXT,
  work_start     TEXT,               -- doctors only, clinic-local HH:MM
  work_end       TEXT,
  work_days      TEXT,               -- '1,2,3' with 0 = Sunday
  active         INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL,
  UNIQUE (clinic_id, id)
);

CREATE TABLE services (
  id            TEXT PRIMARY KEY,
  clinic_id     TEXT NOT NULL REFERENCES clinics (id),
  name          TEXT NOT NULL,
  duration_min  INTEGER NOT NULL CHECK (duration_min > 0),
  price_cents   INTEGER NOT NULL CHECK (price_cents >= 0),
  doctor_id     TEXT,                -- NULL = any doctor offers it
  bookable      INTEGER NOT NULL DEFAULT 1,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (clinic_id, id),
  FOREIGN KEY (clinic_id, doctor_id) REFERENCES users (clinic_id, id)
);

CREATE TABLE patients (
  id            TEXT PRIMARY KEY,
  clinic_id     TEXT NOT NULL REFERENCES clinics (id),
  mrn           INTEGER NOT NULL,    -- shown as P-1001, sequential per clinic
  full_name     TEXT NOT NULL,
  phone         TEXT NOT NULL,
  phone_digits  TEXT NOT NULL,
  email         TEXT,
  dob           TEXT,
  sex           TEXT CHECK (sex IN ('female', 'male', 'other')),
  blood_group   TEXT,
  address       TEXT,
  allergies     TEXT NOT NULL DEFAULT '[]',   -- JSON array of strings
  flags         TEXT NOT NULL DEFAULT '[]',   -- JSON array of strings
  source        TEXT NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'online')),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (clinic_id, id),
  UNIQUE (clinic_id, mrn)
);
CREATE INDEX patients_phone ON patients (clinic_id, phone_digits);
CREATE INDEX patients_name ON patients (clinic_id, full_name);

CREATE TABLE appointments (
  id                  TEXT PRIMARY KEY,
  clinic_id           TEXT NOT NULL REFERENCES clinics (id),
  patient_id          TEXT NOT NULL,
  doctor_id           TEXT NOT NULL,
  service_id          TEXT NOT NULL,
  appt_date           TEXT NOT NULL,
  start_time          TEXT NOT NULL,
  duration_min        INTEGER NOT NULL CHECK (duration_min > 0),
  status              TEXT NOT NULL CHECK (status IN
                        ('scheduled', 'checked_in', 'in_consultation', 'completed', 'no_show', 'cancelled')),
  source              TEXT NOT NULL CHECK (source IN ('staff', 'walk_in', 'online')),
  token               INTEGER,       -- daily queue number, issued at check-in
  reason              TEXT,
  checked_in_at       TEXT,
  consult_started_at  TEXT,
  completed_at        TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  UNIQUE (clinic_id, id),
  FOREIGN KEY (clinic_id, patient_id) REFERENCES patients (clinic_id, id),
  FOREIGN KEY (clinic_id, doctor_id)  REFERENCES users (clinic_id, id),
  FOREIGN KEY (clinic_id, service_id) REFERENCES services (clinic_id, id)
);
CREATE INDEX appointments_day ON appointments (clinic_id, appt_date, doctor_id);
CREATE INDEX appointments_patient ON appointments (clinic_id, patient_id);
CREATE UNIQUE INDEX appointments_token ON appointments (clinic_id, appt_date, token) WHERE token IS NOT NULL;

CREATE TABLE visits (
  id              TEXT PRIMARY KEY,
  clinic_id       TEXT NOT NULL REFERENCES clinics (id),
  patient_id      TEXT NOT NULL,
  doctor_id       TEXT NOT NULL,
  appointment_id  TEXT UNIQUE,
  service_id      TEXT,
  visit_date      TEXT NOT NULL,
  reason          TEXT,
  diagnosis       TEXT,
  notes           TEXT,
  follow_up_on    TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  UNIQUE (clinic_id, id),
  FOREIGN KEY (clinic_id, patient_id)     REFERENCES patients (clinic_id, id),
  FOREIGN KEY (clinic_id, doctor_id)      REFERENCES users (clinic_id, id),
  FOREIGN KEY (clinic_id, appointment_id) REFERENCES appointments (clinic_id, id),
  FOREIGN KEY (clinic_id, service_id)     REFERENCES services (clinic_id, id)
);
CREATE INDEX visits_patient ON visits (clinic_id, patient_id, visit_date);
CREATE INDEX visits_day ON visits (clinic_id, visit_date);

CREATE TABLE prescription_items (
  id            TEXT PRIMARY KEY,
  clinic_id     TEXT NOT NULL REFERENCES clinics (id),
  visit_id      TEXT NOT NULL,
  position      INTEGER NOT NULL,
  drug          TEXT NOT NULL,
  dose          TEXT,
  frequency     TEXT,
  duration      TEXT,
  instructions  TEXT,
  FOREIGN KEY (clinic_id, visit_id) REFERENCES visits (clinic_id, id)
);
CREATE INDEX prescription_items_visit ON prescription_items (clinic_id, visit_id);

CREATE TABLE invoices (
  id              TEXT PRIMARY KEY,
  clinic_id       TEXT NOT NULL REFERENCES clinics (id),
  number          INTEGER NOT NULL,  -- shown as INV-0001, sequential per clinic
  visit_id        TEXT NOT NULL,
  patient_id      TEXT NOT NULL,
  issued_on       TEXT NOT NULL,
  subtotal_cents  INTEGER NOT NULL CHECK (subtotal_cents >= 0),
  discount_cents  INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  total_cents     INTEGER NOT NULL CHECK (total_cents >= 0),
  paid_cents      INTEGER NOT NULL DEFAULT 0 CHECK (paid_cents >= 0),
  status          TEXT NOT NULL CHECK (status IN ('pending', 'partial', 'paid')),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  CHECK (paid_cents <= total_cents),
  UNIQUE (clinic_id, id),
  UNIQUE (clinic_id, number),
  UNIQUE (clinic_id, visit_id),
  FOREIGN KEY (clinic_id, visit_id)   REFERENCES visits (clinic_id, id),
  FOREIGN KEY (clinic_id, patient_id) REFERENCES patients (clinic_id, id)
);
CREATE INDEX invoices_day ON invoices (clinic_id, issued_on);

CREATE TABLE invoice_items (
  id                TEXT PRIMARY KEY,
  clinic_id         TEXT NOT NULL REFERENCES clinics (id),
  invoice_id        TEXT NOT NULL,
  position          INTEGER NOT NULL,
  description       TEXT NOT NULL,
  quantity          INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents  INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  FOREIGN KEY (clinic_id, invoice_id) REFERENCES invoices (clinic_id, id)
);
CREATE INDEX invoice_items_invoice ON invoice_items (clinic_id, invoice_id);

-- Append-only money ledger. Corrections are negative rows, never deletes, so
-- the cash drawer for a given day can always be reconciled.
CREATE TABLE payments (
  id            TEXT PRIMARY KEY,
  clinic_id     TEXT NOT NULL REFERENCES clinics (id),
  invoice_id    TEXT NOT NULL,
  amount_cents  INTEGER NOT NULL CHECK (amount_cents <> 0),
  method        TEXT NOT NULL CHECK (method IN ('cash', 'card', 'transfer')),
  paid_on       TEXT NOT NULL,
  received_by   TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  FOREIGN KEY (clinic_id, invoice_id)  REFERENCES invoices (clinic_id, id),
  FOREIGN KEY (clinic_id, received_by) REFERENCES users (clinic_id, id)
);
CREATE INDEX payments_day ON payments (clinic_id, paid_on);
CREATE INDEX payments_invoice ON payments (clinic_id, invoice_id);
