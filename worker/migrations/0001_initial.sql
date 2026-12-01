CREATE TABLE IF NOT EXISTS registrations (
  id TEXT PRIMARY KEY,
  project TEXT NOT NULL,
  grade INTEGER NOT NULL,
  class_no INTEGER NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE,
  gender TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  pair_no INTEGER,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS registrations_unique_entry
  ON registrations(project, grade, class_no, name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS registrations_project_class
  ON registrations(project, grade, class_no);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS admin_sessions_expiry
  ON admin_sessions(expires_at);
