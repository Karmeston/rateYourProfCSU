import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import app from '../src/index.ts';
import { hashAdminPassword } from '../src/admin-password.ts';
import { setupCommunity } from './helpers/community.mjs';

const password = 'synthetic-admin-password-for-tests-only';
const hash = hashAdminPassword(password);

async function setup(t) {
  const community = await setupCommunity(t);
  const allow = { limit: async () => ({ success: true }) };
  const env = {
    ...community.env,
    DB: community.db,
    ADMIN_PASSWORD_HASH: await hash,
    ADMIN_SESSION_SECRET: 'synthetic-admin-signing-secret-at-least-32-characters',
    ADMIN_LOGIN_LIMITER: allow,
    ADMIN_WRITE_LIMITER: allow,
    TRAFFIC_LIMITER: allow,
  };
  const postFeedback = (body, cookie = community.owner, extra = {}) =>
    app.request(
      'http://localhost/api/feedback',
      {
        method: 'POST',
        headers: {
          ...(cookie ? { Cookie: cookie } : {}),
          'Content-Type': 'application/json',
          Origin: 'http://localhost',
          ...extra,
        },
        body: JSON.stringify(body),
      },
      env,
    );
  const adminRequest = (path, method = 'GET', body, cookie, extra = {}) =>
    app.request(
      'https://example.test/api/admin' + path,
      {
        method,
        headers: {
          ...(cookie ? { Cookie: cookie } : {}),
          ...(method !== 'GET'
            ? { 'Content-Type': 'application/json', Origin: 'https://example.test' }
            : {}),
          'CF-Connecting-IP': '192.0.2.1',
          ...extra,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      },
      env,
    );
  const login = async () => {
    const response = await adminRequest('/login', 'POST', { password });
    assert.equal(response.status, 200);
    return response.headers.get('Set-Cookie').split(';')[0];
  };
  return { ...community, env, postFeedback, adminRequest, login };
}

test('站内反馈校验身份、来源与字段边界，支持原样重试幂等与冲突拦截', async (t) => {
  const { postFeedback, other } = await setup(t);
  const id = randomUUID();
  assert.equal((await postFeedback({ id, body: '无访客标识' }, null)).status, 401);
  assert.equal(
    (await postFeedback({ id, body: '跨站来源' }, undefined, { Origin: 'https://other.test' }))
      .status,
    403,
  );
  for (const invalid of [
    { id: 'not-a-uuid', body: '非法编号' },
    { id: randomUUID(), body: '   ' },
    { id: randomUUID(), body: 'a'.repeat(2001) },
    { id: randomUUID(), target: 'a'.repeat(121), body: '合法正文' },
    { id: randomUUID(), body: '多出未知字段', extra: true },
  ])
    assert.equal((await postFeedback(invalid)).status, 400);

  const first = await postFeedback({ id, target: '  统计数据分析  ', body: '希望补上开课学期' });
  assert.equal(first.status, 202);
  assert.equal(first.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await first.json(), { received: true });

  // Same UUID + identical normalized payload is idempotent
  assert.equal(
    (await postFeedback({ id, target: '统计数据分析', body: '希望补上开课学期' })).status,
    202,
  );
  // Mutated payload or different visitor with same UUID returns 409
  assert.equal(
    (await postFeedback({ id, target: '统计数据分析', body: '修改后的内容' })).status,
    409,
  );
  assert.equal(
    (await postFeedback({ id, target: '统计数据分析', body: '希望补上开课学期' }, other)).status,
    409,
  );
  // Whitespace-only optional target is accepted as null
  assert.equal(
    (await postFeedback({ id: randomUUID(), target: '   ', body: '不填相关课程也能提交' })).status,
    202,
  );
});

test('站内反馈直达后台概况与审核队列，支持搜索、标记处理与版本冲突保护', async (t) => {
  const { db, postFeedback, adminRequest, login } = await setup(t);
  const firstId = randomUUID();
  const secondId = randomUUID();
  assert.equal(
    (await postFeedback({ id: firstId, target: '高等数学A', body: '课号与教务系统不一致' })).status,
    202,
  );
  assert.equal(
    (await postFeedback({ id: secondId, body: '希望支持按学分排序' })).status,
    202,
  );

  const cookie = await login();
  const overviewBefore = await (await adminRequest('/overview', 'GET', undefined, cookie)).json();
  assert.equal(overviewBefore.content.openFeedback, 2);

  const list = await (
    await adminRequest('/content?kind=feedback&status=open', 'GET', undefined, cookie)
  ).json();
  assert.equal(list.total, 2);
  assert.ok(!JSON.stringify(list).includes('visitor_id'));

  const searched = await (
    await adminRequest(
      `/content?kind=feedback&status=open&q=${encodeURIComponent('高等数学')}`,
      'GET',
      undefined,
      cookie,
    )
  ).json();
  assert.equal(searched.total, 1);
  assert.equal(searched.items[0].id, firstId);
  assert.equal(searched.items[0].name, '高等数学A');
  assert.deepEqual(searched.items[0].actions, ['resolve', 'dismiss']);

  // Invalid status for feedback kind returns 400
  assert.equal(
    (await adminRequest('/content?kind=feedback&status=published', 'GET', undefined, cookie))
      .status,
    400,
  );

  const resolveReq = {
    kind: 'feedback',
    id: firstId,
    action: 'resolve',
    revision: 0,
    reason: '已核对教务方案并安排更新',
    requestId: randomUUID(),
  };
  assert.equal((await adminRequest('/moderate', 'POST', resolveReq, cookie)).status, 200);
  // Idempotent retry
  assert.equal((await adminRequest('/moderate', 'POST', resolveReq, cookie)).status, 200);
  // Stale revision rejected
  assert.equal(
    (
      await adminRequest(
        '/moderate',
        'POST',
        { ...resolveReq, action: 'dismiss', requestId: randomUUID() },
        cookie,
      )
    ).status,
    409,
  );

  assert.equal(
    (await db.prepare('SELECT status, revision FROM site_feedback WHERE id = ?').bind(firstId).first())
      .status,
    'resolved',
  );
  const overviewAfter = await (await adminRequest('/overview', 'GET', undefined, cookie)).json();
  assert.equal(overviewAfter.content.openFeedback, 1);

  const resolvedList = await (
    await adminRequest('/content?kind=feedback&status=resolved', 'GET', undefined, cookie)
  ).json();
  assert.equal(resolvedList.total, 1);
  assert.equal(resolvedList.items[0].id, firstId);
});
