// Keep the reservation until R2 confirms deletion. Failed attempts remain retryable.
async function finishDeletion(db: D1Database, bucket: R2Bucket, keys: string[]) {
  try {
    await bucket.delete(keys);
    await db.prepare(
      "DELETE FROM course_supplement_files WHERE storage_state='deleting' AND r2_key IN (SELECT value FROM json_each(?))",
    ).bind(JSON.stringify(keys)).run();
    return true;
  } catch (error) {
    console.error('Attachment cleanup deferred', error);
    await db.prepare(`UPDATE attachment_maintenance SET errors=errors+?,last_error=? WHERE id=1`)
      .bind(keys.length, new Date().toISOString()).run();
    return false;
  }
}

export async function cancelUpload(db: D1Database, bucket: R2Bucket, key: string) {
  // Never compensate a successful commit whose response was lost.
  const result = await db.prepare(
    "UPDATE course_supplement_files SET storage_state='deleting' WHERE r2_key=? AND storage_state='uploading'",
  ).bind(key).run();
  if (result.meta.changes) await finishDeletion(db, bucket, [key]);
}

const expiredFiles = `FROM course_supplement_files f
       JOIN course_supplements s ON s.id=f.supplement_id
       LEFT JOIN moderation_actions a ON a.id=s.moderation_id AND a.target_id=s.id
         AND a.target_kind='supplement' AND a.action IN ('hide','reject')
       WHERE f.storage_state='deleting'
          OR (f.storage_state='uploading' AND f.created_at < ?)
          OR (f.storage_state='ready' AND (
            f.deleted_at < ? OR s.withdrawn_at < ?
            OR (s.status='rejected' AND a.created_at < ?)))`;

function expiryDates(now: number) {
  const day = 86_400_000;
  return [new Date(now - day).toISOString(), new Date(now - 7 * day).toISOString(),
    new Date(now - 7 * day).toISOString(), new Date(now - 7 * day).toISOString()];
}

export async function pruneSupplementFiles(
  db: D1Database, bucket: R2Bucket | undefined, now = Date.now(), stats = { failed: 0 },
) {
  if (!bucket) return 0;
  // One atomic claim. Earlier restores win. Rotate retries so a failed batch cannot block new work.
  const stale = await db.prepare(
    `UPDATE course_supplement_files SET storage_state='deleting',cleanup_attempt=?
     WHERE id IN (
       SELECT f.id ${expiredFiles}
       ORDER BY f.cleanup_attempt, f.created_at, f.id LIMIT 400
     ) RETURNING r2_key`,
  ).bind(new Date(now).toISOString(), ...expiryDates(now)).all<{ r2_key: string }>();
  let removed = 0;
  for (let i = 0; i < stale.results.length; i += 100) {
    const keys = stale.results.slice(i, i + 100).map(row => row.r2_key);
    if (await finishDeletion(db, bucket, keys)) removed += keys.length;
    else stats.failed += keys.length;
  }
  return removed;
}

export async function maintainAttachments(db: D1Database, bucket: R2Bucket | undefined, now = Date.now()) {
  const stats = { failed: 0 };
  const started = new Date(now).toISOString();
  await db.prepare('UPDATE attachment_maintenance SET started=?,finished=NULL WHERE id=1').bind(started).run();
  try {
    if (!bucket) throw new Error('Missing materials bucket');
    const removed = await pruneSupplementFiles(db, bucket, now, stats);
    await reconcileAttachments(db, bucket);
    const finished = new Date().toISOString();
    const day = new Date(now + 8 * 3600000).toISOString().slice(0, 10);
    await db.batch([
      db.prepare(`INSERT OR REPLACE INTO attachment_capacity_daily(day,bytes)
        SELECT ?,bytes FROM attachment_usage WHERE id=1`).bind(day),
      db.prepare("DELETE FROM attachment_capacity_daily WHERE day<date(?, '-29 days')").bind(day),
      db.prepare(
        `UPDATE attachment_maintenance SET finished=?,removed=?,failed=?,
         last_success=CASE WHEN ?=0 THEN ? ELSE last_success END,
         backlog=(SELECT count(*) ${expiredFiles}),
         drift_count=(SELECT count(*) FROM attachment_storage_drift),
         drift_bytes=(SELECT coalesce(sum(extra_bytes),0) FROM attachment_storage_drift)
         WHERE id=1`,
      ).bind(finished, removed, stats.failed, stats.failed, finished, ...expiryDates(now)),
    ]);
  } catch (error) {
    await db.prepare('UPDATE attachment_maintenance SET errors=errors+1,last_error=? WHERE id=1')
      .bind(new Date().toISOString()).run();
    throw error;
  }
}

// Advance through the bucket in bounded pages. Only account for positive drift:
// a missing object may still be uploading. Never delete unknown R2 objects.
export async function reconcileAttachments(db: D1Database, bucket: R2Bucket | undefined, limit = 500) {
  if (!bucket) return;
  const scan = await db.prepare('SELECT last_key FROM attachment_scan WHERE id=1')
    .first<{ last_key: string }>();
  const start = scan!.last_key;
  const page = await bucket.list({ limit, startAfter: start || undefined });
  const end = page.truncated ? page.objects.at(-1)?.key : '';
  if (end === undefined) return;
  const objects = page.objects.map(({ key, size }) => [key, size]);
  // Replace just this contiguous range, keeping other pages counted until revisited.
  const [, added] = await db.batch([
    db.prepare("DELETE FROM attachment_storage_drift WHERE r2_key>? AND (?='' OR r2_key<=?)")
      .bind(start, end, end),
    db.prepare(
      `INSERT INTO attachment_storage_drift(r2_key, extra_bytes)
       SELECT json_extract(j.value,'$[0]'), json_extract(j.value,'$[1]') - coalesce(f.size_bytes,0)
       FROM json_each(?) j LEFT JOIN course_supplement_files f
         ON f.r2_key=json_extract(j.value,'$[0]')
       WHERE json_extract(j.value,'$[1]') > coalesce(f.size_bytes,0)`,
    ).bind(JSON.stringify(objects)),
    db.prepare('UPDATE attachment_scan SET last_key=? WHERE id=1').bind(end),
  ]);
  if (added.meta.changes) console.warn('R2 objects exceeding recorded capacity', added.meta.changes);
}
