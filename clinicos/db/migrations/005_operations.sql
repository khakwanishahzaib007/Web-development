-- Clinic branding, consumable stock, and WhatsApp/SMS reminder links.

-- One row per clinic. Address, phone and currency move here from clinics, so
-- each has a single home; db/clinic.js joins the two back together.
CREATE TABLE clinic_settings (
  clinic_id          TEXT PRIMARY KEY REFERENCES clinics (id),
  brand_color        TEXT NOT NULL DEFAULT '#0b5d4b',
  logo_url           TEXT,            -- a data: URL, so documents never load anything from elsewhere
  address            TEXT,
  phone              TEXT,
  footer_note        TEXT,
  currency           TEXT NOT NULL DEFAULT 'USD',
  reminder_template  TEXT,            -- JSON object of the clinic's own wording; NULL = built-in wording
  country_code       TEXT             -- for phone numbers saved without one, such as '92'
);
INSERT INTO clinic_settings (clinic_id, address, phone, currency, footer_note, country_code)
  SELECT id, address, phone, currency,
         CASE WHEN is_demo = 1 THEN 'Thank you for visiting. Please bring this document to your next appointment.' END,
         CASE WHEN is_demo = 1 THEN '1' END
  FROM clinics;
ALTER TABLE clinics DROP COLUMN address;
ALTER TABLE clinics DROP COLUMN phone;
ALTER TABLE clinics DROP COLUMN currency;

ALTER TABLE users ADD COLUMN credentials TEXT;  -- printed under a doctor's name: degrees, registration number

CREATE TABLE inventory_items (
  id             TEXT PRIMARY KEY,
  clinic_id      TEXT NOT NULL REFERENCES clinics (id),
  name           TEXT NOT NULL,
  sku            TEXT,
  category       TEXT NOT NULL,
  quantity       INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  unit           TEXT NOT NULL,
  reorder_level  INTEGER NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  unit_cost      INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),  -- hundredths, like all money here
  expiry_date    TEXT,
  active         INTEGER NOT NULL DEFAULT 1,                         -- 0 = removed; its history stays
  updated_at     TEXT NOT NULL,
  UNIQUE (clinic_id, id)
);
CREATE UNIQUE INDEX inventory_items_sku ON inventory_items (clinic_id, sku) WHERE sku IS NOT NULL AND active = 1;

-- Append-only. An item's quantity always equals the sum of its deltas.
CREATE TABLE inventory_transactions (
  id              TEXT PRIMARY KEY,
  clinic_id       TEXT NOT NULL REFERENCES clinics (id),
  item_id         TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  type            TEXT NOT NULL CHECK (type IN ('restock', 'usage', 'adjustment')),
  quantity_delta  INTEGER NOT NULL CHECK (quantity_delta <> 0),
  note            TEXT,
  created_at      TEXT NOT NULL,
  FOREIGN KEY (clinic_id, item_id) REFERENCES inventory_items (clinic_id, id),
  FOREIGN KEY (clinic_id, user_id) REFERENCES users (clinic_id, id)
);
CREATE INDEX inventory_transactions_item ON inventory_transactions (clinic_id, item_id, created_at);
CREATE INDEX inventory_transactions_recent ON inventory_transactions (clinic_id, created_at);

-- 'opened' = we handed the text to WhatsApp or the clipboard. Only a person
-- knows whether it was then sent, and can mark it 'sent'.
CREATE TABLE message_logs (
  id              TEXT PRIMARY KEY,
  clinic_id       TEXT NOT NULL REFERENCES clinics (id),
  patient_id      TEXT NOT NULL,
  appointment_id  TEXT,
  channel         TEXT NOT NULL CHECK (channel IN ('whatsapp', 'sms')),
  template_name   TEXT NOT NULL CHECK (template_name IN ('appointment', 'follow_up', 'balance', 'missed')),
  body            TEXT NOT NULL,      -- encrypted
  status          TEXT NOT NULL CHECK (status IN ('opened', 'sent')),
  created_at      TEXT NOT NULL,
  FOREIGN KEY (clinic_id, patient_id)     REFERENCES patients (clinic_id, id),
  FOREIGN KEY (clinic_id, appointment_id) REFERENCES appointments (clinic_id, id)
);
CREATE INDEX message_logs_appointment ON message_logs (clinic_id, appointment_id);
CREATE INDEX message_logs_patient ON message_logs (clinic_id, patient_id, created_at);
