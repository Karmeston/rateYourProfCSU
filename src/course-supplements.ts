import { Hono } from 'hono';
import {
  communityPageSize,
  type SupplementPage,
  maxSupplementFilesCount,
  supplementKinds,
  validExamKind,
  validRecommended,
  type ExamKind,
  type OwnSupplement,
  type SupplementContent,
  type SupplementFile,
} from '../shared/community.ts';
import {
  checkWriteOrigin,
  checkWriteRequest,
  limitWrite,
  requireVisitor,
  type AppEnv,
} from './visitor.ts';
import { readBody } from './request-body.ts';
import { contextInput, objectInput, sourceUrl, textInput } from './community-input.ts';
import { isResourceId, isUuid } from './validation.ts';
import { report } from './content-reports.ts';
import attachments from './attachments/routes.ts';
import { listSupplementFiles } from './attachments/records.ts';

const supplements = new Hono<AppEnv>();
const columns =
  'id,kind,body,source_url AS sourceUrl,term,teacher_name AS teacherName,exam_kind AS examKind,has_answer AS hasAnswer,created_at,updated_at';
const ownColumns = `${columns},status,revision,withdrawn_at,expected_files`;
const contentKeys = ['kind', 'body', 'sourceUrl', 'term', 'teacherName', 'examKind', 'hasAnswer'];
type SupplementRow = Omit<OwnSupplement, 'hasAnswer' | 'files'> & { hasAnswer: number | null; expected_files?: string | null };
const toDbHasAnswer = (value: boolean | null) => (value === null ? null : value ? 1 : 0);
const fromDbHasAnswer = (value: number | null) => (value === null ? null : value === 1);

function manifest(value: unknown) {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length > maxSupplementFilesCount ||
      !value.every(isUuid) || new Set(value).size !== value.length) return false;
  return value.length ? JSON.stringify(value) : null;
}

function contentInput(data: Record<string, unknown>): SupplementContent | null {
  const context = contextInput(data),
    url = sourceUrl(data.sourceUrl);
  const examKind = data.examKind ?? null;
  const hasAnswer = data.hasAnswer ?? null;
  return context &&
    url !== false &&
    typeof data.kind === 'string' &&
    Object.hasOwn(supplementKinds, data.kind) &&
    validExamKind(examKind) &&
    validRecommended(hasAnswer) &&
    textInput(data.body, 2000)
    ? {
        ...context,
        kind: data.kind as SupplementContent['kind'],
        body: (data.body as string).trim(),
        sourceUrl: url,
        examKind: examKind as ExamKind | null,
        hasAnswer: hasAnswer as boolean | null,
      }
    : null;
}
function sameContent(stored: SupplementContent, content: SupplementContent) {
  return (
    stored.kind === content.kind &&
    stored.body === content.body &&
    stored.sourceUrl === content.sourceUrl &&
    stored.term === content.term &&
    stored.teacherName === content.teacherName &&
    stored.examKind === content.examKind &&
    stored.hasAnswer === content.hasAnswer
  );
}
function decorateSupplement(
  row: SupplementRow,
  filesBySupplement: Map<string, SupplementFile[]>,
): OwnSupplement {
  const { expected_files, ...rest } = row;
  return {
    ...rest,
    ...(expected_files ? { incomplete: true } : {}),
    hasAnswer: fromDbHasAnswer(row.hasAnswer),
    files: filesBySupplement.get(row.id) ?? [],
  };
}

supplements.use('*', async (c, next) => {
  if (!isResourceId(c.req.param('id') ?? '')) return c.json({ error: '参数不合法' }, 400);
  if (c.req.method !== 'GET') {
    const rejected = checkWriteOrigin(c) ?? requireVisitor(c);
    if (rejected) return rejected;
  }
  const found = await c.env.DB.prepare('SELECT id FROM courses WHERE id=? AND is_listed=1')
    .bind(Number(c.req.param('id')))
    .first();
  if (!found) return c.json({ error: '课程不存在' }, 404);
  await next();
});

supplements.get('/', async (c) => {
  const query = c.req.queries(),
    offset = query.offset?.[0] ?? '0',
    mineOffset = query.mineOffset?.[0] ?? '0';
  if (
    Object.entries(query).some(
      ([key, values]) => !['offset', 'mineOffset'].includes(key) || values.length !== 1,
    ) ||
    ![offset, mineOffset].every((value) => /^(0|[1-9]\d*)$/.test(value) && Number(value) <= 100000)
  )
    return c.json({ error: '参数不合法' }, 400);
  const visitor = c.get('visitorId');
  const queries = [
    c.env.DB.prepare(
      `SELECT ${columns} FROM course_supplements WHERE course_id=? AND status='published' AND withdrawn_at IS NULL
    ORDER BY created_at DESC,id LIMIT ${communityPageSize + 1} OFFSET ?`,
    ).bind(Number(c.req.param('id')), Number(offset)),
  ];
  if (visitor)
    queries.push(
      c.env.DB.prepare(
        `SELECT ${ownColumns} FROM course_supplements WHERE course_id=? AND visitor_id=?
    ORDER BY created_at DESC,id LIMIT ${communityPageSize + 1} OFFSET ?`,
      ).bind(Number(c.req.param('id')), visitor, Number(mineOffset)),
    );
  const [entries, mine] = await c.env.DB.batch(queries);
  const publicRows = (entries.results as SupplementRow[]).slice(0, communityPageSize);
  const mineRows = ((mine?.results ?? []) as SupplementRow[]).slice(0, communityPageSize);
  const ids = [...new Set([...publicRows, ...mineRows].map((row) => row.id))];
  const filesBySupplement = await listSupplementFiles(c.env.DB, ids);
  return c.json({
    supplements: publicRows.map((row) => {
      const { status: _s, revision: _r, withdrawn_at: _w, ...item } = decorateSupplement(
        row,
        filesBySupplement,
      );
      return item;
    }),
    mine: mineRows.map((row) => decorateSupplement(row, filesBySupplement)),
    offset: Number(offset),
    mineOffset: Number(mineOffset),
    hasMore: entries.results.length > communityPageSize,
    hasMoreMine: (mine?.results.length ?? 0) > communityPageSize,
  } satisfies SupplementPage);
});

supplements.post('/', async (c) => {
  const rejected = checkWriteRequest(c);
  if (rejected) return rejected;
  if (Object.keys(c.req.queries()).length) return c.json({ error: '参数不合法' }, 400);
  const input = await readBody(c.req.raw);
  if ('error' in input) return c.json({ error: input.error }, input.status);
  const data = objectInput(input.value),
    content = data && contentInput(data);
  if (
    !data ||
    !content ||
    !isUuid(data.id) ||
    manifest(data.fileIds) === false ||
    Object.keys(data).some((key) => !['id', 'fileIds', ...contentKeys].includes(key))
  )
    return c.json({ error: '请填写有效的补充内容；来源链接须为HTTPS，学期和教师为选填。' }, 400);
  const limited = await limitWrite(c, 'publish');
  if (limited) return limited;
  await c.env.DB.prepare(
    `INSERT INTO course_supplements(id,course_id,visitor_id,kind,body,source_url,term,teacher_name,exam_kind,has_answer,expected_files)
    VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,
  )
    .bind(
      data.id,
      Number(c.req.param('id')),
      c.get('visitorId')!,
      content.kind,
      content.body,
      content.sourceUrl,
      content.term,
      content.teacherName,
      content.examKind,
      toDbHasAnswer(content.hasAnswer),
      manifest(data.fileIds),
    )
    .run();
  const storedRow = await c.env.DB.prepare(
    `SELECT ${ownColumns} FROM course_supplements WHERE id=? AND course_id=? AND visitor_id=?`,
  )
    .bind(data.id, Number(c.req.param('id')), c.get('visitorId')!)
    .first<SupplementRow>();
  const stored = storedRow ? decorateSupplement(storedRow, new Map()) : null;
  if (!stored || !sameContent(stored, content) ||
      (storedRow?.expected_files && storedRow.expected_files !== manifest(data.fileIds)))
    return c.json({ error: '提交编号冲突，请重新打开补充表单。' }, 409);
  return c.json(
    { received: true, id: stored.id, status: stored.status, withdrawn_at: stored.withdrawn_at },
    202,
  );
});

for (const method of ['PUT', 'DELETE'] as const) {
  supplements.on(method, '/:supplementId', async (c) => {
    const rejected = checkWriteRequest(c);
    if (rejected) return rejected;
    if (!isUuid(c.req.param('supplementId')) || Object.keys(c.req.queries()).length)
      return c.json({ error: '参数不合法' }, 400);
    const input = await readBody(c.req.raw);
    if ('error' in input) return c.json({ error: input.error }, input.status);
    const data = objectInput(input.value),
      content = data && contentInput(data);
    if (
      !data ||
      !Number.isSafeInteger(data.revision) ||
      (data.revision as number) < 0 ||
      Object.keys(data).some(
        (key) => !(method === 'DELETE' ? ['revision'] : ['revision', 'fileIds', ...contentKeys]).includes(key),
      ) ||
      (method === 'PUT' && (!content || manifest(data.fileIds) === false))
    )
      return c.json({ error: '补充内容或版本不正确' }, 400);
    const limited = await limitWrite(c, 'publish');
    if (limited) return limited;
    const currentRow = await c.env.DB.prepare(
      `SELECT ${ownColumns} FROM course_supplements WHERE id=? AND course_id=? AND visitor_id=?`,
    )
      .bind(c.req.param('supplementId'), Number(c.req.param('id')), c.get('visitorId')!)
      .first<SupplementRow>();
    const current = currentRow ? decorateSupplement(currentRow, new Map()) : null;
    if (!current) return c.json({ error: '无法操作此补充资料' }, 404);
    if (current.revision !== data.revision) {
      // Confirm only the immediately following, identical result; moderation changes remain conflicts.
      if (
        current.revision === Number(data.revision) + 1 &&
        (method === 'DELETE'
          ? current.withdrawn_at
          : content &&
            sameContent(current, content) &&
            currentRow?.expected_files === manifest(data.fileIds) &&
            current.status === 'pending' &&
            !current.withdrawn_at)
      )
        return c.json({ received: true, revision: current.revision, status: current.status });
      return c.json({ error: '资料已发生变化，请刷新后再操作。' }, 409);
    }
    const result =
      method === 'DELETE'
        ? await c.env.DB.prepare(
            `UPDATE course_supplements SET
          withdrawn_at=coalesce(withdrawn_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')),revision=revision+1,moderation_id=NULL
          WHERE id=? AND course_id=? AND visitor_id=? AND revision=?`,
          )
            .bind(current.id, Number(c.req.param('id')), c.get('visitorId')!, data.revision)
            .run()
        : await c.env.DB.prepare(
            `UPDATE course_supplements SET kind=?,body=?,source_url=?,term=?,teacher_name=?,exam_kind=?,has_answer=?,expected_files=?,
          status='pending',withdrawn_at=NULL,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),revision=revision+1,moderation_id=NULL
          WHERE id=? AND course_id=? AND visitor_id=? AND revision=?`,
          )
            .bind(
              content!.kind,
              content!.body,
              content!.sourceUrl,
              content!.term,
              content!.teacherName,
              content!.examKind,
              toDbHasAnswer(content!.hasAnswer),
              manifest(data.fileIds),
              current.id,
              Number(c.req.param('id')),
              c.get('visitorId')!,
              data.revision,
            )
            .run();
    if (!result.meta.changes) return c.json({ error: '资料已发生变化，请刷新后再操作。' }, 409);
    return c.json({
      received: true,
      revision: current.revision + 1,
      status: method === 'PUT' ? 'pending' : current.status,
    });
  });
}

supplements.route('/', attachments);

supplements.post('/:supplementId/reports', async (c) => {
  const rejected = checkWriteRequest(c);
  if (rejected) return rejected;
  if (!isUuid(c.req.param('supplementId')) || Object.keys(c.req.queries()).length)
    return c.json({ error: '参数不合法' }, 400);
  const parent = await c.env.DB.prepare(
    "SELECT id FROM course_supplements WHERE id=? AND course_id=? AND status='published' AND withdrawn_at IS NULL",
  )
    .bind(c.req.param('supplementId'), Number(c.req.param('id')))
    .first();
  if (!parent) return c.json({ error: '补充资料不存在' }, 404);
  return report(c, 'supplement', c.req.param('supplementId'));
});
export default supplements;
