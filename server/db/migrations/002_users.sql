-- Every version 1 admin had full power, so each becomes an owner and keeps the same id, username and password.
CREATE TABLE users(
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK(role IN ('owner','manager','accountant','warden','resident')),
  student_id INTEGER UNIQUE REFERENCES students(id),
  password TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  totp_secret TEXT,
  totp_pending TEXT,
  totp_last_step INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  CHECK((role='resident')=(student_id IS NOT NULL))
);
INSERT INTO users(id,username,role,password,created_at)
  SELECT id,username,'owner',password,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM admins;
DROP TABLE admins;

CREATE TABLE recovery_codes(
  user_id INTEGER NOT NULL REFERENCES users(id),
  code_hash TEXT NOT NULL,
  used_at TEXT,
  PRIMARY KEY(user_id,code_hash)
);
