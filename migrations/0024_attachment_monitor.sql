-- Only the scheduled worker scans expiry conditions. The dashboard reads this snapshot.
ALTER TABLE course_supplement_files ADD COLUMN cleanup_attempt TEXT;
CREATE INDEX idx_file_upload_time ON course_supplement_files(created_at, storage_state, size_bytes);
CREATE TABLE attachment_maintenance (
  id INTEGER PRIMARY KEY CHECK (id=1),
  enabled_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  started TEXT,
  finished TEXT,
  last_success TEXT,
  removed INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  backlog INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  drift_count INTEGER NOT NULL DEFAULT 0,
  drift_bytes INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO attachment_maintenance(id) VALUES(1);

CREATE TABLE attachment_capacity_daily (
  day TEXT PRIMARY KEY,
  bytes INTEGER NOT NULL CHECK (bytes>=0)
) STRICT;
