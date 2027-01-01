import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openDirectory, searchDirectory } from '../shared/course-directory.ts';
import { defaultFilters } from '../web/routing.ts';

const snapshot = JSON.parse(
  readFileSync(new URL('../data/course-data/public-directory.json', import.meta.url), 'utf8'),
);
const directory = openDirectory(snapshot);
const find = (q, extra = {}) =>
  searchDirectory(directory, { ...defaultFilters, q, ...extra }, 24).courses.map((c) => c.name);

test('常见中南课程简称可准确命中对应正式课程并排在前面', () => {
  const cases = [
    ['高数', '高等数学'],
    ['高数A1', '高等数学A1'],
    ['高数上', '高等数学'],
    ['线代', '线性代数'],
    ['概统', '概率论与数理统计'],
    ['大物B', '大学物理B'],
    ['数分', '数学分析'],
    ['高代', '高等代数'],
    ['模电', '模拟电子技术'],
    ['数电', '数字电子技术'],
    ['计组', '计算机组成原理'],
    ['计网', '计算机网络'],
    ['OS', '操作系统'],
    ['理力', '理论力学'],
    ['材力', '材料力学'],
    ['物化', '物理化学'],
    ['系解', '系统解剖学'],
    ['组胚', '组织学与胚胎学'],
    ['病生', '病理生理学'],
    ['宏经', '宏观经济学'],
    ['军理', '军事理论'],
    ['毛概', '毛泽东思想和中国特色社会主义理论体系概论'],
    ['习概', '习近平新时代中国特色社会主义思想概论'],
    ['马原', '马克思主义基本原理'],
    ['纲要', '中国近现代史纲要'],
    ['近代史', '中国近现代史纲要'],
    ['思修', '思想道德与法治'],
    ['形策', '形势与政策'],
    ['四史', '改革开放史'],
    ['党史', '中国共产党的历史'],
  ];
  for (const [query, expected] of cases) {
    const names = find(query);
    assert.ok(
      names.slice(0, 5).some((name) => name.includes(expected)),
      `query "${query}" should surface "${expected}" in top 5, got: ${names.slice(0, 5).join(', ')}`,
    );
  }
});

test('支持罗马数字/中文数字归一、多词组合、跳字子序列与单字容错模糊搜索', () => {
  // Numeral unification: 复变2 -> 复变函数Ⅱ, 高数1 -> 高等数学A1（一）
  assert.ok(find('复变2').some((name) => name.includes('复变函数Ⅱ')));
  assert.ok(find('高数1').slice(0, 5).some((name) => name.includes('高等数学') && name.includes('一')));

  // Multi-token AND search across department + course name / alias
  const multi = find('数统 概率');
  assert.ok(multi.length > 0 && multi.some((name) => name.includes('概率')));
  const csAsm = find('计组 汇编');
  assert.ok(csAsm.some((name) => name.includes('计算机组成原理与汇编')));

  // Ordered subsequence matching
  assert.ok(find('概率统计').slice(0, 5).some((name) => name.includes('概率论与数理统计')));
  assert.ok(find('组成原理').slice(0, 5).some((name) => name.includes('计算机组成原理')));

  // 1-char typo tolerance (also catches CSU's official typo "机器学习与数据挖据")
  assert.ok(find('线形代数').some((name) => name.includes('线性代数')));
  assert.ok(find('数据挖掘').some((name) => name.includes('机器学习与数据挖据')));

  // Short ASCII alias should not hijack unrelated English words
  const nonAi = find('aid');
  assert.ok(!nonAi.some((name) => name === '人工智能'));
});

test('公选课 MOOC 标注完整并支持直接搜索 mooc / 网课', () => {
  const moocs = directory.courses.filter((c) => c.isMooc);
  assert.equal(moocs.length, 18);
  assert.ok(moocs.every((c) => c.category === 'elective' && (c.moocPlatform === '超星' || c.moocPlatform === '智慧树')));
  assert.equal(searchDirectory(directory, { ...defaultFilters, q: 'mooc' }, 24).total, 18);
  const online = searchDirectory(directory, { ...defaultFilters, q: '网课' }, 24);
  assert.ok(online.courses.slice(0, 18).every((c) => c.isMooc));
});
