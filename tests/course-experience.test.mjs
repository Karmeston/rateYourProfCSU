import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { getPlatformProxy } from 'wrangler';
import app from '../src/index.ts';
import { migrate } from './helpers/database.mjs';
import { syncCourseRatingStatements } from '../src/course-ratings.ts';
import { catalogHref, parseRoute } from '../web/routing.ts';
import { readDraft } from '../web/review-draft.ts';

test('D1 日额度耗尽返回明确的不可缓存错误及重试时间', async () => {
  const DB = {
    prepare() {
      throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit");
    },
  };
  const response = await app.request('/api/courses/facets', {}, { DB });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const seconds = Number(response.headers.get('Retry-After'));
  assert.ok(seconds > 0 && seconds <= 86400);
  assert.equal((await response.json()).code, 'D1_DAILY_LIMIT');
});

test('课程发现与评价筛选（独立临时 D1）', async (t) => {
  const platform = await getPlatformProxy({ persist: false });
  t.after(() => platform.dispose());
  const { DB } = platform.env;
  await migrate(DB);
  for (const [id, name, code, department, category, listed] of [
    [1, '数学分析', 'MATH-101', '数学学院', 'major', 1],
    [2, '艺术导论', 'ART-102', '艺术学院', 'elective', 1],
    [3, '高等代数（Python）', 'MATH-103', '数学学院', 'major', 1],
    [4, '退出目录', 'OLD-104', '隐藏学院', 'elective', 0],
  ])
    await DB.prepare(
      'INSERT INTO courses (id, name, code, department, category, is_listed) VALUES (?, ?, ?, ?, ?, ?)',
    )
      .bind(id, name, code, department, category, listed)
      .run();
  for (const [id, course, rating, status, date] of [
    ['a', 1, 3, 'published', '2026-10-01T00:00:00.000Z'],
    ['b', 1, 5, 'published', '2026-10-02T00:00:00.000Z'],
    ['c', 2, 5, 'published', '2026-10-03T00:00:00.000Z'],
    ['d', 1, 1, 'pending', '2026-10-04T00:00:00.000Z'],
    ['e', 4, 5, 'published', '2026-10-05T00:00:00.000Z'],
  ])
    await DB.prepare(
      'INSERT INTO course_reviews (id, course_id, rating, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
      .bind(id, course, rating, '测试课堂体验', status, date)
      .run();
  await DB.batch([1, 2, 3, 4].flatMap((courseId) => syncCourseRatingStatements(DB, courseId)));
  const request = (path) => app.request(path, {}, platform.env);
  const get = async (path) => {
    const response = await request(path);
    assert.equal(response.status, 200);
    return response.json();
  };

  await t.test('名称/代码搜索、学院与类型可以组合；总数独立于分页', async () => {
    const query = new URLSearchParams({
      q: 'math-',
      department: '数学学院',
      category: 'major',
      limit: '1',
      sort: 'reviews',
    });
    const first = await get(`/api/courses?${query}`);
    assert.equal(first.total, 2);
    assert.equal(first.hasMore, true);
    assert.deepEqual(
      first.courses.map((course) => course.id),
      [1],
    );
    query.set('offset', '1');
    const second = await get(`/api/courses?${query}`);
    assert.equal(second.total, 2);
    assert.equal(second.hasMore, false);
    assert.deepEqual(
      second.courses.map((course) => course.id),
      [3],
    );
    assert.deepEqual(first.facets.departments, [
      { name: '数学学院', count: 2 },
      { name: '艺术学院', count: 1 },
    ]);
    assert.deepEqual(first.stats, { courseCount: 3, reviewCount: 3, reviewedCourseCount: 2 });
    query.set('department', '艺术学院');
    assert.equal((await get(`/api/courses?${query}`)).total, 0);
    assert.deepEqual(
      (await get('/api/courses?q=python')).courses.map((course) => course.id),
      [3],
    );
  });

  await t.test('排序使用公开评价，并把无评分课程放在评分列表末尾', async () => {
    assert.deepEqual((await get('/api/courses/ratings')).ratings, [[1, 4, 2], [2, 5, 1]]);
    assert.equal((await request('/api/courses/ratings?limit=1')).status, 400);
    assert.deepEqual(
      (await get('/api/courses?sort=rating')).courses.map((course) => course.id),
      [2, 1, 3],
    );
    assert.deepEqual(
      (await get('/api/courses?sort=reviews')).courses.map((course) => course.id),
      [1, 2, 3],
    );
    const page = await get('/api/courses?sort=name');
    assert.equal(page.courses.length, 3);
    assert.equal(page.courses.find((course) => course.id === 1).average, 4);
    assert.equal(page.courses.find((course) => course.id === 3).average, null);
  });

  await t.test('筛选翻页只读取结果，不重复加载全站专业、学院和评价统计', async () => {
    const facets = await get('/api/courses/facets');
    assert.deepEqual(facets.departments, [
      { name: '数学学院', count: 2 },
      { name: '艺术学院', count: 1 },
    ]);
    // No classified elective yet: the filter has no type to offer.
    assert.deepEqual(facets.electiveTypes, []);
    const fact = 'INSERT INTO elective_course_facts (course_id, elective_type, source_url, source_label, source_locator) VALUES (?, ?, ?, ?, ?)';
    await DB.batch([
      DB.prepare(fact).bind(2, 'arts_sports', 'https://example.edu/a', '名单', '第1行'),
      DB.prepare(fact).bind(4, 'humanities', 'https://example.edu/b', '名单', '第2行'),
    ]);
    // Unlisted courses do not add options.
    assert.deepEqual((await get('/api/courses/facets')).electiveTypes, ['arts_sports']);
    await DB.prepare('DELETE FROM elective_course_facts').run();
    const db = {
      batch: (statements) => DB.batch(statements),
      prepare(sql) {
        assert.doesNotMatch(sql, /GROUP BY department|AS reviewedCourseCount|AS name, p.source_year/);
        return DB.prepare(sql);
      },
    };
    const response = await app.request('/api/courses?view=results&category=major&limit=1&offset=1', {}, { DB: db });
    assert.equal(response.status, 200);
    const page = await response.json();
    assert.equal(page.total, 2);
    assert.equal(page.courses[0].id, 3);
    assert.ok(!Object.hasOwn(page, 'facets') && !Object.hasOwn(page, 'stats'));
    const home = await app.request('/api/courses?view=results&limit=1', {}, { DB: db });
    assert.equal(home.status, 200);
    assert.equal((await home.json()).total, 3);
  });

  await t.test('关键词搜索返回准确总数，缓存复用不混淆筛选，详情可略过材料', async (t) => {
    const store = new Map();
    const original = Object.getOwnPropertyDescriptor(globalThis, 'caches');
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { default: {
        match: async (key) => store.get(key)?.clone(),
        put: async (key, response) => store.set(key, response.clone()),
      } },
    });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, 'caches', original);
      else delete globalThis.caches;
    });

    const page = await get('/api/courses?view=results&q=MATH-&limit=1');
    assert.equal(page.total, 2);
    assert.equal(page.courses[0].id, 1);
    assert.ok(!Object.hasOwn(page.courses[0], 'matchedCount'));
    const offline = { DB: { prepare() { throw new Error('Unexpected database access'); } } };
    const same = await app.request('/api/courses?limit=1&q=MATH-&view=results', {}, offline);
    assert.equal(same.status, 200);
    assert.deepEqual(await same.json(), page);
    const beyond = await get('/api/courses?view=results&q=MATH-&offset=100');
    assert.equal(beyond.total, 2);
    assert.deepEqual(beyond.courses, []);
    const other = await get('/api/courses?view=results&q=ART-');
    assert.equal(other.courses[0].id, 2);
    assert.ok(!Object.hasOwn((await get('/api/courses/1?view=page')).course, 'materials'));
    assert.ok(Array.isArray((await get('/api/courses/1')).course.materials));
  });

  await t.test('搜索和学院筛选不能重新显示隐藏课程', async () => {
    for (const query of ['q=退出目录', 'q=OLD-104', 'department=隐藏学院']) {
      const page = await get(`/api/courses?${query}`);
      assert.equal(page.total, 0);
      assert.deepEqual(page.courses, []);
    }
  });

  await t.test('拒绝任意排序 SQL、重复参数、未知参数及学院输入', async () => {
    for (const query of [
      'sort=average%20DESC',
      'sort=__proto__',
      'sort=rating&sort=name',
      'department=',
      'department=%00',
      'department=a&department=b',
      'ids=1,2',
    ]) {
      assert.equal((await request(`/api/courses?${query}`)).status, 400, query);
    }
  });

  await t.test('星级筛选只筛列表；总分、星级分布不随筛选变化', async () => {
    const all = await get('/api/courses/1/reviews');
    const filtered = await get('/api/courses/1/reviews?rating=3');
    assert.deepEqual(filtered.summary, all.summary);
    assert.equal(filtered.total, 1);
    assert.deepEqual(
      filtered.reviews.map((review) => review.id),
      ['a'],
    );
    const empty = await get('/api/courses/1/reviews?rating=1');
    assert.equal(empty.total, 0);
    assert.deepEqual(empty.reviews, []);
    assert.deepEqual(empty.summary, all.summary);
  });

  await t.test('赞同排序由投票决定，平票保持确定的时间与 ID 顺序', async () => {
    await DB.prepare(
      'INSERT INTO course_review_votes (review_id, voter_id, value) VALUES (?, ?, ?)',
    )
      .bind('a', randomUUID(), 1)
      .run();
    assert.deepEqual(
      (await get('/api/courses/1/reviews?sort=latest')).reviews.map((review) => review.id),
      ['b', 'a'],
    );
    assert.deepEqual(
      (await get('/api/courses/1/reviews?sort=helpful')).reviews.map((review) => review.id),
      ['a', 'b'],
    );
    for (const query of [
      'rating=0',
      'rating=6',
      'rating=',
      'rating=3&rating=5',
      'sort=likes',
      'sort=helpful&sort=latest',
    ])
      assert.equal((await request(`/api/courses/1/reviews?${query}`)).status, 400);
  });
});

test('返回课程列表保留搜索、学院、排序和页码；非法返回地址不会成为链接', () => {
  const route = parseRoute(
    '#/courses?q=数学&category=major&department=数学学院&sort=reviews&offset=20',
  );
  assert.equal(route.page, 'catalog');
  const changed = parseRoute(catalogHref(route, { category: '', offset: 0 }));
  assert.equal(changed.page, 'catalog');
  assert.equal(changed.q, '数学');
  assert.equal(changed.department, '数学学院');
  assert.equal(changed.sort, 'reviews');
  assert.equal(changed.offset, 0);
  const from = catalogHref(route);
  assert.equal(parseRoute(`#/courses/1?from=${encodeURIComponent(from)}`).from, from);
  for (const from of [
    'https://example.com',
    '#/guide',
    '#/feedback',
    '#/courses/2',
    '#/courses?sort=bad',
    '#/saved',
  ])
    assert.equal(parseRoute(`#/courses/1?from=${encodeURIComponent(from)}`).from, '#/');
  assert.equal(parseRoute('#/feedback').page, 'feedback');
  assert.equal(parseRoute('#/guide').page, 'feedback');
  for (const hash of [
    '#/courses?sort=bad',
    '#/courses?q=a&q=b',
    '#/courses/0',
    '#/courses?offset=100001',
  ])
    assert.equal(parseRoute(hash).page, 'not-found');
  assert.equal(parseRoute('#/teachers/1').page, 'catalog');
  assert.equal(parseRoute('#/saved?q=数学').page, 'catalog');
});

test('评价草稿恢复同一提交 ID，拒绝损坏或超出服务端限制的草稿', () => {
  const draft = { id: randomUUID(), rating: 4, body: '未提交的课堂体验' };
  assert.deepEqual(readDraft(JSON.stringify(draft)), draft);
  assert.deepEqual(readDraft(JSON.stringify({ ...draft, unrelated: '不应提交的额外字段' })), draft);
  const rich = { ...draft, grading: 5, difficulty: 3, workload: 2, recommended: true };
  assert.deepEqual(readDraft(JSON.stringify(rich)), rich);
  assert.equal(readDraft('broken'), null);
  assert.equal(readDraft(JSON.stringify({ ...draft, rating: 6 })), null);
  assert.equal(readDraft(JSON.stringify({ ...draft, grading: 0 })), null);
  assert.equal(readDraft(JSON.stringify({ ...draft, difficulty: 6 })), null);
  assert.equal(readDraft(JSON.stringify({ ...draft, workload: 2.5 })), null);
  assert.equal(readDraft(JSON.stringify({ ...draft, recommended: 1 })), null);
  assert.equal(readDraft(JSON.stringify({ ...draft, body: 'a'.repeat(2001) })), null);
  assert.equal(readDraft(JSON.stringify({ ...draft, id: 'invalid' })), null);
});
