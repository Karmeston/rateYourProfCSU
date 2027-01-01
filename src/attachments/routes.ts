import { Hono } from 'hono';
import type { AttachmentResponse } from '../../shared/community.ts';
import { reserveAttachment } from './reservation.ts';
import { limitFileUpload, limitWrite, type AppEnv } from '../visitor.ts';
import { isUuid } from '../validation.ts';
import { formatSupplementFile, readFileRecord } from './records.ts';
import { AttachmentSizeError, prepareAttachment } from './upload.ts';
import { streamSupplementFile } from './download.ts';
import { cancelUpload } from './maintenance.ts';

// Mounted after course visibility, origin and visitor checks in course-supplements.
const attachments = new Hono<AppEnv>();

attachments.post('/:supplementId/files', async (c) => {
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
      return c.json({ file: formatSupplementFile(existing), revision: parent.revision } satisfies AttachmentResponse, 200);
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
  const refusal = await reserveAttachment(db, {
    supplementId, fileId, courseId, visitorId, r2Key, detected, bytes,
  });
  if (refusal) {
    await upload.cancel();
    return c.json({ error: refusal.error }, refusal.status);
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
      { file: formatSupplementFile(saved), revision: updated.revision, status: updated.expected_files ? 'uploading' : 'pending' } satisfies AttachmentResponse,
      201,
    );
  } catch (error) {
    await cancelUpload(db, bucket, r2Key);
    if (error instanceof AttachmentSizeError)
      return c.json({ error: '附件长度与声明不符，请重新选择文件。' }, 400);
    throw error;
  }
});

attachments.delete('/:supplementId/files/:fileId', async (c) => {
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

attachments.get('/:supplementId/files/:fileId', async (c) => {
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

export default attachments;
