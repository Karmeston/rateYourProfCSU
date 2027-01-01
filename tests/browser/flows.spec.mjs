import { test, expect } from '@playwright/test';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const pdf = name => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') });
const prodURL = `http://127.0.0.1:${process.env.E2E_PROD_PORT ?? 18718}`;

test('手机搜索、评价修改与撤回、返回保留搜索条件', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/courses');
  const search = page.locator('#course-search');
  await search.fill('代数');
  await search.press('Enter');
  await expect(page).toHaveURL(/q=/);
  await page.locator('a[href^="#/courses/1?"]').first().click();
  for (const edit of [false, true]) {
    await button(page, edit ? '修改我的评价' : '写评价').click();
    const dialog = page.locator('dialog[open]');
    if (!edit) {
      await dialog.getByLabel('任课教师（选填）').fill('王老师');
      await dialog.getByLabel('年份（选填）').selectOption({ label: '2026年' });
    }
    await dialog.getByLabel('5 星', { exact: true }).click();
    await dialog.locator('textarea').fill(edit ? '课程内容很充实，例题丰富' : '课程内容很充实');
    await button(dialog, edit ? '保存修改' : '发布评价').click();
    await button(dialog, '完成').click();
  }
  await expect(page.getByText(/任课教师：王老师 · 2026年/).first()).toBeVisible();
  await button(page, '撤回评价').click();
  await button(page, '确认撤回').click();
  await expect(page.getByText(/已撤回，不计入评分/)).toBeVisible();
  await page.getByText('返回课程列表').click();
  await expect(search).toHaveValue('代数');
});

test('图片处理失败不上传，多附件中断重试后才可审核、隐藏和恢复', async ({ page, context }) => {
  await page.goto('/#/courses/1');
  await button(page, '上传资料').click();
  const input = page.locator('#supplement-file-input');
  let uploads = 0;
  let sentImage;
  await page.route('**/supplements/*/files', route => {
    uploads++;
    if (uploads === 1) sentImage = route.request().postDataBuffer();
    return uploads === 2 ? route.abort() : route.continue();
  });
  await input.setInputFiles({ name: 'bad.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([255,216,255]) });
  await button(page, '提交资料').click();
  await expect(page.getByText(/图片去除元数据失败/)).toBeVisible();
  expect(uploads).toBe(0);
  await button(page, '移除').click();
  const jpeg = Buffer.from(await page.evaluate(() =>
    document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]), 'base64');
  const metadata = Buffer.from('Exif\0\0private-gps-marker');
  const photo = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([255, 225, 0, metadata.length + 2]),
    metadata, jpeg.subarray(2)]);
  await input.setInputFiles([{ name: 'first.jpg', mimeType: 'image/jpeg', buffer: photo }, pdf('second.pdf')]);
  await page.locator('dialog textarea').fill('两份试题');
  await button(page, '提交资料').click();
  await expect(button(page, '重试上传剩余附件')).toBeEnabled();
  expect(sentImage.includes(metadata)).toBe(false);
  const admin = await context.newPage();
  await admin.goto('/#/admin');
  await admin.locator('input[type=password]').fill('browser-local-test-only');
  await button(admin, '登录后台').click();
  await expect(admin.getByRole('heading', { name: '附件存储与清理' })).toBeVisible();
  await expect(admin.locator('.storage-panel progress')).toHaveAttribute('max', String(2 ** 33));
  await button(admin, '课程资料').click();
  await expect(admin.getByText('共 0 条记录')).toBeVisible();
  await button(page, '重试上传剩余附件').click();
  await button(page, '完成').click();
  expect(uploads).toBe(3);
  await button(admin, '刷新').click();
  for (const [status, action] of [['pending','approve'], ['published','hide'], ['rejected','restore']]) {
    await admin.locator('.admin-toolbar select').selectOption(status);
    const item = admin.locator('.admin-items li').first();
    await expect(item).toContainText('second.pdf');
    await item.locator('select').selectOption(action);
    await item.locator('textarea').fill('核查资料');
    await button(item, '确认处理').click();
    await expect(admin.getByText('共 0 条记录')).toBeVisible();
  }
});

test('静态目录在评分请求失败时保留分页并可重试', async ({ page }) => {
  await page.route('**/api/courses/ratings', route => route.abort(), { times: 1 });
  await page.goto(`${prodURL}/#/courses?sort=rating`);
  await expect(page.getByText(/评分排序暂不可用/)).toBeVisible();
  await expect(page.locator('.course-list > li')).toHaveCount(24);
  const retry = page.waitForResponse('**/api/courses/ratings');
  await button(page, '重试').click();
  expect((await retry).ok()).toBe(true);
  await expect(page.getByText(/评分排序暂不可用/)).toHaveCount(0);
  await expect(page.locator('.pagination')).toContainText(/^上一页1 \/ \d+下一页$/);
  await page.getByRole('link', { name: '下一页' }).click();
  await expect(page).toHaveURL(/offset=24/);
  await expect(page.locator('.pagination')).toContainText(/^上一页2 \/ \d+下一页$/);
  await page.locator('.course-list a').first().click();
  await page.getByText('返回课程列表').click();
  await expect(page).toHaveURL(/sort=rating.*offset=24/);
});

test('生产目录普通排序可重试，详情往返仅解析一份快照', async ({ page }) => {
  let snapshots = 0;
  await page.route('**/public-directory-*.json', route => {
    snapshots++;
    return route.continue();
  });
  await page.route('**/api/courses/ratings', route => route.abort(), { times: 1 });
  await page.goto(`${prodURL}/#/courses`);
  await expect(page.getByText(/评分暂不可用/)).toBeVisible();
  await button(page, '重试').click();
  await expect(page.getByText(/评分暂不可用/)).toHaveCount(0);
  await page.locator('.course-list a').first().click();
  await page.getByText('返回课程列表').click();
  await expect(page.locator('.course-list > li')).toHaveCount(24);
  expect(snapshots).toBe(1);
});

test('目录下载失败可以重试，页面分包失败保留导航和恢复入口', async ({ page }) => {
  await page.route('**/public-directory-*.json', route => route.abort(), { times: 1 });
  await page.route('**/feedback-*.js', route => route.abort());
  await page.goto(`${prodURL}/#/courses`);
  await button(page, '重新加载').click();
  await page.getByRole('link', { name: '反馈', exact: true }).click();
  await expect(button(page, '刷新页面')).toBeVisible();
  await page.getByRole('link', { name: '返回课程广场' }).click();
  await expect(page.locator('.course-list > li')).toHaveCount(24);
});

test('后台容量预警、清理失败与近期容量记录', async ({ page }) => {
  await page.route('**/api/admin/overview?*', async route => {
    const response = await route.fetch();
    const json = await response.json();
    Object.assign(json.storage, {
      bytes: 7.5 * 1024 ** 3, failed: 2, backlog: 9, drift_count: 1, drift_bytes: 12000,
      capacity: [{ day: '2026-12-31', bytes: 7 * 1024 ** 3 }],
    });
    await route.fulfill({ response, json });
  });
  await page.goto('/#/admin');
  await page.locator('input[type=password]').fill('browser-local-test-only');
  await button(page, '登录后台').click();
  const panel = page.locator('.storage-panel');
  await expect(panel.getByRole('alert')).toContainText('90%');
  await expect(panel.getByRole('alert')).toContainText('存储任务出现异常');
  await expect(panel.getByRole('alert')).toContainText('超出登记大小');
  await panel.locator('summary').click();
  await expect(panel.getByText('2026-12-31')).toBeVisible();
});

test('反馈页支持站内提交直达后台处理，并展示 GitHub 与邮箱联系方式', async ({ page, context }) => {
  await page.goto('/#/feedback');
  await expect(page.getByRole('link', { name: /github\.com\/Karmeston\/rateYourProfCSU\/issues/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'karmeston@gmail.com' })).toBeVisible();
  await page.getByLabel('相关课程或页面（选填）').fill('统计数据分析');
  await page.getByLabel('反馈内容').fill('课程信息测试反馈');
  await button(page, '提交反馈').click();
  await expect(page.getByText('反馈已收到，维护者会在后台查看。')).toBeVisible();

  const admin = await context.newPage();
  await admin.goto('/#/admin');
  await admin.locator('input[type=password]').fill('browser-local-test-only');
  await button(admin, '登录后台').click();
  await button(admin, '站内反馈').click();
  const item = admin.locator('.admin-items li').first();
  await expect(item).toContainText('统计数据分析');
  await expect(item).toContainText('课程信息测试反馈');
  await item.locator('select').selectOption('resolve');
  await item.locator('textarea').fill('已确认并处理');
  await button(item, '确认处理').click();
  await expect(admin.getByText('共 0 条记录')).toBeVisible();
});

test('旧指南链接打开反馈页，旧教师入口仍返回课程广场', async ({ page }) => {
  await page.goto('/#/guide');
  await expect(page.getByRole('heading', { name: '反馈', exact: true })).toBeVisible();
  await expect(page.getByLabel('反馈内容')).toBeVisible();
  await expect(page.locator('a[href="#/feedback"]')).toHaveAttribute('aria-current', 'page');
  await page.goto('/#/teachers/1');
  await expect(page.locator('#course-search')).toBeVisible();
});
