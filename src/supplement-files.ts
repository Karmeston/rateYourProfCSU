import {
  inlinePreviewMimeTypes,
  maxSupplementFileBytes,
  type SupplementFile,
} from '../shared/community.ts';

type StoredFileRow = {
  id: string;
  supplement_id: string;
  original_name: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
  sha256?: string;
};

export type StoredFileAccess = {
  id: string;
  supplement_id: string;
  course_id: number;
  visitor_id: string;
  r2_key: string;
  original_name: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  status: string;
  withdrawn_at: string | null;
  is_listed: number;
  deleted_at: string | null;
};

const mimeByExtension: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
};

function hasPrefix(bytes: Uint8Array, signature: readonly number[]) {
  if (bytes.length < signature.length) return false;
  for (let i = 0; i < signature.length; i++) if (bytes[i] !== signature[i]) return false;
  return true;
}

function matchesMagic(ext: string, bytes: Uint8Array) {
  switch (ext) {
    case '.pdf':
      return hasPrefix(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
    case '.jpg':
    case '.jpeg':
      return hasPrefix(bytes, [0xff, 0xd8, 0xff]);
    case '.png':
      return hasPrefix(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case '.webp':
      return (
        bytes.length >= 12 &&
        hasPrefix(bytes, [0x52, 0x49, 0x46, 0x46]) &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      );
    case '.docx':
    case '.pptx':
      return hasPrefix(bytes, [0x50, 0x4b, 0x03, 0x04]);
    case '.zip':
      return (
        hasPrefix(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
        hasPrefix(bytes, [0x50, 0x4b, 0x05, 0x06])
      );
    case '.doc':
    case '.ppt':
      return hasPrefix(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    default:
      return false;
  }
}

export function sanitizeFileName(raw: string): string | null {
  const leaf = raw
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    ?.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '')
    .trim();
  if (!leaf || leaf.length > 200) return null;
  return leaf;
}

export function detectAllowedFile(rawName: string, bytes: Uint8Array) {
  const originalName = sanitizeFileName(rawName);
  if (!originalName) return null;
  const dot = originalName.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = originalName.slice(dot).toLowerCase();
  const contentType = mimeByExtension[ext];
  if (!contentType || !matchesMagic(ext, bytes)) return null;
  // Reject EXIF signatures from older clients too, including PNG eXIf and WebP EXIF.
  if (contentType.startsWith('image/')) {
    for (let i = 0; i + 3 < bytes.length; i++) {
      if (bytes[i + 1] !== 0x58 && bytes[i + 1] !== 0x78) continue;
      const tag = String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]);
      if (tag === 'eXIf' || tag === 'EXIF' ||
          (tag === 'Exif' && bytes[i + 4] === 0 && bytes[i + 5] === 0)) return null;
    }
  }
  return { originalName, ext, contentType };
}

function digestHex(digest: ArrayBuffer) {
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export class AttachmentSizeError extends Error {}

type Upload = {
  size: number;
  detected: NonNullable<ReturnType<typeof detectAllowedFile>>;
  save: (bucket: R2Bucket, key: string) => Promise<string>;
  cancel: () => Promise<void>;
};

const invalidFile = { status: 400, error: '附件格式或内容不符，请检查文件并移除图片元数据。' } as const;
const tooLarge = { status: 413, error: '单个文件不能超过 15 MB。' } as const;

// Inspect photos in full before they can reach R2. For unknown sizes, bound the
// buffer before reserving capacity. Avoid retaining chunks alongside a second copy.
export async function prepareAttachment(request: Request, name: string): Promise<
  Upload | { status: 400 | 413; error: string }
> {
  // Some proxies omit Content-Length. The client hint is never trusted without
  // verifying the byte count via the fixed-length sink or bounded buffer.
  const header = request.headers.get('Content-Length') ?? request.headers.get('X-File-Size');
  if (header !== null && !/^\d+$/.test(header)) return invalidFile;
  const size = header === null ? undefined : Number(header);
  if (size !== undefined && size > maxSupplementFileBytes) return tooLarge;
  if (size === 0 || !request.body) return invalidFile;
  const reader = request.body.getReader();
  const cancel = () => reader.cancel().catch(() => {});
  const { DigestStream: Digest } = crypto as Crypto & { DigestStream?: typeof DigestStream };
  const streaming = size !== undefined && size > 64 * 1024 &&
    /\.(pdf|docx?|pptx?|zip)$/i.test(name) &&
    typeof FixedLengthStream !== 'undefined' && typeof Digest === 'function';
  if (!streaming) {
    let buffer = new Uint8Array(size ?? 65536);
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const next = total + value.length;
      if (next > (size ?? maxSupplementFileBytes)) {
        await cancel();
        return next > maxSupplementFileBytes ? tooLarge : invalidFile;
      }
      if (next > buffer.length) {
        const larger = new Uint8Array(Math.min(maxSupplementFileBytes, Math.max(next, buffer.length * 2)));
        larger.set(buffer);
        buffer = larger;
      }
      buffer.set(value, total);
      total = next;
    }
    if (!total || (size !== undefined && total !== size)) return invalidFile;
    const bytes = buffer.subarray(0, total);
    const detected = detectAllowedFile(name, bytes);
    if (!detected) return invalidFile;
    return {
      size: total, detected, cancel,
      async save(bucket, key) {
        const sha = digestHex(await crypto.subtle.digest('SHA-256', bytes));
        await bucket.put(key, bytes, { httpMetadata: { contentType: detected.contentType } });
        return sha;
      },
    };
  }

  // Retain only the signature and the remainder of the first network chunk.
  const prefix = new Uint8Array(12);
  let filled = 0;
  let rest: Uint8Array | undefined;
  while (filled < prefix.length) {
    const { done, value } = await reader.read();
    if (done) return invalidFile;
    const n = Math.min(value.length, prefix.length - filled);
    prefix.set(value.subarray(0, n), filled);
    filled += n;
    rest = value.subarray(n);
  }
  const detected = detectAllowedFile(name, prefix);
  if (!detected) {
    await cancel();
    return invalidFile;
  }
  return {
    size, detected, cancel,
    async save(bucket, key) {
      const sink = new FixedLengthStream(size);
      const hash = new Digest('SHA-256');
      const digest = hash.getWriter();
      const output = sink.writable.getWriter();
      const put = bucket.put(key, sink.readable, { httpMetadata: { contentType: detected.contentType } });
      // Apply backpressure to both consumers instead of teeing into an unbounded queue.
      let written = 0;
      const write = async (chunk: Uint8Array) => {
        written += chunk.byteLength;
        if (written > size) throw new AttachmentSizeError();
        await digest.write(chunk);
        await output.write(chunk);
      };
      const pump = async () => {
        await write(prefix);
        if (rest?.length) await write(rest);
        rest = undefined;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          await write(value);
        }
        if (written !== size) throw new AttachmentSizeError();
        await digest.close();
        await output.close();
      };
      const pumping = pump();
      try {
        const [, , sha] = await Promise.all([put, pumping, hash.digest]);
        return digestHex(sha);
      } catch (error) {
        await Promise.allSettled([cancel(), digest.abort(error), output.abort(error), put, pumping]);
        throw error;
      }
    },
  };
}

export function formatSupplementFile(
  row: Omit<StoredFileRow, 'supplement_id'>,
  includeHash = false,
): SupplementFile {
  return {
    id: row.id,
    originalName: row.original_name,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    previewable: inlinePreviewMimeTypes.has(row.content_type),
    created_at: row.created_at,
    ...(includeHash && row.sha256 ? { sha256: row.sha256 } : {}),
  };
}

export async function listSupplementFiles(
  db: D1Database,
  supplementIds: string[],
  includeHash = false,
) {
  const bySupplement = new Map<string, SupplementFile[]>();
  if (!supplementIds.length) return bySupplement;
  const rows = await db
    .prepare(
      `SELECT id, supplement_id, original_name, content_type, size_bytes, created_at${includeHash ? ', sha256' : ''}
      FROM course_supplement_files
      WHERE supplement_id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL AND storage_state='ready'
      ORDER BY position ASC, created_at ASC, id ASC`,
    )
    .bind(JSON.stringify(supplementIds))
    .all<StoredFileRow>();
  for (const row of rows.results) {
    const list = bySupplement.get(row.supplement_id) ?? [];
    list.push(formatSupplementFile(row, includeHash));
    bySupplement.set(row.supplement_id, list);
  }
  return bySupplement;
}

export async function readFileRecord(db: D1Database, fileId: string) {
  return db
    .prepare(
      `SELECT f.id, f.supplement_id, f.course_id, f.visitor_id, f.r2_key,
        f.original_name, f.content_type, f.size_bytes, f.sha256, f.deleted_at,
        s.status, s.withdrawn_at, c.is_listed
      FROM course_supplement_files f
      JOIN course_supplements s ON s.id = f.supplement_id
      JOIN courses c ON c.id = f.course_id
      WHERE f.id = ? AND f.storage_state='ready'`,
    )
    .bind(fileId)
    .first<StoredFileAccess>();
}

function contentDisposition(name: string, inline: boolean) {
  const fallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'material';
  const encoded = encodeURIComponent(name).replace(
    /[!'()*]/g,
    (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

// A single byte range covers PDF viewers and resumable downloads. Ignore multipart requests.
function byteRange(header: string | null, size: number) {
  if (!header || !/^bytes=/i.test(header) || header.includes(',')) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { offset: start, length: end - start + 1 } : null;
}

export async function streamSupplementFile(
  bucket: R2Bucket,
  file: StoredFileAccess,
  options: { download: boolean; isPublic: boolean; request: Request },
) {
  const etag = `"${file.sha256}"`;
  const requestHeaders = options.request.headers;
  const validator = requestHeaders.get('If-Range');
  const range = validator && validator !== etag
    ? undefined : byteRange(requestHeaders.get('Range'), file.size_bytes);
  if (range === null) return new Response(null, {
    status: 416,
    headers: { 'Content-Range': `bytes */${file.size_bytes}`, 'Cache-Control': 'no-store' },
  });
  const object = await bucket.get(file.r2_key, { range });
  if (!object) return new Response(JSON.stringify({ error: '附件不存在' }), {
    status: 404,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
  const inline = !options.download && inlinePreviewMimeTypes.has(file.content_type);
  const headers = new Headers();
  headers.set('Content-Type', file.content_type);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('ETag', etag);
  headers.set('Content-Length', String(range?.length ?? object.size));
  if (range) headers.set('Content-Range',
    `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`);
  headers.set('Content-Disposition', contentDisposition(file.original_name, inline));
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set(
    'Content-Security-Policy',
    inline
      ? "default-src 'none'; img-src 'self'; object-src 'self'; frame-ancestors 'none'"
      : "default-src 'none'; sandbox",
  );
  headers.set('Cache-Control', 'no-store');
  if (!options.isPublic) headers.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(object.body, { status: range ? 206 : 200, headers });
}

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
