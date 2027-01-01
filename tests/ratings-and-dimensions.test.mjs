import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { getPlatformProxy } from 'wrangler';
import app from '../src/index.ts';
import { meterDatabase } from '../src/read-meter.ts';
import { moderate } from '../src/moderation.ts';
import { contentItem, contentPage } from '../src/admin-content.ts';
import { migrate, migrationStatements } from './helpers/database.mjs';
import { issueCookie, visitorEnv } from './helpers/visitor.mjs';

const migrationsDir = new URL('../migrations/', import.meta.url);

async function applyMigrationsUpTo(db, maxPrefix) {
  for (const name of readdirSync(migrationsDir).filter((file) => file.endsWith('.sql')).sort()) {
    if (name > maxPrefix) continue;
    const source = readFileSync(new URL(name, migrationsDir), 'utf8');
    for (const statement of migrationStatements(source)) {
      await db.prepare(statement).run();
    }
  }
}

test('评分汇总表（P7）与多维度评价（P8）全链路验证（临时 D1）', async (t) => {
  const platform = await getPlatformProxy({ persist: false });
  t.after(() => platform.dispose());
  const { DB } = platform.env;

  // Apply migrations up to 0016 first so we can verify 0017 backfills existing reviews accurately.
  await applyMigrationsUpTo(DB, '0016_');
  const seedCourses = [];
  for (let id = 1; id <= 80; id++) {
    seedCourses.push(
      DB.prepare('INSERT INTO courses (id, name, department, is_listed) VALUES (?, ?, ?, ?)')
        .bind(id, `课程${id}`, '测试学院', id === 80 ? 0 : 1),
    );
  }
  seedCourses.push(
    DB.prepare('INSERT INTO teachers (id, name, department) VALUES (1, ?, ?)').bind('测试教师', '测试学院'),
  );
  await DB.batch(seedCourses);

  // Pre-existing legacy reviews before 0017/0018.
  const legacyPublished = randomUUID();
  const legacyPending = randomUUID();
  const legacyWithdrawn = randomUUID();
  const legacyHiddenCourse = randomUUID();
  await DB.batch([
    DB.prepare("INSERT INTO course_reviews (id,course_id,rating,body,status) VALUES (?,1,4,'旧公开评价','published')").bind(legacyPublished),
    DB.prepare("INSERT INTO course_reviews (id,course_id,rating,body,status) VALUES (?,1,1,'旧待审评价','pending')").bind(legacyPending),
    DB.prepare("INSERT INTO course_reviews (id,course_id,rating,body,status,withdrawn_at) VALUES (?,1,1,'旧撤回评价','published','2026-10-01T00:00:00.000Z')").bind(legacyWithdrawn),
    DB.prepare("INSERT INTO course_reviews (id,course_id,rating,body,status) VALUES (?,80,5,'隐藏课程评价','published')").bind(legacyHiddenCourse),
  ]);

  // Apply 0017 and 0018 migrations.
  for (const name of ['0017_course_rating_summaries.sql', '0018_review_dimensions.sql', '0023_review_cache_versions.sql']) {
    const source = readFileSync(new URL(name, migrationsDir), 'utf8');
    for (const statement of migrationStatements(source)) {
      await DB.prepare(statement).run();
    }
  }

  const env = visitorEnv(platform);
  const cookieA = await issueCookie(env);
  const cookieB = await issueCookie(env);
  const asVisitor = (cookie) => (path, init = {}) =>
    app.request(path, { ...init, headers: { Cookie: cookie, ...init.headers } }, env);
  const visitorA = asVisitor(cookieA);
  const visitorB = asVisitor(cookieB);
  const getJson = async (path, req = (p) => app.request(p, {}, env)) => {
    const res = await req(path);
    assert.equal(res.status, 200);
    return res.json();
  };

  await t.test('迁移 0017 准确回填存量评分，/api/courses/ratings 仅读取有评价课程且过滤隐藏课程', async () => {
    let rowsRead = 0;
    const meteredEnv = { ...env, DB: meterDatabase(DB, (rows) => { rowsRead += rows; }) };
    const response = await app.request('/api/courses/ratings', {}, meteredEnv);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const data = await response.json();
    assert.deepEqual(data.ratings, [[1, 4, 1]]);
    // 80 courses in DB, but summary table only has 2 rows (course 1 & unlisted course 80).
    assert.ok(rowsRead < 20, `expected low row reads from summary table, got ${rowsRead}`);
  });

  await t.test('存量评价维度为 null，summary.dimensions 计数为 0', async () => {
    const page = await getJson('/api/courses/1/reviews');
    assert.equal(page.reviews.length, 1);
    assert.equal(page.reviews[0].grading, null);
    assert.equal(page.reviews[0].difficulty, null);
    assert.equal(page.reviews[0].workload, null);
    assert.equal(page.reviews[0].recommended, null);
    assert.deepEqual(page.summary.dimensions, {
      grading: { average: null, count: 0 },
      difficulty: { average: null, count: 0 },
      workload: { average: null, count: 0 },
      recommended: { rate: null, yes: 0, count: 0 },
    });
  });

  const reviewA = randomUUID();
  const reviewB = randomUUID();

  await t.test('提交多维度评价同步更新汇总表与维度统计，幂等重试检查包含维度', async () => {
    const payloadA = {
      id: reviewA,
      rating: 5,
      body: '讲解扎实，给分友好。',
      term: '2025-1',
      teacherName: '张老师',
      grading: 5,
      difficulty: 3,
      workload: 2,
      recommended: true,
    };
    const postedA = await visitorA('/api/courses/2/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadA),
    });
    assert.equal(postedA.status, 202);
    // Exact retry succeeds.
    assert.equal(
      (
        await visitorA('/api/courses/2/reviews', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payloadA),
        })
      ).status,
      202,
    );
    // Mutating any dimension on same ID returns 409.
    assert.equal(
      (
        await visitorA('/api/courses/2/reviews', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payloadA, grading: 4 }),
        })
      ).status,
      409,
    );
    // Second visitor submits partial dimensions (only grading & recommended: false).
    const postedB = await visitorB('/api/courses/2/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: reviewB,
        rating: 3,
        body: '作业稍微有点多。',
        grading: 3,
        recommended: false,
      }),
    });
    assert.equal(postedB.status, 202);

    assert.deepEqual((await getJson('/api/courses/ratings')).ratings, [
      [1, 4, 1],
      [2, 4, 2],
    ]);

    const page = await getJson('/api/courses/2/reviews', visitorA);
    assert.equal(page.summary.count, 2);
    assert.equal(page.summary.average, 4);
    assert.deepEqual(page.summary.dimensions, {
      grading: { average: 4, count: 2 },
      difficulty: { average: 3, count: 1 },
      workload: { average: 2, count: 1 },
      recommended: { rate: 0.5, yes: 1, count: 2 },
    });
    assert.equal(page.myReview.grading, 5);
    assert.equal(page.myReview.difficulty, 3);
    assert.equal(page.myReview.workload, 2);
    assert.equal(page.myReview.recommended, true);

    // Rating filter must not alter overall summary.dimensions.
    const filtered = await getJson('/api/courses/2/reviews?rating=5');
    assert.equal(filtered.total, 1);
    assert.deepEqual(filtered.summary.dimensions, page.summary.dimensions);

    // Admin content queue & single item include dimensions with boolean recommended.
    const adminQueue = await contentPage(DB, 'course_review', 'published', '', 0);
    const adminItemA = adminQueue.items.find((row) => row.id === reviewA);
    assert.equal(adminItemA.grading, 5);
    assert.equal(adminItemA.recommended, true);
    const singleB = await contentItem(DB, 'course_review', reviewB);
    assert.equal(singleB.grading, 3);
    assert.equal(singleB.difficulty, null);
    assert.equal(singleB.recommended, false);
  });

  await t.test('修改、撤回、重新提交与审核操作全部原子同步评分汇总表', async () => {
    // Visitor A updates rating 5 -> 1 and clears difficulty/recommended.
    const edit = {
      revision: 0,
      rating: 1,
      body: '重新评价后觉得一般。',
      grading: 2,
      difficulty: null,
      workload: 4,
      recommended: null,
    };
    const updated = await visitorA(`/api/courses/2/reviews/${reviewA}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(edit),
    });
    assert.equal(updated.status, 200);
    // Idempotent retry at revision 0 with same dimensions succeeds.
    assert.equal(
      (
        await visitorA(`/api/courses/2/reviews/${reviewA}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(edit),
        })
      ).status,
      200,
    );
    // Changing a dimension on stale revision returns 409.
    assert.equal(
      (
        await visitorA(`/api/courses/2/reviews/${reviewA}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...edit, workload: 5 }),
        })
      ).status,
      409,
    );
    assert.deepEqual((await getJson('/api/courses/ratings')).ratings, [
      [1, 4, 1],
      [2, 2, 2],
    ]);

    // Withdraw review A -> only review B (rating 3) remains.
    assert.equal(
      (
        await visitorA(`/api/courses/2/reviews/${reviewA}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ revision: 1 }),
        })
      ).status,
      200,
    );
    assert.deepEqual((await getJson('/api/courses/ratings')).ratings, [
      [1, 4, 1],
      [2, 3, 1],
    ]);

    // Moderator hides review B -> course 2 has 0 published reviews and disappears from summary table.
    await moderate(DB, {
      kind: 'course_review',
      id: reviewB,
      action: 'hide',
      revision: 0,
      reason: '测试隐藏同步汇总',
      actor: 'admin',
    });
    assert.deepEqual((await getJson('/api/courses/ratings')).ratings, [[1, 4, 1]]);
    assert.equal(
      await DB.prepare('SELECT count(*) AS n FROM course_rating_summaries WHERE course_id = 2').first('n'),
      0,
    );

    // Moderator restores review B (via CLI actor) -> course 2 reappears.
    await moderate(DB, {
      kind: 'course_review',
      id: reviewB,
      action: 'restore',
      revision: 1,
      reason: '测试恢复同步汇总',
      actor: 'cli',
    });
    assert.deepEqual((await getJson('/api/courses/ratings')).ratings, [
      [1, 4, 1],
      [2, 3, 1],
    ]);

    // Moderator approves legacy pending review on course 1 (rating 1) -> course 1 becomes avg (4+1)/2 = 2.5.
    await moderate(DB, {
      kind: 'course_review',
      id: legacyPending,
      action: 'approve',
      revision: 0,
      reason: '通过历史待审评价',
      actor: 'admin',
    });
    assert.deepEqual((await getJson('/api/courses/ratings')).ratings, [
      [1, 2.5, 2],
      [2, 3, 1],
    ]);

    // Hidden review edited by author turns pending and must not count in summary.
    await moderate(DB, {
      kind: 'course_review',
      id: reviewB,
      action: 'hide',
      revision: 2,
      reason: '再次隐藏',
      actor: 'admin',
    });
    const resubmitted = await visitorB(`/api/courses/2/reviews/${reviewB}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: 3, rating: 5, body: '修改后重新等待审核' }),
    });
    assert.equal(resubmitted.status, 200);
    assert.equal((await resubmitted.json()).status, 'pending');
    assert.deepEqual((await getJson('/api/courses/ratings')).ratings, [[1, 2.5, 2]]);
  });

  await t.test('拒绝非法维度参数，且教师评价同样支持多维度字段', async () => {
    const base = { id: randomUUID(), rating: 4, body: '测试维度校验' };
    for (const invalid of [
      { ...base, grading: 0 },
      { ...base, grading: 6 },
      { ...base, grading: 3.5 },
      { ...base, grading: '4' },
      { ...base, difficulty: -1 },
      { ...base, workload: 9 },
      { ...base, recommended: 1 },
      { ...base, recommended: 'true' },
    ]) {
      assert.equal(
        (
          await visitorA('/api/courses/3/reviews', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(invalid),
          })
        ).status,
        400,
      );
    }

    const teacherReview = randomUUID();
    const res = await visitorA('/api/teachers/1/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: teacherReview,
        rating: 5,
        body: '老师耐心负责。',
        grading: 5,
        difficulty: 2,
        workload: 2,
        recommended: true,
      }),
    });
    assert.equal(res.status, 202);
    const teacherPage = await getJson('/api/teachers/1/reviews');
    assert.equal(teacherPage.reviews[0].grading, 5);
    assert.equal(teacherPage.reviews[0].recommended, true);
    assert.equal(teacherPage.summary.dimensions.recommended.rate, 1);
  });

  await t.test('课程评价写入自动清除 /api/courses/ratings 缓存', async (t) => {
    const store = new Map();
    const original = Object.getOwnPropertyDescriptor(globalThis, 'caches');
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: {
        default: {
          match: async (key) => store.get(key)?.clone(),
          put: async (key, response) => void store.set(key, response.clone()),
          delete: async (key) => store.delete(key),
        },
      },
    });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, 'caches', original);
      else delete globalThis.caches;
    });
    await getJson('/api/courses/ratings');
    assert.equal(store.size, 1);
    const visitorC = asVisitor(await issueCookie(env));
    const posted = await visitorC('/api/courses/4/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: randomUUID(), rating: 5, body: '新评价清缓存' }),
    });
    assert.equal(posted.status, 202);
    const fresh = await getJson('/api/courses/ratings');
    assert.ok(fresh.ratings.some(([id, avg, count]) => id === 4 && avg === 5 && count === 1));
  });
});

test('Open Graph 分享元信息与封面图片完整（P9）', () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  for (const needle of [
    'property="og:type"',
    'property="og:title"',
    'property="og:description"',
    'property="og:image"',
    'og-card.png',
    'property="og:image:width" content="1200"',
    'property="og:image:height" content="630"',
    'name="twitter:card"',
  ]) {
    assert.ok(html.includes(needle), `missing ${needle} in web/index.html`);
  }
  const png = readFileSync(new URL('../web/public/og-card.png', import.meta.url));
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(png.length > 5000 && png.length < 300_000);
});

test('全量迁移 helper 可顺序执行到最新 0018', async (t) => {
  const platform = await getPlatformProxy({ persist: false });
  t.after(() => platform.dispose());
  await migrate(platform.env.DB);
  const cols = await platform.env.DB.prepare('PRAGMA table_info(course_reviews)').all();
  const names = new Set(cols.results.map((row) => row.name));
  for (const col of ['grading', 'difficulty', 'workload', 'recommended']) {
    assert.ok(names.has(col), `missing column ${col}`);
  }
  const summaryTable = await platform.env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='course_rating_summaries'",
  ).first();
  assert.equal(summaryTable?.name, 'course_rating_summaries');
});
