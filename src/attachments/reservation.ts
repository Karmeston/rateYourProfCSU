import { maxBucketTotalBytes, maxSupplementFilesCount, maxSupplementTotalBytes } from '../../shared/community.ts';

type Reservation = {
  supplementId: string;
  fileId: string;
  courseId: number;
  visitorId: string;
  r2Key: string;
  detected: { originalName: string; contentType: string };
  bytes: number;
};

export async function reserveAttachment(db: D1Database, input: Reservation) {
  const { supplementId, fileId, courseId, visitorId, r2Key, detected, bytes } = input;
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
    const usage = await db.prepare(
      `SELECT count(*) AS n, coalesce(sum(size_bytes),0) AS total FROM course_supplement_files
       WHERE supplement_id=? AND deleted_at IS NULL AND storage_state!='deleting'`,
    ).bind(supplementId).first<{ n: number; total: number }>();
    if (usage && (usage.n >= maxSupplementFilesCount || usage.total + bytes > maxSupplementTotalBytes))
      return { error: '单条资料最多 10 个附件，总大小不能超过 40 MB。', status: 400 } as const;
    const conflict = await db.prepare('SELECT 1 FROM course_supplement_files WHERE id=?')
      .bind(fileId).first();
    if (conflict) return { error: '附件正在处理，请稍后原样重试。', status: 409 } as const;
    return { error: '存储空间不足或资料已撤回，暂时无法上传。', status: 503 } as const;
  }
  return null;
}
