import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { getPlatformProxy } from 'wrangler';
import app from '../src/index.ts';
import { detectAllowedFile } from '../src/attachments/validation.ts';
import { cancelUpload, maintainAttachments, pruneSupplementFiles, reconcileAttachments } from '../src/attachments/maintenance.ts';
import { hashAdminPassword } from '../src/admin-password.ts';
import { migrate } from './helpers/database.mjs';
import { issueCookie, visitorEnv } from './helpers/visitor.mjs';

const samplePdf = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
const samplePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const sampleJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]);
const sampleWebp = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
const sampleZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
const sampleOle = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);

test('文件魔数与扩展名严格匹配白名单，拒绝伪造和危险类型', () => {
  assert.equal(detectAllowedFile('高等代数期末.pdf', samplePdf)?.contentType, 'application/pdf');
  assert.equal(detectAllowedFile('page1.PNG', samplePng)?.contentType, 'image/png');
  assert.equal(detectAllowedFile('photo.jpg', sampleJpg)?.contentType, 'image/jpeg');
  assert.equal(detectAllowedFile('scan.webp', sampleWebp)?.contentType, 'image/webp');
  assert.equal(
    detectAllowedFile('提纲.docx', sampleZip)?.contentType,
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
  assert.equal(
    detectAllowedFile('课件.pptx', sampleZip)?.contentType,
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  );
  assert.equal(detectAllowedFile('历年合集.zip', sampleZip)?.contentType, 'application/zip');
  assert.equal(detectAllowedFile('旧版试卷.doc', sampleOle)?.contentType, 'application/msword');
  assert.equal(
    detectAllowedFile('旧版课件.ppt', sampleOle)?.contentType,
    'application/vnd.ms-powerpoint',
  );
  for (const [name, prefix, tag] of [
    ['photo.jpg', sampleJpg, 'Exif\0\0'], ['photo.png', samplePng, 'eXIf'], ['photo.webp', sampleWebp, 'EXIF'],
  ]) assert.equal(detectAllowedFile(name, new Uint8Array([...prefix, ...Buffer.from(tag)])), null);
  // Spoofed extension or disallowed types must fail.
  const html = new TextEncoder().encode('<html><script>alert(1)</script></html>');
  assert.equal(detectAllowedFile('fake.pdf', html), null);
  assert.equal(detectAllowedFile('fake.docx', html), null);
  assert.equal(detectAllowedFile('evil.html', html), null);
  assert.equal(detectAllowedFile('icon.svg', html), null);
  assert.equal(detectAllowedFile('script.exe', sampleZip), null);
  assert.equal(detectAllowedFile('archive.rar', sampleZip), null);
  assert.equal(detectAllowedFile('noext', samplePdf), null);
});

test('往年试题 R2 上传、先审后发、后台预览、删除与定时清理（临时 D1 + R2）', async (t) => {
  const platform = await getPlatformProxy({ persist: false });
  t.after(() => platform.dispose());
  const { DB, MATERIALS_BUCKET } = platform.env;
  await migrate(DB);
  await DB.prepare('INSERT INTO courses (id, name, department, category) VALUES (1, ?, ?, ?)')
    .bind('高等代数', '数学与统计学院', 'major')
    .run();

  const password = 'test-admin-password-123456';
  const env = {
    ...visitorEnv(platform),
    ADMIN_PASSWORD_HASH: await hashAdminPassword(password),
    ADMIN_SESSION_SECRET: 'admin-session-secret-at-least-32-characters',
  };
  const cookieA = await issueCookie(env);
  const cookieB = await issueCookie(env);
  const asA = (path, init = {}) =>
    app.request(path, { ...init, headers: { Cookie: cookieA, ...init.headers } }, env);
  const asB = (path, init = {}) =>
    app.request(path, { ...init, headers: { Cookie: cookieB, ...init.headers } }, env);

  // Admin login
  const loginRes = await app.request(
    'http://localhost/api/admin/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
      body: JSON.stringify({ password }),
    },
    env,
  );
  assert.equal(loginRes.status, 200);
  const adminCookie = loginRes.headers.get('Set-Cookie').split(';')[0];
  const asAdmin = (path, init = {}) =>
    app.request(
      `http://localhost${path}`,
      { ...init, headers: { Cookie: adminCookie, Origin: 'http://localhost', ...init.headers } },
      env,
    );

  const supplementId = randomUUID();
  const pdfId = randomUUID();
  const docxId = randomUUID();
  const pngId = randomUUID();

  await t.test('提交带考试细分与答案标记的补充资料，并上传 PDF 与 DOCX 附件', async () => {
    const created = await asA('/api/courses/1/supplements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: supplementId,
        kind: 'materials',
        fileIds: [pdfId, docxId],
        examKind: 'final',
        hasAnswer: true,
        term: '2025-1',
        body: '2025 秋高等代数期末 A 卷与复习提纲',
      }),
    });
    assert.equal(created.status, 202);

    // Reject spoofed file content
    const fakeRes = await asA(`/api/courses/1/supplements/${supplementId}/files`, {
      method: 'POST',
      headers: {
        'X-File-Id': randomUUID(),
        'X-File-Name': encodeURIComponent('伪造试卷.pdf'),
      },
      body: new TextEncoder().encode('<script>alert(1)</script>'),
    });
    assert.equal(fakeRes.status, 400);

    // Reject cross-site upload
    const crossSite = await asA(`/api/courses/1/supplements/${supplementId}/files`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example',
        'X-File-Id': pdfId,
        'X-File-Name': encodeURIComponent('2025高等代数期末A卷.pdf'),
      },
      body: samplePdf,
    });
    assert.equal(crossSite.status, 403);

    // Visitor B cannot upload to Visitor A's supplement
    const stolen = await asB(`/api/courses/1/supplements/${supplementId}/files`, {
      method: 'POST',
      headers: {
        'X-File-Id': pdfId,
        'X-File-Name': encodeURIComponent('2025高等代数期末A卷.pdf'),
      },
      body: samplePdf,
    });
    assert.equal(stolen.status, 404);

    // Valid PDF upload
    const upPdf = await asA(`/api/courses/1/supplements/${supplementId}/files`, {
      method: 'POST',
      headers: {
        'X-File-Id': pdfId,
        'X-File-Name': encodeURIComponent('2025高等代数期末A卷.pdf'),
      },
      body: samplePdf,
    });
    assert.equal(upPdf.status, 201);
    const pdfPayload = await upPdf.json();
    assert.equal(pdfPayload.status, 'uploading');
    const partial = await DB.prepare('SELECT revision FROM course_supplements WHERE id=?').bind(supplementId).first();
    assert.equal((await asAdmin(`/api/admin/content/supplement/${supplementId}`)).status, 404);
    const premature = await asAdmin('/api/admin/moderate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'supplement', id: supplementId, revision: partial.revision,
        action: 'approve', requestId: randomUUID(), reason: '未完成不能审核' }),
    });
    assert.equal(premature.status, 409);
    assert.equal(pdfPayload.file.id, pdfId);
    assert.equal(pdfPayload.file.originalName, '2025高等代数期末A卷.pdf');
    assert.equal(pdfPayload.file.previewable, true);

    // Idempotent retry with same X-File-Id returns 200 without duplicating
    const retryPdf = await asA(`/api/courses/1/supplements/${supplementId}/files`, {
      method: 'POST',
      headers: {
        'X-File-Id': pdfId,
        'X-File-Name': encodeURIComponent('2025高等代数期末A卷.pdf'),
      },
      body: samplePdf,
    });
    assert.equal(retryPdf.status, 200);

    // Valid DOCX upload (non-previewable)
    const upDocx = await asA(`/api/courses/1/supplements/${supplementId}/files`, {
      method: 'POST',
      headers: {
        'X-File-Id': docxId,
        'X-File-Name': encodeURIComponent('复习提纲.docx'),
      },
      body: sampleZip,
    });
    assert.equal(upDocx.status, 201);
    assert.equal((await upDocx.json()).file.previewable, false);
  });

  await t.test('审核前仅本人与管理员可访问附件，公开访客一律 404', async () => {
    const pdfUrl = `/api/courses/1/supplements/${supplementId}/files/${pdfId}`;
    const docxUrl = `/api/courses/1/supplements/${supplementId}/files/${docxId}`;
    assert.equal((await app.request(pdfUrl, {}, env)).status, 404);
    assert.equal((await asB(pdfUrl)).status, 404);
    assert.equal((await app.request(`/api/admin/files/${pdfId}`, {}, env)).status, 401);

    // Owner can preview their own pending PDF
    const ownPdf = await asA(pdfUrl);
    assert.equal(ownPdf.status, 200);
    assert.equal(ownPdf.headers.get('Cache-Control'), 'no-store');
    assert.equal(ownPdf.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.match(ownPdf.headers.get('Content-Disposition'), /^inline;/);
    assert.deepEqual(new Uint8Array(await ownPdf.arrayBuffer()), samplePdf);

    const partial = await asA(pdfUrl, { headers: { Range: 'bytes=1-3' } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('Content-Range'), `bytes 1-3/${samplePdf.length}`);
    assert.equal(partial.headers.get('Content-Length'), '3');
    assert.equal(await partial.text(), 'PDF');
    assert.equal((await asB(pdfUrl, { headers: { Range: 'bytes=1-3' } })).status, 404);
    const invalid = await asA(pdfUrl, { headers: { Range: 'bytes=999-' } });
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get('Content-Range'), `bytes */${samplePdf.length}`);
    const suffix = await asAdmin(`/api/admin/files/${pdfId}`, { headers: { Range: 'bytes=-4' } });
    assert.equal(await suffix.text(), 'EOF\n');
    const changed = await asA(pdfUrl, { headers: { Range: 'bytes=1-', 'If-Range': '"different"' } });
    assert.equal(changed.status, 200);
    assert.deepEqual(new Uint8Array(await changed.arrayBuffer()), samplePdf);

    // DOCX is always forced attachment even without ?download=1
    const ownDocx = await asA(docxUrl);
    assert.equal(ownDocx.status, 200);
    assert.match(ownDocx.headers.get('Content-Disposition'), /^attachment;/);
    assert.match(ownDocx.headers.get('Content-Security-Policy'), /sandbox/);

    // Admin queue returns exam metadata + files, and admin can preview pending files
    const queue = await (await asAdmin('/api/admin/content?kind=supplement&status=pending')).json();
    const item = queue.items.find((row) => row.id === supplementId);
    assert.equal(item.examKind, 'final');
    assert.equal(item.hasAnswer, true);
    assert.equal(item.files.length, 2);

    const adminPdf = await asAdmin(`/api/admin/files/${pdfId}`);
    assert.equal(adminPdf.status, 200);
    assert.deepEqual(new Uint8Array(await adminPdf.arrayBuffer()), samplePdf);
  });

  await t.test('审核通过后公开可读；追加附件自动转待审，隐藏或删除附件立即 404', async () => {
    const queue = await (await asAdmin('/api/admin/content?kind=supplement&status=pending')).json();
    const item = queue.items.find((row) => row.id === supplementId);
    const approveRes = await asAdmin('/api/admin/moderate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'supplement',
        id: supplementId,
        action: 'approve',
        revision: item.revision,
        reason: '核对试卷内容清晰无误',
        requestId: randomUUID(),
      }),
    });
    assert.equal(approveRes.status, 200);

    // Public list includes files
    const pubList = await (await app.request('/api/courses/1/supplements', {}, env)).json();
    assert.equal(pubList.supplements.length, 1);
    assert.equal(pubList.supplements[0].examKind, 'final');
    assert.equal(pubList.supplements[0].hasAnswer, true);
    assert.equal(pubList.supplements[0].files.length, 2);

    // Public download succeeds with public cache header
    const pdfUrl = `/api/courses/1/supplements/${supplementId}/files/${pdfId}`;
    const pubPdf = await app.request(pdfUrl, {}, env);
    assert.equal(pubPdf.status, 200);
    assert.equal(pubPdf.headers.get('Cache-Control'), 'no-store');
    assert.match(pubPdf.headers.get('Content-Disposition'), /^inline;/);

    const forcedDownload = await app.request(`${pdfUrl}?download=1`, {}, env);
    assert.equal(forcedDownload.status, 200);
    assert.match(forcedDownload.headers.get('Content-Disposition'), /^attachment;/);

    // Owner appends a new PNG -> supplement resets to pending, public access immediately revoked
    const upPng = await asA(`/api/courses/1/supplements/${supplementId}/files`, {
      method: 'POST',
      headers: {
        'X-File-Id': pngId,
        'X-File-Name': encodeURIComponent('补充截图.png'),
      },
      body: samplePng,
    });
    assert.equal(upPng.status, 201);
    assert.equal((await upPng.json()).status, 'pending');
    assert.equal((await app.request(pdfUrl, {}, env)).status, 404);

    // Owner deletes DOCX file -> immediately 404 even for owner
    const delDocx = await asA(`/api/courses/1/supplements/${supplementId}/files/${docxId}`, {
      method: 'DELETE',
    });
    assert.equal(delDocx.status, 200);
    assert.equal((await asA(`/api/courses/1/supplements/${supplementId}/files/${docxId}`)).status, 404);

    // Re-approve, then verify cron cleanup removes only >7d deleted files
    const latest = await (await asAdmin(`/api/admin/content/supplement/${supplementId}`)).json();
    assert.equal(latest.item.files.length, 2); // pdf + png
    assert.equal(
      (
        await asAdmin('/api/admin/moderate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: 'supplement',
            id: supplementId,
            action: 'approve',
            revision: latest.item.revision,
            reason: '复审通过',
            requestId: randomUUID(),
          }),
        })
      ).status,
      200,
    );

    // Backdate deleted_at of docxId to 8 days ago (> 7-day retention) and run prune
    const oldTime = new Date(Date.now() - 8 * 86_400_000).toISOString();
    const deletedRow = await DB.prepare('SELECT r2_key FROM course_supplement_files WHERE id=?')
      .bind(docxId)
      .first();
    assert.ok(await MATERIALS_BUCKET.head(deletedRow.r2_key));
    await DB.prepare('UPDATE course_supplement_files SET deleted_at=? WHERE id=?')
      .bind(oldTime, docxId)
      .run();

    const pruned = await pruneSupplementFiles(DB, MATERIALS_BUCKET);
    assert.equal(pruned, 1);
    assert.equal(await MATERIALS_BUCKET.head(deletedRow.r2_key), null);
    assert.equal(
      await DB.prepare('SELECT id FROM course_supplement_files WHERE id=?').bind(docxId).first(),
      null,
    );
    // Active PDF file remains untouched in R2 and accessible publicly
    assert.equal((await app.request(pdfUrl, {}, env)).status, 200);
  });

  await t.test('上传字节预算经 QuotaGuard 精确按 KiB 扣减，超限返回 429', async () => {
    const quotaCalls = [];
    const guardedEnv = {
      ...env,
      PUBLIC_DATA_LIMITER: { limit: async () => ({ success: true }) },
      QUOTA_GUARD: {
        idFromName: (name) => name,
        get: () => ({
          fetch: async (url, init) => {
            const payload = JSON.parse(init.body);
            quotaCalls.push({ path: new URL(url).pathname, ...payload });
            if (payload.operation === 'upload') {
              return new Response(null, { status: 429, headers: { 'Retry-After': '3600' } });
            }
            return new Response(null, { status: 204 });
          },
        }),
      },
    };
    const httpsCookieA = cookieA.replace(/^csu-visitor=/, '__Host-csu-visitor=');
    const blocked = await app.request(
      `https://example.test/api/courses/1/supplements/${supplementId}/files`,
      {
        method: 'POST',
        headers: {
          Cookie: httpsCookieA,
          'CF-Connecting-IP': '192.0.2.55',
          'X-File-Id': randomUUID(),
          'X-File-Name': encodeURIComponent('超额测试.pdf'),
        },
        body: samplePdf,
      },
      guardedEnv,
    );
    assert.equal(blocked.status, 429);
    const uploadCall = quotaCalls.find((call) => call.operation === 'upload');
    assert.ok(uploadCall);
    assert.equal(uploadCall.units, 1); // samplePdf < 1 KiB -> rounds up to 1 KiB
  });

  const upload = (id, bindings = env) => app.request(
    `/api/courses/1/supplements/${supplementId}/files`,
    {
      method: 'POST',
      headers: { Cookie: cookieA, 'X-File-Id': id, 'X-File-Name': 'test.pdf' },
      body: samplePdf,
    },
    bindings,
  );
  const file = (id) => DB.prepare('SELECT * FROM course_supplement_files WHERE id=?').bind(id).first();

  await t.test('旧资料按最近隐藏时间保留七天，恢复后不清理', async () => {
    await DB.prepare("UPDATE course_supplements SET updated_at='2020-01-01' WHERE id=?")
      .bind(supplementId).run();
    const moderate = async (action) => {
      const { revision } = await DB.prepare('SELECT revision FROM course_supplements WHERE id=?')
        .bind(supplementId).first();
      const response = await asAdmin('/api/admin/moderate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'supplement', id: supplementId, action, revision,
          reason: '审核测试', requestId: randomUUID() }),
      });
      assert.equal(response.status, 200);
    };
    await moderate('hide');
    assert.equal(await pruneSupplementFiles(DB, MATERIALS_BUCKET, Date.now() + 6 * 86400000), 0);
    // Exercise a restore immediately before the cleanup claim, even after expiry.
    const restoreFirst = { prepare(sql) {
      const statement = DB.prepare(sql);
      return { bind: (...args) => ({ all: async () => {
        await moderate('restore');
        return statement.bind(...args).all();
      } }) };
    }};
    assert.equal(await pruneSupplementFiles(restoreFirst, MATERIALS_BUCKET, Date.now() + 8 * 86400000), 0);
    assert.equal(await pruneSupplementFiles(DB, MATERIALS_BUCKET, Date.now() + 8 * 86400000), 0);
    assert.ok(await MATERIALS_BUCKET.head((await file(pdfId)).r2_key));
  });

  await t.test('并发重试只有一次写入，提交后误触补偿不会删除文件', async () => {
    const id = randomUUID();
    const codes = (await Promise.all([upload(id), upload(id)])).map(r => r.status);
    assert.equal(codes.filter(code => code === 201).length, 1);
    assert.ok(codes.includes(409) || codes.includes(200));
    const row = await file(id);
    await cancelUpload(DB, MATERIALS_BUCKET, row.r2_key);
    assert.ok(await MATERIALS_BUCKET.head(row.r2_key));
    assert.equal((await file(id)).storage_state, 'ready');
    assert.equal((await file(id)).position, 1); // Reuse the removed DOCX slot.
  });

  await t.test('未完成上传不可见，中断后回收预留和对象', async () => {
    const id = randomUUID();
    assert.equal((await upload(id)).status, 201);
    const row = await file(id);
    await DB.prepare("UPDATE course_supplement_files SET storage_state='uploading' WHERE id=?").bind(id).run();
    assert.equal((await asA(`/api/courses/1/supplements/${supplementId}/files/${id}`)).status, 404);
    assert.equal(await pruneSupplementFiles(DB, MATERIALS_BUCKET, Date.now() + 2 * 86400000), 1);
    assert.equal(await file(id), null);
    assert.equal(await MATERIALS_BUCKET.head(row.r2_key), null);
  });

  await t.test('单条资料余量同时约束上传中和已完成附件', async () => {
    const fill = async (n, size) => DB.prepare(
      `INSERT INTO course_supplement_files
       (id,supplement_id,course_id,visitor_id,r2_key,original_name,content_type,size_bytes,sha256,storage_state)
       SELECT ?,supplement_id,course_id,visitor_id,?,original_name,content_type,?,sha256,'uploading'
       FROM course_supplement_files WHERE id=?`,
    ).bind(randomUUID(), 'pending/' + n, size, pdfId).run();
    const { total } = await DB.prepare('SELECT sum(size_bytes) AS total FROM course_supplement_files').first();
    await fill(0, 15 * 1024 ** 2);
    await fill(1, 15 * 1024 ** 2);
    await fill(2, 10 * 1024 ** 2 - total - samplePdf.length);
    const race = async () => {
      const ids = [randomUUID(), randomUUID()];
      const codes = (await Promise.all(ids.map(id => upload(id)))).map(r => r.status);
      assert.deepEqual([...codes].sort(), [201, 400]);
    };
    await race();
    await DB.prepare("UPDATE course_supplement_files SET size_bytes=1 WHERE storage_state='uploading'").run();
    await fill(3, 1);
    await fill(4, 1);
    await race();
    await DB.prepare("DELETE FROM course_supplement_files WHERE storage_state='uploading'").run();
  });

  await t.test('分批核对旧存储，只计入差额，不自动删除未知对象', async () => {
    const key = 'legacy/untracked.pdf';
    await MATERIALS_BUCKET.put(key, samplePdf);
    const scan = async () => {
      for (let i = 0; i < 10; i++) {
        await reconcileAttachments(DB, MATERIALS_BUCKET, 2);
        if (!(await DB.prepare('SELECT last_key FROM attachment_scan').first()).last_key) return;
      }
      assert.fail('扫描游标未重置');
    };
    await scan();
    assert.ok(await MATERIALS_BUCKET.head(key));
    const drift = () => DB.prepare('SELECT * FROM attachment_storage_drift').all();
    assert.deepEqual((await drift()).results, [{ r2_key: key, extra_bytes: samplePdf.length }]);
    await MATERIALS_BUCKET.delete(key);
    await scan();
    assert.equal((await drift()).results.length, 0);
  });

  await t.test('8 GiB 只剩一个文件的空间，并发请求只能成功一次', async () => {
    const { total } = await DB.prepare('SELECT sum(size_bytes) AS total FROM course_supplement_files').first();
    // Model unpruned objects with D1 metadata only, leaving exactly one PDF free.
    await DB.prepare(
      `WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<1024)
       INSERT INTO course_supplement_files
       (id,supplement_id,course_id,visitor_id,r2_key,original_name,content_type,size_bytes,sha256,deleted_at)
       SELECT printf('%036d',n),supplement_id,course_id,visitor_id,'fixture/'||n,original_name,
         content_type,8388608-CASE WHEN n=1 THEN ? ELSE 0 END,sha256,created_at
       FROM course_supplement_files,seq WHERE id=?`,
    ).bind(total + samplePdf.length, pdfId).run();
    const before = (await MATERIALS_BUCKET.list()).objects.length;
    const codes = (await Promise.all([upload(randomUUID()), upload(randomUUID())])).map(r => r.status);
    assert.deepEqual(codes.sort(), [201, 503]);
    assert.equal((await MATERIALS_BUCKET.list()).objects.length, before + 1);
    assert.equal((await DB.prepare('SELECT sum(size_bytes) AS total FROM course_supplement_files').first()).total, 2 ** 33);
  });

  await t.test('清理分批执行，剩余积压下轮继续，不影响有效附件', async () => {
    await DB.prepare(`UPDATE course_supplement_files SET deleted_at='2000-01-01'
      WHERE r2_key LIKE 'fixture/%'`).run();
    const batches = [];
    const bucket = {
      delete: async keys => { batches.push(keys.length); await MATERIALS_BUCKET.delete(keys); },
      list: opts => MATERIALS_BUCKET.list(opts),
    };
    await maintainAttachments(DB, bucket);
    assert.deepEqual(batches, [100, 100, 100, 100]);
    assert.equal((await DB.prepare('SELECT backlog FROM attachment_maintenance').first()).backlog, 624);
    assert.equal(await pruneSupplementFiles(DB, bucket), 400);
    assert.equal(await pruneSupplementFiles(DB, bucket), 224);
    assert.ok(await MATERIALS_BUCKET.head((await file(pdfId)).r2_key));
  });

  await t.test('拒绝超过七天才删除，R2 删除失败保留记录并重试', async () => {
    await DB.prepare("DELETE FROM course_supplement_files WHERE r2_key LIKE 'fixture/%'").run();
    const { revision } = await DB.prepare('SELECT revision FROM course_supplements WHERE id=?')
      .bind(supplementId).first();
    const result = await asAdmin('/api/admin/moderate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'supplement', id: supplementId, action: 'reject', revision,
        reason: '过期测试', requestId: randomUUID() }),
    });
    assert.equal(result.status, 200);
    const future = Date.now() + 8 * 86400000;
    const key = (await file(pdfId)).r2_key;
    const failing = { delete: async k => {
      if (k.includes(key)) throw new Error('simulated R2 failure');
      return MATERIALS_BUCKET.delete(k);
    }};
    await maintainAttachments(DB, { ...failing, list: opts => MATERIALS_BUCKET.list(opts) }, future);
    const maintenance = () => DB.prepare('SELECT * FROM attachment_maintenance').first();
    const failed = await maintenance();
    assert.ok(failed.failed > 0);
    assert.equal(failed.backlog, failed.failed);
    assert.equal(failed.errors, failed.failed);
    assert.ok(failed.last_error);
    assert.equal((await file(pdfId)).storage_state, 'deleting');
    const afterClaim = await DB.prepare('SELECT revision FROM course_supplements WHERE id=?')
      .bind(supplementId).first();
    assert.ok(afterClaim.revision > revision + 1);
    const lateRestore = await asAdmin('/api/admin/moderate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'supplement', id: supplementId, action: 'restore',
        revision: afterClaim.revision, reason: '清理期间恢复', requestId: randomUUID() }),
    });
    assert.equal(lateRestore.status, 409);
    assert.ok(await MATERIALS_BUCKET.head(key));
    await maintainAttachments(DB, MATERIALS_BUCKET, future);
    const recovered = await maintenance();
    assert.equal(recovered.removed, failed.failed);
    assert.equal(recovered.backlog, 0);
    assert.equal(recovered.failed, 0);
    const latest = await DB.prepare('SELECT bytes FROM attachment_capacity_daily ORDER BY day DESC LIMIT 1').first();
    assert.equal(latest.bytes, 0);
    assert.ok(recovered.last_success);
    assert.equal(await MATERIALS_BUCKET.head(key), null);
    assert.equal(await file(pdfId), null);
    assert.equal((await DB.prepare('SELECT bytes FROM attachment_usage').first()).bytes, 0);
  });
});
