import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { prepareAttachment } from '../src/attachments/upload.ts';
import { maxSupplementFileBytes } from '../shared/community.ts';

test('文件大小声明与实际数据不一致时拒绝，未知大小仍有上限', async () => {
  const prepare = (body, headers) => prepareAttachment(
    new Request('https://local.test', { method: 'POST', headers, body }), 'exam.pdf',
  );
  assert.equal((await prepare('%PDF-', { 'Content-Length': '4' })).status, 400);
  assert.equal((await prepare('%PDF-', { 'Content-Length': '7' })).status, 400);
  assert.equal((await prepare(new Uint8Array(maxSupplementFileBytes + 1))).status, 413);
  assert.equal((await prepare('%PDF-')).size, 5);
});

test('Workers 原生流按背压写入 15 MiB PDF，校验 R2 字节与摘要', { timeout: 30000 }, async t => {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { prepareAttachment, AttachmentSizeError } from './src/attachments/upload.ts';
        export default {
          async fetch(req, env) {
            const upload = await prepareAttachment(req, 'exam.pdf');
            if ('error' in upload) return Response.json(upload, { status: upload.status });
            let streamed = false;
            const bucket = { put(key, body, options) {
              streamed = body instanceof ReadableStream;
              return env.FILES.put(key, body, options);
            }};
            try {
              const hash = await upload.save(bucket, 'exam');
              return Response.json({ streamed, hash, size: upload.size });
            } catch (error) {
              if (error instanceof AttachmentSizeError) return new Response(null, { status: 400 });
              throw error;
            }
          },
        };`,
    },
    format: 'esm', bundle: true, write: false,
  });
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text, r2Buckets: ['FILES'],
    compatibilityDate: '2026-09-11',
  }));
  t.after(() => mf.dispose());
  const bytes = Buffer.alloc(maxSupplementFileBytes, 37);
  bytes.write('%PDF-1.4');
  for (const claimed of [70000, 90000]) {
    const rejected = await mf.dispatchFetch('http://localhost/', {
      method: 'POST', headers: { 'X-File-Size': String(claimed) }, body: bytes.subarray(0, 80000),
    });
    assert.equal(rejected.status, 400);
  }
  const result = await mf.dispatchFetch('http://localhost/', { method: 'POST', headers: { 'X-File-Size': String(bytes.length) }, body: bytes });
  const hash = createHash('sha256').update(bytes).digest('hex');
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { streamed: true, hash, size: bytes.length });
  const saved = await (await mf.getR2Bucket('FILES')).get('exam');
  assert.equal(saved.size, bytes.length);
  assert.equal(createHash('sha256').update(new Uint8Array(await saved.arrayBuffer())).digest('hex'), hash);
});
