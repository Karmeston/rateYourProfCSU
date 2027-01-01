import { maxSupplementFileBytes } from '../../shared/community.ts';
import { detectAllowedFile } from './validation.ts';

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
