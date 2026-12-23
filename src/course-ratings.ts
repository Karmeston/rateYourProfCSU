export function courseRatingsCacheUrl(requestUrl: string) {
  return new URL('/api/courses/ratings?v=1', requestUrl).href;
}

// Recompute one course's summary from published, non-withdrawn reviews.
// Safe and idempotent inside the same db.batch() as the review mutation.
export function syncCourseRatingStatements(db: D1Database, courseId: number) {
  return [
    db
      .prepare(
        `INSERT INTO course_rating_summaries (course_id, review_count, rating_sum)
        SELECT course_id, count(*), sum(rating)
        FROM course_reviews
        WHERE course_id = ? AND status = 'published' AND withdrawn_at IS NULL
        GROUP BY course_id
        HAVING count(*) > 0
        ON CONFLICT(course_id) DO UPDATE SET
          review_count = excluded.review_count,
          rating_sum = excluded.rating_sum`,
      )
      .bind(courseId),
    db
      .prepare(
        `DELETE FROM course_rating_summaries
        WHERE course_id = ?
          AND NOT EXISTS (
            SELECT 1 FROM course_reviews
            WHERE course_id = ? AND status = 'published' AND withdrawn_at IS NULL
          )`,
      )
      .bind(courseId, courseId),
  ];
}

// Same recomputation when only the review UUID is known (used by moderation).
export function syncCourseRatingByReviewStatements(db: D1Database, reviewId: string) {
  return [
    db
      .prepare(
        `INSERT INTO course_rating_summaries (course_id, review_count, rating_sum)
        SELECT r.course_id, count(*), sum(r.rating)
        FROM course_reviews r
        WHERE r.course_id = (SELECT course_id FROM course_reviews WHERE id = ?)
          AND r.status = 'published' AND r.withdrawn_at IS NULL
        GROUP BY r.course_id
        HAVING count(*) > 0
        ON CONFLICT(course_id) DO UPDATE SET
          review_count = excluded.review_count,
          rating_sum = excluded.rating_sum`,
      )
      .bind(reviewId),
    db
      .prepare(
        `DELETE FROM course_rating_summaries
        WHERE course_id = (SELECT course_id FROM course_reviews WHERE id = ?)
          AND NOT EXISTS (
            SELECT 1 FROM course_reviews r
            WHERE r.course_id = course_rating_summaries.course_id
              AND r.status = 'published' AND r.withdrawn_at IS NULL
          )`,
      )
      .bind(reviewId),
  ];
}
