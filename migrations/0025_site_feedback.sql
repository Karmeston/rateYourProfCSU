-- Direct site feedback submitted from #/feedback and reviewed in #/admin.
CREATE TABLE site_feedback (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  visitor_id TEXT NOT NULL CHECK (length(visitor_id) = 36),
  target TEXT CHECK (target IS NULL OR length(trim(target)) BETWEEN 1 AND 120),
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  moderation_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX idx_site_feedback_queue ON site_feedback(status, created_at, id);
