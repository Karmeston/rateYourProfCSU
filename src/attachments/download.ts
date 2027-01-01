import { inlinePreviewMimeTypes } from '../../shared/community.ts';
import type { StoredFileAccess } from './records.ts';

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
