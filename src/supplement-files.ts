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
  return { originalName, ext, contentType };
}

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function readBoundedBinary(
  request: Request,
  limit = maxSupplementFileBytes,
): Promise<{ bytes: Uint8Array<ArrayBuffer> } | { status: 400 | 413; error: string }> {
  const declared = request.headers.get('Content-Length');
  if (declared && /^\d+$/.test(declared) && Number(declared) > limit)
    return { status: 413, error: '单个文件不能超过 15 MB。' };
  const reader = request.body?.getReader();
  if (!reader) return { status: 400, error: '未收到文件内容。' };
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return { status: 413, error: '单个文件不能超过 15 MB。' };
    }
    chunks.push(value);
  }
  if (!total) return { status: 400, error: '文件内容不能为空。' };
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes };
}

export function formatSupplementFile(row: Omit<StoredFileRow, 'supplement_id'>): SupplementFile {
  return {
    id: row.id,
    originalName: row.original_name,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    previewable: inlinePreviewMimeTypes.has(row.content_type),
    created_at: row.created_at,
  };
}

export async function listSupplementFiles(db: D1Database, supplementIds: string[]) {
  const bySupplement = new Map<string, SupplementFile[]>();
  if (!supplementIds.length) return bySupplement;
  const rows = await db
    .prepare(
      `SELECT id, supplement_id, original_name, content_type, size_bytes, created_at
      FROM course_supplement_files
      WHERE supplement_id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL
      ORDER BY position ASC, created_at ASC, id ASC`,
    )
    .bind(JSON.stringify(supplementIds))
    .all<StoredFileRow>();
  for (const row of rows.results) {
    const list = bySupplement.get(row.supplement_id) ?? [];
    list.push(formatSupplementFile(row));
    bySupplement.set(row.supplement_id, list);
  }
  return bySupplement;
}

export async function readFileRecord(db: D1Database, fileId: string) {
  return db
    .prepare(
      `SELECT f.id, f.supplement_id, f.course_id, f.visitor_id, f.r2_key,
        f.original_name, f.content_type, f.size_bytes, f.deleted_at,
        s.status, s.withdrawn_at, c.is_listed
      FROM course_supplement_files f
      JOIN course_supplements s ON s.id = f.supplement_id
      JOIN courses c ON c.id = f.course_id
      WHERE f.id = ?`,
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

export async function streamSupplementFile(
  bucket: R2Bucket,
  file: Pick<StoredFileAccess, 'r2_key' | 'original_name' | 'content_type'>,
  options: { download: boolean; isPublic: boolean },
) {
  const object = await bucket.get(file.r2_key);
  if (!object) return new Response(JSON.stringify({ error: '附件不存在' }), {
    status: 404,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
  const inline = !options.download && inlinePreviewMimeTypes.has(file.content_type);
  const headers = new Headers();
  headers.set('Content-Type', file.content_type);
  headers.set('Content-Length', String(object.size));
  headers.set('Content-Disposition', contentDisposition(file.original_name, inline));
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set(
    'Content-Security-Policy',
    inline
      ? "default-src 'none'; img-src 'self'; object-src 'self'; frame-ancestors 'none'"
      : "default-src 'none'; sandbox",
  );
  headers.set('Cache-Control', options.isPublic ? 'public, max-age=86400' : 'no-store');
  if (!options.isPublic) headers.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(object.body, { status: 200, headers });
}

// Daily cron cleanup: physically remove R2 objects for files deleted, rejected, or withdrawn > 30 days ago.
export async function pruneSupplementFiles(
  db: D1Database,
  bucket: R2Bucket | undefined,
  now = Date.now(),
) {
  if (!bucket) return 0;
  const cutoff = new Date(now - 30 * 86_400_000).toISOString();
  const stale = await db
    .prepare(
      `SELECT f.id, f.r2_key
      FROM course_supplement_files f
      JOIN course_supplements s ON s.id = f.supplement_id
      WHERE (f.deleted_at IS NOT NULL AND f.deleted_at < ?)
         OR (s.withdrawn_at IS NOT NULL AND s.withdrawn_at < ?)
         OR (s.status = 'rejected' AND coalesce(s.updated_at, s.created_at) < ?)
      ORDER BY f.created_at ASC
      LIMIT 50`,
    )
    .bind(cutoff, cutoff, cutoff)
    .all<{ id: string; r2_key: string }>();
  let removed = 0;
  for (const row of stale.results) {
    try {
      await bucket.delete(row.r2_key);
      await db.prepare('DELETE FROM course_supplement_files WHERE id = ?').bind(row.id).run();
      removed++;
    } catch {
      // Leave failed deletions for the next scheduled pass.
    }
  }
  return removed;
}
