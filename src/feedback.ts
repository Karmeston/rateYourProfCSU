import { Hono } from 'hono';
import { readBody } from './request-body.ts';
import { objectInput, textInput } from './community-input.ts';
import { isUuid } from './validation.ts';
import { checkWriteRequest, limitWrite, readVisitor, requireVisitor, type AppEnv } from './visitor.ts';

const feedback = new Hono<AppEnv>();

feedback.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.set('visitorId', await readVisitor(c));
  await next();
});

feedback.post('/', async (c) => {
  const rejected = checkWriteRequest(c) ?? requireVisitor(c);
  if (rejected) return rejected;
  if (Object.keys(c.req.queries()).length) return c.json({ error: '参数不合法' }, 400);
  const input = await readBody(c.req.raw);
  if ('error' in input) return c.json({ error: input.error }, input.status);
  const data = objectInput(input.value);
  const rawTarget = data?.target ?? null;
  const target =
    rawTarget === null || (typeof rawTarget === 'string' && !rawTarget.trim())
      ? null
      : textInput(rawTarget, 120)
        ? (rawTarget as string).trim()
        : false;
  if (
    !data ||
    Object.keys(data).some((key) => !['id', 'target', 'body'].includes(key)) ||
    !isUuid(data.id) ||
    target === false ||
    !textInput(data.body, 2000)
  )
    return c.json({ error: '请填写 1–2000 字的反馈内容；相关课程或页面最多 120 字。' }, 400);
  const limited = await limitWrite(c, 'publish');
  if (limited) return limited;
  const body = (data.body as string).trim();
  const visitorId = c.get('visitorId')!;
  await c.env.DB.prepare(
    `INSERT INTO site_feedback (id, visitor_id, target, body)
    VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
  )
    .bind(data.id, visitorId, target, body)
    .run();
  const stored = await c.env.DB.prepare(
    'SELECT visitor_id, target, body FROM site_feedback WHERE id = ?',
  )
    .bind(data.id)
    .first<{ visitor_id: string; target: string | null; body: string }>();
  if (!stored || stored.visitor_id !== visitorId || stored.target !== target || stored.body !== body)
    return c.json({ error: '提交编号冲突，请刷新后重新提交。' }, 409);
  return c.json({ received: true }, 202);
});

export default feedback;
