-- Materialized rating summary for published, non-withdrawn course reviews.
-- Maintained by application write paths so /api/courses/ratings only scans rated courses.
CREATE TABLE course_rating_summaries (
  course_id INTEGER PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
  review_count INTEGER NOT NULL CHECK (review_count > 0),
  rating_sum INTEGER NOT NULL CHECK (rating_sum >= review_count AND rating_sum <= review_count * 5)
) STRICT;

INSERT INTO course_rating_summaries (course_id, review_count, rating_sum)
SELECT course_id, count(*), sum(rating)
FROM course_reviews
WHERE status = 'published' AND withdrawn_at IS NULL
GROUP BY course_id;
