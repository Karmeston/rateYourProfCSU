import { Hono } from 'hono';
import { readBody } from './request-body.ts';
import interactions from './review-interactions.ts';
import { checkWriteRequest, limitWrite, type AppEnv } from './visitor.ts';
import { reviewTargets } from './review-targets.ts';
import { isResourceId, isUuid } from './validation.ts';
import { contextInput, dimensionsInput, objectInput, textInput } from './community-input.ts';
import type { OwnReview } from '../shared/community.ts';
import queries from './review-queries.ts';
import { fromDbRecommended, toDbRecommended, type OwnReviewRow } from './review-rows.ts';
import { syncCourseRatingStatements } from './course-ratings.ts';

const reviews = new Hono<AppEnv>();
const reviewWriteFields = [
  'rating',
  'body',
  'term',
  'teacherName',
  'grading',
  'difficulty',
  'workload',
  'recommended',
];
reviews.route('/', queries);

for (const { kind, reviews: table, foreignKey } of reviewTargets) {
  const visibility = kind === 'courses' ? ' AND is_listed = 1' : '';
  reviews.post(`/${kind}/:id/reviews`, async (c) => {
    const rejected = checkWriteRequest(c);
    if (rejected) return rejected;
    const rawId = c.req.param('id');
    if (!isResourceId(rawId) || Object.keys(c.req.queries()).length)
      return c.json({ error: '查询参数不合法' }, 400);
    const input = await readBody(c.req.raw);
    if ('error' in input) return c.json({ error: input.error }, input.status);
    const value = input.value;
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return c.json({ error: '评价格式不正确' }, 400);
    const data = value as Record<string, unknown>;
    if (
      Object.keys(data).some((key) => !['id', ...reviewWriteFields].includes(key)) ||
      !isUuid(data.id) ||
      typeof data.rating !== 'number' ||
      !Number.isInteger(data.rating) ||
      data.rating < 1 ||
      data.rating > 5 ||
      typeof data.body !== 'string' ||
      !data.body.trim() ||
      data.body.length > 2000 ||
      data.body.includes('\0')
    ) {
      return c.json({ error: '请选择 1–5 星，并填写 1–2000 字的评论' }, 400);
    }
    const context = contextInput(data);
    if (!context) return c.json({ error: '学期或任课教师格式不正确' }, 400);
    const dimensions = dimensionsInput(data);
    if (!dimensions) return c.json({ error: '评分维度格式不正确' }, 400);
    const id = Number(rawId);
    const body = data.body.trim();
    const target = await c.env.DB.prepare(`SELECT id FROM ${kind} WHERE id = ?${visibility}`)
      .bind(id)
      .first();
    if (!target) return c.json({ error: '评价对象不存在' }, 404);
    const limited = await limitWrite(c, 'publish');
    if (limited) return limited;
    const dbRecommended = toDbRecommended(dimensions.recommended);
    // Both the request ID and visitor/target unique index make concurrent retries safe.
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO ${table} (id, ${foreignKey}, rating, body, visitor_id, term, teacher_name, grading, difficulty, workload, recommended, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published') ON CONFLICT DO NOTHING`,
      ).bind(
        data.id,
        id,
        data.rating,
        body,
        c.get('visitorId')!,
        context.term,
        context.teacherName,
        dimensions.grading,
        dimensions.difficulty,
        dimensions.workload,
        dbRecommended,
      ),
      ...(kind === 'courses' ? syncCourseRatingStatements(c.env.DB, id) : []),
    ]);
    const stored = await c.env.DB.prepare(
      `SELECT ${foreignKey} AS target_id, rating, body, visitor_id, term, teacher_name,
        grading, difficulty, workload, recommended FROM ${table} WHERE id = ?`,
    )
      .bind(data.id)
      .first<{
        target_id: number;
        rating: number;
        body: string;
        visitor_id: string;
        term: string | null;
        teacher_name: string | null;
        grading: number | null;
        difficulty: number | null;
        workload: number | null;
        recommended: number | null;
      }>();
    if (!stored)
      return c.json(
        { code: 'REVIEW_EXISTS', error: '你已评价过此课程，请刷新后修改或重新发布自己的评价。' },
        409,
      );
    if (
      stored.target_id !== id ||
      stored.visitor_id !== c.get('visitorId') ||
      stored.rating !== data.rating ||
      stored.body !== body ||
      stored.term !== context.term ||
      stored.teacher_name !== context.teacherName ||
      stored.grading !== dimensions.grading ||
      stored.difficulty !== dimensions.difficulty ||
      stored.workload !== dimensions.workload ||
      stored.recommended !== dbRecommended
    )
      return c.json({ error: '提交编号冲突，请刷新后查看自己的评价。' }, 409);
    return c.json({ received: true }, 202);
  });

  for (const method of ['PUT', 'DELETE'] as const) {
    reviews.on(method, `/${kind}/:id/reviews/:reviewId`, async (c) => {
      const rejected = checkWriteRequest(c);
      if (rejected) return rejected;
      if (
        !isResourceId(c.req.param('id')) ||
        !isUuid(c.req.param('reviewId')) ||
        Object.keys(c.req.queries()).length
      )
        return c.json({ error: '参数不合法' }, 400);
      const input = await readBody(c.req.raw);
      if ('error' in input) return c.json({ error: input.error }, input.status);
      const data = objectInput(input.value);
      const context = data && contextInput(data);
      const dimensions = data && dimensionsInput(data);
      if (
        !data ||
        !Number.isSafeInteger(data.revision) ||
        (data.revision as number) < 0 ||
        Object.keys(data).some(
          (key) => !(method === 'DELETE' ? ['revision'] : ['revision', ...reviewWriteFields]).includes(key),
        ) ||
        (method === 'PUT' &&
          (!context ||
            !dimensions ||
            !Number.isInteger(data.rating) ||
            (data.rating as number) < 1 ||
            (data.rating as number) > 5 ||
            !textInput(data.body, 2000)))
      )
        return c.json({ error: '评价格式或版本不正确' }, 400);
      const limited = await limitWrite(c, 'publish');
      if (limited) return limited;
      const id = Number(c.req.param('id'));
      const target = await c.env.DB.prepare(`SELECT id FROM ${kind} WHERE id=?${visibility}`)
        .bind(id)
        .first();
      if (!target) return c.json({ error: '评价对象不存在' }, 404);
      const currentRow = await c.env.DB.prepare(
        `SELECT id,rating,body,status,revision,withdrawn_at,term,teacher_name AS teacherName,
        grading,difficulty,workload,recommended
        FROM ${table} WHERE id=? AND ${foreignKey}=? AND visitor_id=?`,
      )
        .bind(c.req.param('reviewId'), id, c.get('visitorId')!)
        .first<OwnReviewRow>();
      if (!currentRow) return c.json({ error: '无法操作此评价' }, 404);
      const current: OwnReview = {
        ...currentRow,
        recommended: fromDbRecommended(currentRow.recommended),
      };
      const sameContent =
        current.rating === data.rating &&
        current.body === (typeof data.body === 'string' ? data.body.trim() : '') &&
        current.term === context?.term &&
        current.teacherName === context?.teacherName &&
        current.grading === dimensions?.grading &&
        current.difficulty === dimensions?.difficulty &&
        current.workload === dimensions?.workload &&
        current.recommended === dimensions?.recommended;
      if (current.revision !== data.revision) {
        if (
          current.revision === Number(data.revision) + 1 &&
          (method === 'DELETE' ? current.withdrawn_at : sameContent && !current.withdrawn_at)
        )
          return c.json({ received: true, revision: current.revision, status: current.status });
        return c.json({ error: '评价已发生变化，请刷新后再操作。' }, 409);
      }
      const mutation =
        method === 'DELETE'
          ? c.env.DB.prepare(
              `UPDATE ${table} SET withdrawn_at=coalesce(withdrawn_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          revision=revision+1 WHERE id=? AND visitor_id=? AND revision=?`,
            ).bind(current.id, c.get('visitorId')!, data.revision)
          : c.env.DB.prepare(
              `UPDATE ${table} SET rating=?,body=?,term=?,teacher_name=?,
          grading=?,difficulty=?,workload=?,recommended=?,withdrawn_at=NULL,
          status=CASE WHEN status='rejected' THEN 'pending' ELSE status END,
          updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),revision=revision+1 WHERE id=? AND visitor_id=? AND revision=?`,
            ).bind(
              data.rating,
              (data.body as string).trim(),
              context!.term,
              context!.teacherName,
              dimensions!.grading,
              dimensions!.difficulty,
              dimensions!.workload,
              toDbRecommended(dimensions!.recommended),
              current.id,
              c.get('visitorId')!,
              data.revision,
            );
      const [result] = await c.env.DB.batch([
        mutation,
        ...(kind === 'courses' ? syncCourseRatingStatements(c.env.DB, id) : []),
      ]);
      if (!result.meta.changes) return c.json({ error: '评价已发生变化，请刷新后再操作。' }, 409);
      return c.json({
        received: true,
        revision: current.revision + 1,
        status: method === 'PUT' && current.status === 'rejected' ? 'pending' : current.status,
      });
    });
  }
}

reviews.route('/', interactions);
export default reviews;
