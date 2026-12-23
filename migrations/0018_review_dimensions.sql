-- Optional structured review dimensions for courses and teachers.
-- Existing rows keep NULL values and remain fully compatible.
ALTER TABLE course_reviews ADD COLUMN grading INTEGER CHECK (grading IS NULL OR grading BETWEEN 1 AND 5);
ALTER TABLE course_reviews ADD COLUMN difficulty INTEGER CHECK (difficulty IS NULL OR difficulty BETWEEN 1 AND 5);
ALTER TABLE course_reviews ADD COLUMN workload INTEGER CHECK (workload IS NULL OR workload BETWEEN 1 AND 5);
ALTER TABLE course_reviews ADD COLUMN recommended INTEGER CHECK (recommended IS NULL OR recommended IN (0, 1));

ALTER TABLE teacher_reviews ADD COLUMN grading INTEGER CHECK (grading IS NULL OR grading BETWEEN 1 AND 5);
ALTER TABLE teacher_reviews ADD COLUMN difficulty INTEGER CHECK (difficulty IS NULL OR difficulty BETWEEN 1 AND 5);
ALTER TABLE teacher_reviews ADD COLUMN workload INTEGER CHECK (workload IS NULL OR workload BETWEEN 1 AND 5);
ALTER TABLE teacher_reviews ADD COLUMN recommended INTEGER CHECK (recommended IS NULL OR recommended IN (0, 1));
