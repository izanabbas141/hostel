CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at TEXT NOT NULL,updated_by INTEGER REFERENCES users(id));
CREATE TABLE rate_limits(key TEXT PRIMARY KEY,hits INTEGER NOT NULL,until INTEGER NOT NULL);
CREATE TABLE backup_runs(
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  day TEXT NOT NULL,
  reason TEXT NOT NULL,
  file TEXT,
  bytes INTEGER,
  ok INTEGER NOT NULL,
  offsite TEXT NOT NULL CHECK(offsite IN ('copied','not set','failed')),
  error TEXT
);
CREATE INDEX backup_runs_day ON backup_runs(day,ok);
