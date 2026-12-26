-- Staff administration: invitations, password resets, practising owners.

ALTER TABLE users ADD COLUMN practises INTEGER NOT NULL DEFAULT 0;        -- sees patients, has a calendar column
ALTER TABLE users ADD COLUMN activated_at TEXT;                           -- NULL until the invitation is accepted
ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1;  -- raised to sign someone out everywhere
UPDATE users SET practises = 1 WHERE role = 'doctor';
UPDATE users SET activated_at = created_at;

ALTER TABLE services ADD COLUMN active INTEGER NOT NULL DEFAULT 1;

-- One-time links for joining or choosing a new password. Only a hash is kept,
-- so a copy of the database cannot be used to take over an account.
CREATE TABLE user_links (
  id          TEXT PRIMARY KEY,
  clinic_id   TEXT NOT NULL REFERENCES clinics (id),
  user_id     TEXT NOT NULL UNIQUE,   -- a new link replaces the previous one
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TEXT NOT NULL,
  FOREIGN KEY (clinic_id, user_id) REFERENCES users (clinic_id, id)
);
