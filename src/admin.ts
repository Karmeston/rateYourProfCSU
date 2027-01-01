import { Hono } from 'hono';
import auth, { checkAdminWrite, readAdminAuth } from './admin-auth.ts';
import type { ModerationKind } from '../shared/admin.ts';
import type { AppEnv } from './visitor.ts';
import { readBody } from './request-body.ts';
import { objectInput, textInput } from './community-input.ts';
import { isUuid } from './validation.ts';
import { contentItem, contentPage, isModerationKind, statusesFor } from './admin-content.ts';
import { overview } from './admin-overview.ts';
import { moderate, ModerationError } from './moderation.ts';
import { readFileRecord } from './attachments/records.ts';
import { streamSupplementFile } from './attachments/download.ts';

const admin = new Hono<AppEnv>();
admin.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex, nofollow');
  await next();
});
const agentReadKinds = new Set<ModerationKind>(['supplement', 'feedback']);
const agentModerateActions: Partial<Record<ModerationKind, readonly string[]>> = {
  supplement: ['approve', 'reject'],
  feedback: ['resolve', 'dismiss'],
};

admin.route('/', auth);
admin.use('*', async (c, next) => {
  const identity = await readAdminAuth(c);
  if (!identity) return c.json({ error: '请先登录管理后台' }, 401);
  c.set('adminId', identity.id);
  c.set('adminActor', identity.actor);
  await next();
});
function pageInput(query: Record<string, string[]>, allowed: string[]) {
  return !Object.entries(query).some(
    ([key, values]) => !allowed.includes(key) || values.length !== 1,
  );
}
admin.get('/overview', async (c) => {
  const query = c.req.queries(),
    days = query.days?.[0] ?? '7';
  if (!pageInput(query, ['days']) || !['7', '30'].includes(days))
    return c.json({ error: '参数不合法' }, 400);
  return c.json(await overview(c.env.DB, Number(days)));
});
admin.get('/service', async (c) => {
  if (c.get('adminActor') === 'agent') return c.json({ error: '自动代理无权访问运行统计' }, 403);
  const query = c.req.queries();
  const days = query.days?.[0] ?? '7';
  if (!pageInput(query, ['days']) || !['7', '30'].includes(days))
    return c.json({ error: '参数不合法' }, 400);
  if (!c.env.QUOTA_GUARD) return c.json({ error: '运行统计暂不可用' }, 503);
  const stub = c.env.QUOTA_GUARD.get(c.env.QUOTA_GUARD.idFromName('public-d1'));
  const response = await stub.fetch('https://internal/monitor?days=' + days);
  if (!response.ok) return c.json({ error: '运行统计暂不可用' }, 503);
  return c.json(await response.json());
});
admin.get('/content', async (c) => {
  const query = c.req.queries(),
    kind = query.kind?.[0] ?? 'supplement',
    status = query.status?.[0] ?? (kind === 'report' || kind === 'feedback' ? 'open' : 'pending'),
    offset = query.offset?.[0] ?? '0',
    q = query.q?.[0]?.trim() ?? '',
    rawCourseId = query.courseId?.[0];
  if (
    !pageInput(query, ['kind', 'status', 'offset', 'q', 'courseId']) ||
    !isModerationKind(kind) ||
    !['all', ...statusesFor(kind)].includes(status) ||
    !/^(0|[1-9]\d*)$/.test(offset) ||
    Number(offset) > 100000 ||
    q.length > 100 ||
    q.includes('\0') ||
    (rawCourseId !== undefined && (kind !== 'supplement' || !/^[1-9]\d*$/.test(rawCourseId)))
  )
    return c.json({ error: '参数不合法' }, 400);
  if (c.get('adminActor') === 'agent' && !agentReadKinds.has(kind))
    return c.json({ error: '自动代理仅可访问课程资料与站内反馈' }, 403);
  return c.json(
    await contentPage(
      c.env.DB,
      kind,
      status,
      q,
      Number(offset),
      rawCourseId !== undefined ? Number(rawCourseId) : undefined,
    ),
  );
});
admin.get('/content/:kind/:id', async (c) => {
  const kind = c.req.param('kind'),
    id = c.req.param('id');
  if (
    !isModerationKind(kind) ||
    !/^[a-f0-9-]{36}$/i.test(id) ||
    Object.keys(c.req.queries()).length
  )
    return c.json({ error: '参数不合法' }, 400);
  if (c.get('adminActor') === 'agent' && !agentReadKinds.has(kind))
    return c.json({ error: '自动代理仅可访问课程资料与站内反馈' }, 403);
  const item = await contentItem(c.env.DB, kind, id);
  return item ? c.json({ item }) : c.json({ error: '记录不存在' }, 404);
});
admin.get('/files/:fileId', async (c) => {
  const fileId = c.req.param('fileId');
  const query = c.req.queries();
  const download = query.download?.[0] === '1';
  if (
    !isUuid(fileId) ||
    Object.entries(query).some(
      ([key, values]) => key !== 'download' || values.length !== 1 || values[0] !== '1',
    )
  )
    return c.json({ error: '参数不合法' }, 400);
  if (!c.env.MATERIALS_BUCKET)
    return c.json({ error: '附件存储暂不可用，请稍后重试。' }, 503);
  const file = await readFileRecord(c.env.DB, fileId);
  if (!file || file.deleted_at) return c.json({ error: '附件不存在' }, 404);
  return streamSupplementFile(c.env.MATERIALS_BUCKET, file, { request: c.req.raw, download, isPublic: false });
});
admin.post('/moderate', async (c) => {
  const rejected = checkAdminWrite(c);
  if (rejected) return rejected;
  if (!c.env.ADMIN_WRITE_LIMITER) return c.json({ error: '后台暂时不可用' }, 503);
  if (!(await c.env.ADMIN_WRITE_LIMITER.limit({ key: `moderate:${c.get('adminId')}` })).success) {
    c.header('Retry-After', '60');
    return c.json({ error: '操作过快，请稍等一分钟' }, 429);
  }
  const input = await readBody(c.req.raw);
  if ('error' in input) return c.json({ error: input.error }, input.status);
  const data = objectInput(input.value);
  if (
    !data ||
    Object.keys(data).some(
      (key) => !['kind', 'id', 'action', 'revision', 'reason', 'requestId'].includes(key),
    ) ||
    !isModerationKind(data.kind) ||
    typeof data.id !== 'string' ||
    !/^[a-f0-9-]{36}$/i.test(data.id) ||
    typeof data.action !== 'string' ||
    !Number.isSafeInteger(data.revision) ||
    (data.revision as number) < 0 ||
    !textInput(data.reason, 500) ||
    !isUuid(data.requestId) ||
    Object.keys(c.req.queries()).length
  )
    return c.json({ error: '请填写有效的操作、版本和处理理由' }, 400);
  const actor = c.get('adminActor') ?? 'admin';
  if (actor === 'agent' && !agentModerateActions[data.kind]?.includes(data.action))
    return c.json(
      { error: '自动代理仅可审核课程资料（通过/不通过）与站内反馈（已处理/不采纳）' },
      403,
    );
  try {
    const moderated = await moderate(c.env.DB, {
      kind: data.kind,
      id: data.id,
      action: data.action,
      revision: data.revision as number,
      reason: data.reason as string,
      requestId: data.requestId,
      actor,
    });
    return c.json(moderated);
  } catch (error) {
    if (error instanceof ModerationError && error.code === 'conflict')
      return c.json({ error: '内容或操作已发生变化，请刷新核对后处理' }, 409);
    if (error instanceof ModerationError && error.code === 'invalid')
      return c.json({ error: '此操作不合法' }, 400);
    throw error;
  }
});
admin.get('/audit', async (c) => {
  if (c.get('adminActor') === 'agent') return c.json({ error: '自动代理无权访问操作日志' }, 403);
  const query = c.req.queries(),
    offset = query.offset?.[0] ?? '0';
  if (!pageInput(query, ['offset']) || !/^(0|[1-9]\d*)$/.test(offset) || Number(offset) > 100000)
    return c.json({ error: '参数不合法' }, 400);
  const [count, rows] = await Promise.all([
    c.env.DB.prepare('SELECT count(*) AS total FROM moderation_actions').first<{ total: number }>(),
    c.env.DB.prepare(
      'SELECT id,target_kind,target_id,action,reason,actor,target_revision,created_at FROM moderation_actions ORDER BY created_at DESC,id LIMIT 21 OFFSET ?',
    )
      .bind(Number(offset))
      .all(),
  ]);
  return c.json({
    items: rows.results.slice(0, 20),
    total: Number(count?.total ?? 0),
    offset: Number(offset),
    hasMore: rows.results.length > 20,
  });
});
export default admin;
