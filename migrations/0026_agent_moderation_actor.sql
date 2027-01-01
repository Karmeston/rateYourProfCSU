CREATE TABLE moderation_actions_v2 (
  id TEXT PRIMARY KEY NOT NULL,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  action TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actor TEXT NOT NULL DEFAULT 'cli' CHECK (actor IN ('cli','admin','agent')),
  target_revision INTEGER
) STRICT;

INSERT INTO moderation_actions_v2 (id, target_kind, target_id, action, reason, created_at, actor, target_revision)
  SELECT id, target_kind, target_id, action, reason, created_at, actor, target_revision FROM moderation_actions;

DROP TABLE moderation_actions;
ALTER TABLE moderation_actions_v2 RENAME TO moderation_actions;
CREATE INDEX idx_moderation_recent ON moderation_actions(created_at DESC, id);
