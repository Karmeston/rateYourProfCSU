import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import app from '../src/index.ts';
import { hashAdminPassword } from '../src/admin-password.ts';
import { setupCommunity } from './helpers/community.mjs';

const password = 'synthetic-admin-password-for-tests-only';
const agentToken = 'synthetic-agent-bearer-token-at-least-32-characters';
const hash = hashAdminPassword(password);

async function setup(t) {
  const community = await setupCommunity(t);
  const allow = { limit: async () => ({ success: true }) };
  const env = {
    ...community.env,
    DB: community.db,
    ADMIN_PASSWORD_HASH: await hash,
    ADMIN_SESSION_SECRET: 'synthetic-admin-signing-secret-at-least-32-characters',
    ADMIN_AGENT_TOKEN: agentToken,
    ADMIN_LOGIN_LIMITER: allow,
    ADMIN_WRITE_LIMITER: allow,
    TRAFFIC_LIMITER: allow,
  };
  const agentRequest = (path, method = 'GET', body, token = agentToken) =>
    app.request(
      'https://rateyourclass.site/api/admin' + path,
      {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
          'CF-Connecting-IP': '192.0.2.1',
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      },
      env,
    );
  const adminRequest = (path, method = 'GET', body, cookie) =>
    app.request(
      'https://rateyourclass.site/api/admin' + path,
      {
        method,
        headers: {
          ...(cookie ? { Cookie: cookie } : {}),
          ...(method !== 'GET'
            ? { 'Content-Type': 'application/json', Origin: 'https://rateyourclass.site' }
            : {}),
          'CF-Connecting-IP': '192.0.2.1',
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      },
      env,
    );
  const loginAdmin = async () => {
    const res = await adminRequest('/login', 'POST', { password });
    assert.equal(res.status, 200);
    return res.headers.get('Set-Cookie').split(';')[0];
  };
  return { ...community, env, agentRequest, adminRequest, loginAdmin };
}

test('Agent Bearer 鉴权严格按最小权限隔离，仅开放课程资料与站内反馈', async (t) => {
  const { request: publicRequest, agentRequest, env } = await setup(t);
  // Invalid/missing token rejected
  assert.equal((await agentRequest('/overview', 'GET', undefined, 'wrong-token-at-least-32-chars-xxx')).status, 401);
  assert.equal((await agentRequest('/overview', 'GET', undefined, '')).status, 401);
  // Valid token can read overview, supplement, feedback
  assert.equal((await agentRequest('/overview')).status, 200);
  assert.equal((await agentRequest('/content?kind=supplement&status=pending')).status, 200);
  assert.equal((await agentRequest('/content?kind=feedback&status=open')).status, 200);

  // Blocked from service, audit, reviews, replies, reports
  for (const forbiddenPath of [
    '/service',
    '/audit',
    '/content?kind=course_review&status=pending',
    '/content?kind=teacher_review&status=pending',
    '/content?kind=course_reply&status=pending',
    '/content?kind=report&status=open',
    `/content/course_review/${randomUUID()}`,
    `/content/report/${randomUUID()}`,
  ]) {
    assert.equal((await agentRequest(forbiddenPath)).status, 403, `expected 403 on ${forbiddenPath}`);
  }

  // Blocked from moderating reviews/reports or using hide/restore on supplements
  const supId = randomUUID();
  await publicRequest('/api/courses/1/supplements', 'POST', {
    id: supId,
    kind: 'materials',
    body: '待审试卷',
  });
  for (const forbiddenAction of [
    { kind: 'course_review', id: randomUUID(), action: 'hide' },
    { kind: 'report', id: randomUUID(), action: 'resolve' },
    { kind: 'supplement', id: supId, action: 'hide' },
    { kind: 'supplement', id: supId, action: 'restore' },
  ]) {
    assert.equal(
      (
        await agentRequest('/moderate', 'POST', {
          ...forbiddenAction,
          revision: 0,
          reason: '越权测试',
          requestId: randomUUID(),
        })
      ).status,
      403,
    );
  }

  // Disabled when ADMIN_AGENT_TOKEN is unset
  env.ADMIN_AGENT_TOKEN = undefined;
  assert.equal((await agentRequest('/overview')).status, 401);
});

test('Agent 可按课程查重附件 sha256、审核资料与站内反馈，审计日志记录为 agent', async (t) => {
  const { db, request: publicRequest, agentRequest, adminRequest, loginAdmin } = await setup(t);
  const existingSup = randomUUID();
  const pendingSup = randomUUID();
  const otherCourseSup = randomUUID();
  const sharedHash = 'a'.repeat(64);

  // Create supplements on course 1 and course 2
  for (const [courseId, id, body] of [
    [1, existingSup, '已有公开试卷'],
    [1, pendingSup, '重复上传试卷'],
    [2, otherCourseSup, '另一门课资料'],
  ]) {
    assert.equal(
      (await publicRequest(`/api/courses/${courseId}/supplements`, 'POST', { id, kind: 'materials', body })).status,
      202,
    );
  }
  // Attach ready files with identical sha256 on course 1 supplements
  for (const [supId, name] of [
    [existingSup, '2025期末.pdf'],
    [pendingSup, '2025期末副本.pdf'],
  ]) {
    await db
      .prepare(
        `INSERT INTO course_supplement_files
          (id, supplement_id, course_id, visitor_id, r2_key, original_name, content_type, size_bytes, sha256, position, storage_state)
         VALUES (?, ?, 1, '00000000-0000-4000-8000-000000000001', ?, ?, 'application/pdf', 1234, ?, 0, 'ready')`,
      )
      .bind(randomUUID(), supId, `test/${supId}.pdf`, name, sharedHash)
      .run();
  }

  // Approve existingSup as agent (no browser Origin header needed for Bearer token)
  assert.equal(
    (
      await agentRequest('/moderate', 'POST', {
        kind: 'supplement',
        id: existingSup,
        action: 'approve',
        revision: 0,
        reason: '[dot] 核对为期末试卷PDF，无重复',
        requestId: randomUUID(),
      })
    ).status,
    200,
  );

  // Filter published supplements by courseId=1 and inspect sha256
  const courseOnePublished = await (
    await agentRequest('/content?kind=supplement&status=published&courseId=1')
  ).json();
  assert.equal(courseOnePublished.total, 1);
  assert.equal(courseOnePublished.items[0].id, existingSup);
  assert.equal(courseOnePublished.items[0].files[0].sha256, sharedHash);

  // Pending supplement also exposes sha256 so agent detects duplicate cleanly
  const courseOnePending = await (
    await agentRequest('/content?kind=supplement&status=pending&courseId=1')
  ).json();
  assert.equal(courseOnePending.total, 1);
  assert.equal(courseOnePending.items[0].id, pendingSup);
  assert.equal(courseOnePending.items[0].files[0].sha256, sharedHash);

  // Invalid courseId usage rejected
  assert.equal((await agentRequest('/content?kind=feedback&status=open&courseId=1')).status, 400);

  // Reject duplicate supplement as agent
  assert.equal(
    (
      await agentRequest('/moderate', 'POST', {
        kind: 'supplement',
        id: pendingSup,
        action: 'reject',
        revision: 0,
        reason: '[dot] 与已公开附件 sha256 完全重复',
        requestId: randomUUID(),
      })
    ).status,
    200,
  );

  // Submit and triage site feedback as agent
  const fbId = randomUUID();
  assert.equal(
    (await publicRequest('/api/feedback', 'POST', { id: fbId, target: '高数', body: '乱码测试' })).status,
    202,
  );
  assert.equal(
    (
      await agentRequest('/moderate', 'POST', {
        kind: 'feedback',
        id: fbId,
        action: 'dismiss',
        revision: 0,
        reason: '[dot] 无效测试内容',
        requestId: randomUUID(),
      })
    ).status,
    200,
  );

  // Web admin sees actor === 'agent' in audit log
  const cookie = await loginAdmin();
  const audit = await (await adminRequest('/audit', 'GET', undefined, cookie)).json();
  assert.equal(audit.total, 3);
  assert.ok(audit.items.every((row) => row.actor === 'agent'));
});
