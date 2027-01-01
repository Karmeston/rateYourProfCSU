-- NULL means the submission is complete and eligible for moderation.
ALTER TABLE course_supplements ADD COLUMN expected_files TEXT
  CHECK (expected_files IS NULL OR json_valid(expected_files));

CREATE TABLE attachment_usage (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  bytes INTEGER NOT NULL CHECK (bytes >= 0)
) STRICT;
INSERT INTO attachment_usage SELECT 1, coalesce(sum(size_bytes),0) FROM course_supplement_files;
CREATE TRIGGER file_usage_insert AFTER INSERT ON course_supplement_files BEGIN
  UPDATE attachment_usage SET bytes=bytes+NEW.size_bytes WHERE id=1;
END;
CREATE TRIGGER file_usage_delete AFTER DELETE ON course_supplement_files BEGIN
  UPDATE attachment_usage SET bytes=bytes-OLD.size_bytes WHERE id=1;
END;
CREATE TRIGGER file_usage_resize AFTER UPDATE OF size_bytes ON course_supplement_files BEGIN
  UPDATE attachment_usage SET bytes=bytes-OLD.size_bytes+NEW.size_bytes WHERE id=1;
END;
CREATE TRIGGER drift_usage_insert AFTER INSERT ON attachment_storage_drift BEGIN
  UPDATE attachment_usage SET bytes=bytes+NEW.extra_bytes WHERE id=1;
END;
CREATE TRIGGER drift_usage_delete AFTER DELETE ON attachment_storage_drift BEGIN
  UPDATE attachment_usage SET bytes=bytes-OLD.extra_bytes WHERE id=1;
END;
CREATE TRIGGER drift_usage_resize AFTER UPDATE OF extra_bytes ON attachment_storage_drift BEGIN
  UPDATE attachment_usage SET bytes=bytes-OLD.extra_bytes+NEW.extra_bytes WHERE id=1;
END;
UPDATE attachment_usage SET bytes=bytes+(SELECT coalesce(sum(extra_bytes),0) FROM attachment_storage_drift);
CREATE TRIGGER expire_attachment_revision AFTER UPDATE OF storage_state ON course_supplement_files
WHEN OLD.storage_state='ready' AND NEW.storage_state='deleting' AND OLD.deleted_at IS NULL BEGIN
  UPDATE course_supplements SET revision=revision+1 WHERE id=OLD.supplement_id;
END;
