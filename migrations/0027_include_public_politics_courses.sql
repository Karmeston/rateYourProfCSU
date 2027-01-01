-- Re-include the 12 active 2025/2026 CSU public ideological & politics courses
-- while keeping obsolete historical codes and placeholder rows (思政课4 / 思政课6 / 思想政治理论综合课) unlisted.
-- Preserves original seed IDs 5, 8, 9 and stays a safe no-op on empty test databases.

UPDATE courses
SET code = '210502T10', department = '马克思主义学院', is_listed = 1
WHERE id = 5 AND code IS NULL AND name = '形势与政策';

UPDATE courses
SET code = '210803T10', department = '马克思主义学院', is_listed = 1
WHERE id = 8 AND code IS NULL AND name = '改革开放史';

UPDATE courses
SET code = '210402T10', department = '马克思主义学院', is_listed = 1
WHERE id = 9 AND code IS NULL AND name = '毛泽东思想和中国特色社会主义理论体系概论';

INSERT INTO courses (id, code, name, department, category, is_listed)
SELECT 12632, '210601T10', '习近平新时代中国特色社会主义思想概论', '马克思主义学院', NULL, 1
WHERE EXISTS (SELECT 1 FROM courses WHERE id = 9 AND code = '210402T10')
  AND NOT EXISTS (SELECT 1 FROM courses WHERE code = '210601T10');

INSERT INTO courses (id, code, name, department, category, is_listed)
SELECT 12633, '210303T10', '马克思主义基本原理', '马克思主义学院', NULL, 1
WHERE EXISTS (SELECT 1 FROM courses WHERE id = 9 AND code = '210402T10')
  AND NOT EXISTS (SELECT 1 FROM courses WHERE code = '210303T10');

INSERT INTO courses (id, code, name, department, category, is_listed)
SELECT 12634, '210202T10', '中国近现代史纲要', '马克思主义学院', NULL, 1
WHERE EXISTS (SELECT 1 FROM courses WHERE id = 9 AND code = '210402T10')
  AND NOT EXISTS (SELECT 1 FROM courses WHERE code = '210202T10');

INSERT INTO courses (id, code, name, department, category, is_listed)
SELECT 12635, '210103T10', '思想道德与法治', '马克思主义学院', NULL, 1
WHERE EXISTS (SELECT 1 FROM courses WHERE id = 9 AND code = '210402T10')
  AND NOT EXISTS (SELECT 1 FROM courses WHERE code = '210103T10');

INSERT INTO courses (id, code, name, department, category, is_listed)
SELECT 12636, '210801T10', '中国共产党的历史', '马克思主义学院', NULL, 1
WHERE EXISTS (SELECT 1 FROM courses WHERE id = 9 AND code = '210402T10')
  AND NOT EXISTS (SELECT 1 FROM courses WHERE code = '210801T10');

INSERT INTO courses (id, code, name, department, category, is_listed)
SELECT 12637, '210802T10', '新中国史', '马克思主义学院', NULL, 1
WHERE EXISTS (SELECT 1 FROM courses WHERE id = 9 AND code = '210402T10')
  AND NOT EXISTS (SELECT 1 FROM courses WHERE code = '210802T10');

INSERT INTO courses (id, code, name, department, category, is_listed)
SELECT 12638, '210804T10', '社会主义发展史', '马克思主义学院', NULL, 1
WHERE EXISTS (SELECT 1 FROM courses WHERE id = 9 AND code = '210402T10')
  AND NOT EXISTS (SELECT 1 FROM courses WHERE code = '210804T10');

INSERT INTO courses (id, code, name, department, category, is_listed)
SELECT 12639, '160010Z10', '习近平经济思想概论', '商学院', 'major', 1
WHERE EXISTS (SELECT 1 FROM courses WHERE id = 9 AND code = '210402T10')
  AND NOT EXISTS (SELECT 1 FROM courses WHERE code = '160010Z10');

INSERT INTO courses (id, code, name, department, category, is_listed)
SELECT 12640, '200122Z10', '习近平法治思想概论', '法学院', 'major', 1
WHERE EXISTS (SELECT 1 FROM courses WHERE id = 9 AND code = '210402T10')
  AND NOT EXISTS (SELECT 1 FROM courses WHERE code = '200122Z10');
