import { Hono } from 'hono';
import {
  maxBucketTotalBytes,
  maxSupplementFilesCount,
  maxSupplementTotalBytes,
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
  limitFileUpload,
  limitWrite,
  requireVisitor,
  type AppEnv,
} from './visitor.ts';
import { readBody } from './request-body.ts';
import { contextInput, objectInput, sourceUrl, textInput } from './community-input.ts';
import { isResourceId, isUuid } from './validation.ts';
import { report } from './content-reports.ts';
import {
  AttachmentSizeError,
  cancelUpload,
  formatSupplementFile,
  listSupplementFiles,
  prepareAttachment,
  readFileRecord,
  streamSupplementFile,
} from './supplement-files.ts';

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
    ORDER BY created_at DESC,id LIMIT 21 OFFSET ?`,
    ).bind(Number(c.req.param('id')), Number(offset)),
  ];
  if (visitor)
    queries.push(
      c.env.DB.prepare(
        `SELECT ${ownColumns} FROM course_supplements WHERE course_id=? AND visitor_id=?
    ORDER BY created_at DESC,id LIMIT 21 OFFSET ?`,
      ).bind(Number(c.req.param('id')), visitor, Number(mineOffset)),
    );
  const [entries, mine] = await c.env.DB.batch(queries);
  const publicRows = (entries.results as SupplementRow[]).slice(0, 20);
  const mineRows = ((mine?.results ?? []) as SupplementRow[]).slice(0, 20);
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
    hasMore: entries.results.length > 20,
    hasMoreMine: (mine?.results.length ?? 0) > 20,
  });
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

supplements.post('/:supplementId/files', async (c) => {
  const supplementId = c.req.param('supplementId');
  const fileId = c.req.header('X-File-Id');
  const encodedName = c.req.header('X-File-Name');
  if (
    !isUuid(supplementId) ||
    !isUuid(fileId) ||
    !encodedName ||
    Object.keys(c.req.queries()).length
  )
    return c.json({ error: '文件上传参数不合法' }, 400);
  let rawName: string;
  try {
    rawName = decodeURIComponent(encodedName);
  } catch {
    return c.json({ error: '文件名编码不合法' }, 400);
  }
  if (!c.env.MATERIALS_BUCKET)
    return c.json({ error: '附件存储暂不可用，请稍后重试。' }, 503);
  const courseId = Number(c.req.param('id'));
  const visitorId = c.get('visitorId')!;
  const parent = await c.env.DB.prepare(
    'SELECT id, revision, status FROM course_supplements WHERE id=? AND course_id=? AND visitor_id=? AND withdrawn_at IS NULL',
  )
    .bind(supplementId, courseId, visitorId)
    .first<{ id: string; revision: number; status: string }>();
  if (!parent) return c.json({ error: '无法为此补充资料上传附件' }, 404);

  const existing = await c.env.DB.prepare(
    `SELECT id, supplement_id, course_id, visitor_id, original_name, content_type, size_bytes, created_at, deleted_at, storage_state
    FROM course_supplement_files WHERE id=?`,
  )
    .bind(fileId)
    .first<{
      id: string;
      supplement_id: string;
      course_id: number;
      visitor_id: string;
      original_name: string;
      content_type: string;
      size_bytes: number;
      created_at: string;
      storage_state: string;
      deleted_at: string | null;
    }>();
  if (existing) {
    if (
      existing.supplement_id === supplementId &&
      existing.course_id === courseId &&
      existing.visitor_id === visitorId &&
      existing.storage_state === 'ready' && !existing.deleted_at
    )
      return c.json({ file: formatSupplementFile(existing), revision: parent.revision }, 200);
    return c.json({ error: '附件编号冲突，请重新选择文件上传。' }, 409);
  }

  const upload = await prepareAttachment(c.req.raw, rawName);
  if ('error' in upload) return c.json({ error: upload.error }, upload.status);
  const { detected, size: bytes } = upload;
  const limited = await limitFileUpload(c, bytes);
  if (limited) {
    await upload.cancel();
    return limited;
  }

  const r2Key = `courses/${courseId}/${supplementId}/${crypto.randomUUID()}${detected.ext}`;
  const db = c.env.DB;
  const bucket = c.env.MATERIALS_BUCKET;
  // Serialize all three checks with the reservation. Pending deletes still occupy R2.
  const reservation = await db.prepare(
    `WITH RECURSIVE slots(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM slots WHERE n<19), active AS (
       SELECT size_bytes, position FROM course_supplement_files
       WHERE supplement_id=? AND deleted_at IS NULL AND storage_state!='deleting'
     )
     INSERT INTO course_supplement_files
       (id,supplement_id,course_id,visitor_id,r2_key,original_name,content_type,size_bytes,sha256,position,storage_state)
     SELECT ?,?,?,?,?,?,?,?,?,(SELECT min(n) FROM slots WHERE n NOT IN (SELECT position FROM active)),'uploading'
     WHERE (SELECT count(*) FROM active) < ?
       AND (SELECT coalesce(sum(size_bytes),0) FROM active) + ? <= ?
       AND (SELECT bytes FROM attachment_usage WHERE id=1) + ? <= ?
       AND EXISTS (SELECT 1 FROM course_supplements WHERE id=? AND withdrawn_at IS NULL
             AND (expected_files IS NULL OR ? IN (SELECT value FROM json_each(expected_files))))
     ON CONFLICT(id) DO NOTHING`,
  ).bind(
    supplementId, fileId, supplementId, courseId, visitorId, r2Key, detected.originalName,
    detected.contentType, bytes, '0'.repeat(64), maxSupplementFilesCount, bytes, maxSupplementTotalBytes,
    bytes, maxBucketTotalBytes, supplementId, fileId,
  ).run();
  if (!reservation.meta.changes) {
    await upload.cancel();
    const usage = await db.prepare(
      `SELECT count(*) AS n, coalesce(sum(size_bytes),0) AS total FROM course_supplement_files
       WHERE supplement_id=? AND deleted_at IS NULL AND storage_state!='deleting'`,
    ).bind(supplementId).first<{ n: number; total: number }>();
    if (usage && (usage.n >= maxSupplementFilesCount || usage.total + bytes > maxSupplementTotalBytes))
      return c.json({ error: '单条资料最多 10 个附件，总大小不能超过 40 MB。' }, 400);
    const conflict = await db.prepare('SELECT 1 FROM course_supplement_files WHERE id=?')
      .bind(fileId).first();
    if (conflict) return c.json({ error: '附件正在处理，请稍后原样重试。' }, 409);
    return c.json({ error: '存储空间不足或资料已撤回，暂时无法上传。' }, 503);
  }
  try {
    const sha256 = await upload.save(bucket, r2Key);
    const [file, changed] = await db.batch([
      db.prepare(
        `UPDATE course_supplement_files SET storage_state='ready', sha256=?
         WHERE r2_key=? AND storage_state='uploading'
           AND EXISTS (SELECT 1 FROM course_supplements WHERE id=? AND withdrawn_at IS NULL
             AND (expected_files IS NULL OR ? IN (SELECT value FROM json_each(expected_files))))
         RETURNING id,original_name,content_type,size_bytes,created_at`,
      ).bind(sha256, r2Key, supplementId, fileId),
      db.prepare(
        `UPDATE course_supplements SET status='pending', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
           expected_files=CASE WHEN EXISTS (
             SELECT 1 FROM json_each(expected_files) wanted WHERE NOT EXISTS (
               SELECT 1 FROM course_supplement_files f WHERE f.id=wanted.value
               AND f.supplement_id=course_supplements.id AND f.deleted_at IS NULL AND f.storage_state='ready'
             )) THEN expected_files ELSE NULL END,
           revision=revision+1, moderation_id=NULL
         WHERE id=? AND withdrawn_at IS NULL AND EXISTS (
           SELECT 1 FROM course_supplement_files WHERE r2_key=? AND storage_state='ready')
         RETURNING revision, expected_files`,
      ).bind(supplementId, r2Key),
    ]);
    if (!file.results.length || !changed.results.length) {
      await cancelUpload(db, bucket, r2Key);
      return c.json({ error: '资料状态已变化，请刷新后重试。' }, 409);
    }
    const saved = file.results[0] as Parameters<typeof formatSupplementFile>[0];
    const updated = changed.results[0] as { revision: number; expected_files: string | null };
    return c.json(
      { file: formatSupplementFile(saved), revision: updated.revision, status: updated.expected_files ? 'uploading' : 'pending' },
      201,
    );
  } catch (error) {
    await cancelUpload(db, bucket, r2Key);
    if (error instanceof AttachmentSizeError)
      return c.json({ error: '附件长度与声明不符，请重新选择文件。' }, 400);
    throw error;
  }
});

supplements.delete('/:supplementId/files/:fileId', async (c) => {
  const supplementId = c.req.param('supplementId');
  const fileId = c.req.param('fileId');
  if (!isUuid(supplementId) || !isUuid(fileId) || Object.keys(c.req.queries()).length)
    return c.json({ error: '参数不合法' }, 400);
  const limited = await limitWrite(c, 'publish');
  if (limited) return limited;
  const courseId = Number(c.req.param('id'));
  const visitorId = c.get('visitorId')!;
  const [removed] = await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE course_supplement_files
      SET deleted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id=? AND supplement_id=? AND course_id=? AND visitor_id=? AND deleted_at IS NULL AND storage_state='ready'`,
    ).bind(fileId, supplementId, courseId, visitorId),
    c.env.DB.prepare(
      `UPDATE course_supplements
      SET updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), revision=revision+1
      WHERE id=? AND course_id=? AND visitor_id=?
        AND EXISTS (SELECT 1 FROM course_supplement_files WHERE id=? AND deleted_at IS NOT NULL)`,
    ).bind(supplementId, courseId, visitorId, fileId),
  ]);
  if (!removed.meta.changes) return c.json({ error: '无法删除此附件' }, 404);
  return c.json({ removed: true });
});

supplements.get('/:supplementId/files/:fileId', async (c) => {
  const supplementId = c.req.param('supplementId');
  const fileId = c.req.param('fileId');
  const query = c.req.queries();
  const download = query.download?.[0] === '1';
  if (
    !isUuid(supplementId) ||
    !isUuid(fileId) ||
    Object.entries(query).some(
      ([key, values]) => key !== 'download' || values.length !== 1 || values[0] !== '1',
    )
  )
    return c.json({ error: '参数不合法' }, 400);
  if (!c.env.MATERIALS_BUCKET)
    return c.json({ error: '附件存储暂不可用，请稍后重试。' }, 503);
  const file = await readFileRecord(c.env.DB, fileId);
  if (
    !file ||
    file.deleted_at ||
    file.supplement_id !== supplementId ||
    file.course_id !== Number(c.req.param('id')) ||
    file.is_listed !== 1
  )
    return c.json({ error: '附件不存在' }, 404);
  const isPublic = file.status === 'published' && !file.withdrawn_at;
  const isOwner = !!c.get('visitorId') && c.get('visitorId') === file.visitor_id;
  if (!isPublic && !isOwner) return c.json({ error: '附件不存在' }, 404);
  return streamSupplementFile(c.env.MATERIALS_BUCKET, file, { request: c.req.raw, download, isPublic });
});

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
