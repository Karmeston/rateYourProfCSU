-- Optional metadata for past exams/study materials and R2-backed file attachments.
-- Files stay private in R2 and are served only through authorized Worker routes.
ALTER TABLE course_supplements ADD COLUMN exam_kind TEXT
  CHECK (exam_kind IS NULL OR exam_kind IN ('final', 'midterm', 'quiz', 'recall', 'notes', 'homework'));
ALTER TABLE course_supplements ADD COLUMN has_answer INTEGER
  CHECK (has_answer IS NULL OR has_answer IN (0, 1));

CREATE TABLE course_supplement_files (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  supplement_id TEXT NOT NULL REFERENCES course_supplements(id) ON DELETE CASCADE,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  visitor_id TEXT NOT NULL CHECK (length(visitor_id) = 36),
  r2_key TEXT NOT NULL UNIQUE CHECK (length(r2_key) BETWEEN 1 AND 300),
  original_name TEXT NOT NULL CHECK (length(trim(original_name)) BETWEEN 1 AND 200),
  content_type TEXT NOT NULL CHECK (length(content_type) BETWEEN 1 AND 120),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 15728640),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0 AND position < 20),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
) STRICT;

CREATE INDEX idx_supplement_files_supplement ON course_supplement_files(supplement_id, position, id);
CREATE INDEX idx_supplement_files_cleanup ON course_supplement_files(deleted_at, created_at);
