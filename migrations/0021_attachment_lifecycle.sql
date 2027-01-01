-- Existing attachments are complete. All states count towards the bucket limit.
ALTER TABLE course_supplement_files ADD COLUMN storage_state TEXT NOT NULL DEFAULT 'ready'
  CHECK (storage_state IN ('uploading', 'ready', 'deleting'));
CREATE INDEX idx_files_storage_state ON course_supplement_files(storage_state, created_at);

-- Unknown objects are accounted for but never automatically removed.
CREATE TABLE attachment_storage_drift (
  r2_key TEXT PRIMARY KEY NOT NULL,
  extra_bytes INTEGER NOT NULL CHECK (extra_bytes > 0)
) STRICT;
CREATE TABLE attachment_scan (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_key TEXT NOT NULL
) STRICT;
INSERT INTO attachment_scan VALUES (1, '');
