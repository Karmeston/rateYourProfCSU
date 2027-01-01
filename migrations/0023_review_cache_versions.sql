-- Read a single indexed version before using a cached anonymous response.
CREATE TABLE review_cache_versions (
  scope TEXT PRIMARY KEY,
  version INTEGER NOT NULL
) STRICT;
INSERT INTO review_cache_versions VALUES ('ratings', 0);
CREATE TRIGGER cache_course_reviews_insert AFTER INSERT ON course_reviews BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'courses/' || NEW.course_id, 1 WHERE NEW.course_id IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
  UPDATE review_cache_versions SET version=version+1 WHERE scope='ratings';
END;
CREATE TRIGGER cache_course_reviews_update AFTER UPDATE ON course_reviews BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'courses/' || NEW.course_id, 1 WHERE NEW.course_id IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
  UPDATE review_cache_versions SET version=version+1 WHERE scope='ratings';
END;
CREATE TRIGGER cache_course_reviews_delete AFTER DELETE ON course_reviews BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'courses/' || OLD.course_id, 1 WHERE OLD.course_id IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
  UPDATE review_cache_versions SET version=version+1 WHERE scope='ratings';
END;
CREATE TRIGGER cache_course_review_replies_insert AFTER INSERT ON course_review_replies BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'courses/' || (SELECT course_id FROM course_reviews WHERE id=NEW.review_id), 1 WHERE (SELECT course_id FROM course_reviews WHERE id=NEW.review_id) IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_course_review_replies_update AFTER UPDATE ON course_review_replies BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'courses/' || (SELECT course_id FROM course_reviews WHERE id=NEW.review_id), 1 WHERE (SELECT course_id FROM course_reviews WHERE id=NEW.review_id) IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_course_review_replies_delete AFTER DELETE ON course_review_replies BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'courses/' || (SELECT course_id FROM course_reviews WHERE id=OLD.review_id), 1 WHERE (SELECT course_id FROM course_reviews WHERE id=OLD.review_id) IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_course_review_votes_insert AFTER INSERT ON course_review_votes BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'courses/' || (SELECT course_id FROM course_reviews WHERE id=NEW.review_id), 1 WHERE (SELECT course_id FROM course_reviews WHERE id=NEW.review_id) IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_course_review_votes_update AFTER UPDATE ON course_review_votes BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'courses/' || (SELECT course_id FROM course_reviews WHERE id=NEW.review_id), 1 WHERE (SELECT course_id FROM course_reviews WHERE id=NEW.review_id) IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_course_review_votes_delete AFTER DELETE ON course_review_votes BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'courses/' || (SELECT course_id FROM course_reviews WHERE id=OLD.review_id), 1 WHERE (SELECT course_id FROM course_reviews WHERE id=OLD.review_id) IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_teacher_reviews_insert AFTER INSERT ON teacher_reviews BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'teachers/' || NEW.teacher_id, 1 WHERE NEW.teacher_id IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_teacher_reviews_update AFTER UPDATE ON teacher_reviews BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'teachers/' || NEW.teacher_id, 1 WHERE NEW.teacher_id IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_teacher_reviews_delete AFTER DELETE ON teacher_reviews BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'teachers/' || OLD.teacher_id, 1 WHERE OLD.teacher_id IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_teacher_review_replies_insert AFTER INSERT ON teacher_review_replies BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'teachers/' || (SELECT teacher_id FROM teacher_reviews WHERE id=NEW.review_id), 1 WHERE (SELECT teacher_id FROM teacher_reviews WHERE id=NEW.review_id) IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_teacher_review_replies_update AFTER UPDATE ON teacher_review_replies BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'teachers/' || (SELECT teacher_id FROM teacher_reviews WHERE id=NEW.review_id), 1 WHERE (SELECT teacher_id FROM teacher_reviews WHERE id=NEW.review_id) IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_teacher_review_replies_delete AFTER DELETE ON teacher_review_replies BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'teachers/' || (SELECT teacher_id FROM teacher_reviews WHERE id=OLD.review_id), 1 WHERE (SELECT teacher_id FROM teacher_reviews WHERE id=OLD.review_id) IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_teacher_review_votes_insert AFTER INSERT ON teacher_review_votes BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'teachers/' || (SELECT teacher_id FROM teacher_reviews WHERE id=NEW.review_id), 1 WHERE (SELECT teacher_id FROM teacher_reviews WHERE id=NEW.review_id) IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_teacher_review_votes_update AFTER UPDATE ON teacher_review_votes BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'teachers/' || (SELECT teacher_id FROM teacher_reviews WHERE id=NEW.review_id), 1 WHERE (SELECT teacher_id FROM teacher_reviews WHERE id=NEW.review_id) IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER cache_teacher_review_votes_delete AFTER DELETE ON teacher_review_votes BEGIN
  INSERT INTO review_cache_versions(scope,version)
    SELECT 'teachers/' || (SELECT teacher_id FROM teacher_reviews WHERE id=OLD.review_id), 1 WHERE (SELECT teacher_id FROM teacher_reviews WHERE id=OLD.review_id) IS NOT NULL
    ON CONFLICT(scope) DO UPDATE SET version=version+1;
END;
