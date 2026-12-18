CREATE TABLE IF NOT EXISTS participants (
  id INTEGER PRIMARY KEY,              -- random number, not sequential
  code_hash TEXT NOT NULL UNIQUE,      -- HMAC of the participant code
  pw_hash TEXT NOT NULL,
  email_blob TEXT NOT NULL,            -- email encrypted in the browser; unreadable here
  in_person INTEGER NOT NULL DEFAULT 0,
  email_verified INTEGER NOT NULL DEFAULT 0,
  notify INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active', -- active | duplicate
  university TEXT NOT NULL DEFAULT 'pisa',
  demo INTEGER NOT NULL DEFAULT 0,       -- fictitious record created by scripts/demo-data.ts
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, participant_id INTEGER, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tokens (
  token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, participant_id INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY, count INTEGER NOT NULL, window_start INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS questionnaires (
  id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS questionnaire_versions (
  questionnaire_id INTEGER NOT NULL, version INTEGER NOT NULL, definition TEXT NOT NULL, source TEXT NOT NULL,
  created_at INTEGER NOT NULL, PRIMARY KEY (questionnaire_id, version)
);
CREATE TABLE IF NOT EXISTS responses (
  id INTEGER PRIMARY KEY AUTOINCREMENT, participant_id INTEGER NOT NULL, questionnaire_id INTEGER NOT NULL,
  version INTEGER NOT NULL, answers TEXT NOT NULL, scores TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS responses_pq ON responses(participant_id, questionnaire_id, id);
CREATE TABLE IF NOT EXISTS experiments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'in_person',      -- in_person | online
  location TEXT NOT NULL DEFAULT '', duration_min INTEGER NOT NULL DEFAULT 60,
  online_url TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '',
  max_participants INTEGER,                    -- NULL = no limit
  audience TEXT NOT NULL DEFAULT 'invited',    -- invited | open
  status TEXT NOT NULL DEFAULT 'draft',        -- draft | open | closed
  closed_reason TEXT,                          -- auto | manual
  filter TEXT NOT NULL DEFAULT '{"conds":[]}',
  university TEXT NOT NULL DEFAULT 'pisa',
  scope TEXT NOT NULL DEFAULT 'local',         -- local | network (online experiments only)
  map_url TEXT NOT NULL DEFAULT '', demo INTEGER NOT NULL DEFAULT 0,
  image BLOB, image_type TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS experiment_questionnaires (
  experiment_id INTEGER NOT NULL, questionnaire_id INTEGER NOT NULL, PRIMARY KEY (experiment_id, questionnaire_id)
);
CREATE TABLE IF NOT EXISTS slots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, experiment_id INTEGER NOT NULL,
  start TEXT NOT NULL, end TEXT NOT NULL       -- Europe/Rome wall time, YYYY-MM-DDTHH:MM
);
CREATE UNIQUE INDEX IF NOT EXISTS slots_uniq ON slots(experiment_id, start);
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, experiment_id INTEGER NOT NULL, participant_id INTEGER NOT NULL,
  slot_id INTEGER, status TEXT NOT NULL DEFAULT 'booked', -- booked | done | noshow | cancelled
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS bookings_slot ON bookings(slot_id) WHERE status != 'cancelled' AND slot_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS bookings_one ON bookings(experiment_id, participant_id) WHERE status != 'cancelled';
CREATE TABLE IF NOT EXISTS invitations (
  experiment_id INTEGER NOT NULL, participant_id INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (experiment_id, participant_id)
);
CREATE TABLE IF NOT EXISTS mail_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, participant_id INTEGER, payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',      -- pending | leased | done | failed
  lease_until INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, result TEXT,
  created_at INTEGER NOT NULL, done_at INTEGER
);
CREATE INDEX IF NOT EXISTS mail_jobs_status ON mail_jobs(status, id);
