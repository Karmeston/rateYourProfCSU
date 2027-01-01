// Common CSU course abbreviations and fuzzy matching utilities (zero dependencies).

type AliasRule = {
  /** Lowercased shorthand keys. */
  keys: readonly string[];
  /** Expanded canonical course name terms. */
  targets: readonly string[];
  /** Allow prefix expansion like "高数A1" -> "高等数学a1" (disabled for short ASCII keys). */
  allowPrefix?: boolean;
};

export const courseShortAliases: readonly AliasRule[] = [
  // 公共数学与数统专业课
  { keys: ['高数'], targets: ['高等数学', '微积分'], allowPrefix: true },
  { keys: ['线代'], targets: ['线性代数'], allowPrefix: true },
  { keys: ['概统', '概率统计', '概率数理统计'], targets: ['概率论与数理统计', '概率论', '数理统计'], allowPrefix: true },
  { keys: ['数分'], targets: ['数学分析'], allowPrefix: true },
  { keys: ['高代'], targets: ['高等代数'], allowPrefix: true },
  { keys: ['解几', '空解'], targets: ['解析几何', '空间解析几何'], allowPrefix: true },
  { keys: ['复变'], targets: ['复变函数'], allowPrefix: true },
  { keys: ['实变'], targets: ['实变函数'], allowPrefix: true },
  { keys: ['泛函'], targets: ['泛函分析'], allowPrefix: true },
  { keys: ['常微', '常微分'], targets: ['常微分方程'], allowPrefix: true },
  { keys: ['ode'], targets: ['常微分方程'] },
  { keys: ['偏微', '偏微分'], targets: ['偏微分方程'], allowPrefix: true },
  { keys: ['pde'], targets: ['偏微分方程'] },
  { keys: ['数理方程'], targets: ['数学物理方程', '偏微分方程'], allowPrefix: true },
  { keys: ['离散'], targets: ['离散数学'], allowPrefix: true },
  { keys: ['运筹'], targets: ['运筹学', '运筹与优化'], allowPrefix: true },
  { keys: ['数模'], targets: ['数学建模', '数学模型'], allowPrefix: true },
  { keys: ['数值分析', '计算方法'], targets: ['数值计算', '计算方法', '数值分析'], allowPrefix: true },

  // 公共物理、英语、思政与基础通识
  { keys: ['大物实验', '物实'], targets: ['大学物理实验'], allowPrefix: true },
  { keys: ['大物'], targets: ['大学物理'], allowPrefix: true },
  { keys: ['大英'], targets: ['大学英语', '高级英语'], allowPrefix: true },
  { keys: ['高英'], targets: ['高级英语'], allowPrefix: true },
  { keys: ['军理'], targets: ['军事理论'], allowPrefix: true },
  { keys: ['军训'], targets: ['军事技能'], allowPrefix: true },
  { keys: ['大心', '心理'], targets: ['大学生心理健康教育', '心理健康'], allowPrefix: true },
  { keys: ['毛概'], targets: ['毛泽东思想和中国特色社会主义理论体系概论'], allowPrefix: true },
  { keys: ['习概', '习思想', '新思想'], targets: ['习近平新时代中国特色社会主义思想概论'], allowPrefix: true },
  { keys: ['马原'], targets: ['马克思主义基本原理'], allowPrefix: true },
  { keys: ['马哲'], targets: ['马克思主义哲学', '马克思主义'], allowPrefix: true },
  { keys: ['纲要', '史纲', '近代史', '近现代史'], targets: ['中国近现代史纲要'], allowPrefix: true },
  { keys: ['思修', '道法'], targets: ['思想道德与法治'], allowPrefix: true },
  { keys: ['形策', '形势政策'], targets: ['形势与政策'], allowPrefix: true },
  { keys: ['四史'], targets: ['四史专题', '中国共产党的历史', '新中国史', '改革开放史', '社会主义发展史'], allowPrefix: true },
  { keys: ['党史'], targets: ['中国共产党的历史'], allowPrefix: true },
  { keys: ['习经济'], targets: ['习近平经济思想概论'], allowPrefix: true },
  { keys: ['习法治'], targets: ['习近平法治思想概论'], allowPrefix: true },
  { keys: ['大计基', '计基'], targets: ['计算机基础', '计算机程序设计基础'], allowPrefix: true },

  // 计算机、软件、自动化、电子信息
  { keys: ['数构'], targets: ['数据结构'], allowPrefix: true },
  { keys: ['ds'], targets: ['数据结构'] },
  { keys: ['计组'], targets: ['计算机组成原理'], allowPrefix: true },
  { keys: ['计网'], targets: ['计算机网络'], allowPrefix: true },
  { keys: ['操统'], targets: ['操作系统'], allowPrefix: true },
  { keys: ['os'], targets: ['操作系统'] },
  { keys: ['编译'], targets: ['编译原理'], allowPrefix: true },
  { keys: ['db'], targets: ['数据库'] },
  { keys: ['软工'], targets: ['软件工程'], allowPrefix: true },
  { keys: ['计系', '体系结构'], targets: ['计算机体系结构', '计算机系统结构', '计算机组成原理与体系结构'], allowPrefix: true },
  { keys: ['人智'], targets: ['人工智能'], allowPrefix: true },
  { keys: ['ai'], targets: ['人工智能'] },
  { keys: ['机学'], targets: ['机器学习'], allowPrefix: true },
  { keys: ['ml'], targets: ['机器学习'] },
  { keys: ['深学'], targets: ['深度学习'], allowPrefix: true },
  { keys: ['dl'], targets: ['深度学习'] },
  { keys: ['cv'], targets: ['计算机视觉'] },
  { keys: ['nlp'], targets: ['自然语言处理'] },
  { keys: ['模电'], targets: ['模拟电子技术'], allowPrefix: true },
  { keys: ['数电'], targets: ['数字电子技术'], allowPrefix: true },
  { keys: ['电路'], targets: ['电路理论', '电路分析', '电路'], allowPrefix: true },
  { keys: ['电工'], targets: ['电工学', '电工技术', '电工电子'], allowPrefix: true },
  { keys: ['信号'], targets: ['信号与系统', '数字信号处理'], allowPrefix: true },
  { keys: ['dsp'], targets: ['数字信号处理'] },
  { keys: ['自控'], targets: ['自动控制原理', '自动控制理论'], allowPrefix: true },
  { keys: ['现控'], targets: ['现代控制理论'], allowPrefix: true },
  { keys: ['微机'], targets: ['微机原理'], allowPrefix: true },
  { keys: ['电磁'], targets: ['电磁场与电磁波', '电磁场'], allowPrefix: true },
  { keys: ['通原'], targets: ['通信原理'], allowPrefix: true },
  { keys: ['c语'], targets: ['c语言'], allowPrefix: true },
  { keys: ['cpp'], targets: ['c++'] },
  { keys: ['py'], targets: ['python'] },

  // 工科力学、机械、材料、化工
  { keys: ['理力'], targets: ['理论力学'], allowPrefix: true },
  { keys: ['材力'], targets: ['材料力学'], allowPrefix: true },
  { keys: ['结力'], targets: ['结构力学'], allowPrefix: true },
  { keys: ['流力'], targets: ['流体力学'], allowPrefix: true },
  { keys: ['弹力'], targets: ['弹性力学'], allowPrefix: true },
  { keys: ['工图', '制图', '画法几何'], targets: ['工程制图', '机械制图'], allowPrefix: true },
  { keys: ['机原'], targets: ['机械原理'], allowPrefix: true },
  { keys: ['机设'], targets: ['机械设计'], allowPrefix: true },
  { keys: ['材科基', '材科'], targets: ['材料科学基础'], allowPrefix: true },
  { keys: ['传热'], targets: ['传热学'], allowPrefix: true },
  { keys: ['工热'], targets: ['工程热力学', '热力学'], allowPrefix: true },
  { keys: ['物化'], targets: ['物理化学'], allowPrefix: true },
  { keys: ['有机'], targets: ['有机化学'], allowPrefix: true },
  { keys: ['无机'], targets: ['无机化学'], allowPrefix: true },
  { keys: ['分化'], targets: ['分析化学'], allowPrefix: true },
  { keys: ['生化'], targets: ['生物化学'], allowPrefix: true },
  { keys: ['化原'], targets: ['化工原理'], allowPrefix: true },

  // 湘雅医学
  { keys: ['系解'], targets: ['系统解剖学', '人体解剖学'], allowPrefix: true },
  { keys: ['局解'], targets: ['局部解剖学'], allowPrefix: true },
  { keys: ['组胚'], targets: ['组织学与胚胎学'], allowPrefix: true },
  { keys: ['病生'], targets: ['病理生理学'], allowPrefix: true },
  { keys: ['病理'], targets: ['病理学'], allowPrefix: true },
  { keys: ['生理'], targets: ['生理学'], allowPrefix: true },
  { keys: ['药理'], targets: ['药理学'], allowPrefix: true },
  { keys: ['微生'], targets: ['医学微生物学', '微生物学'], allowPrefix: true },
  { keys: ['免疫'], targets: ['医学免疫学', '免疫学'], allowPrefix: true },
  { keys: ['诊断'], targets: ['诊断学'], allowPrefix: true },
  { keys: ['内科'], targets: ['内科学'], allowPrefix: true },
  { keys: ['外科'], targets: ['外科学'], allowPrefix: true },
  { keys: ['妇产'], targets: ['妇产科学'], allowPrefix: true },
  { keys: ['儿科'], targets: ['儿科学'], allowPrefix: true },

  // 经管与法学
  { keys: ['宏经'], targets: ['宏观经济学', '宏、微观经济学'], allowPrefix: true },
  { keys: ['微经'], targets: ['微观经济学', '宏、微观经济学'], allowPrefix: true },
  { keys: ['计量'], targets: ['计量经济学'], allowPrefix: true },
  { keys: ['财管'], targets: ['财务管理'], allowPrefix: true },
  { keys: ['中财'], targets: ['中级财务会计'], allowPrefix: true },
  { keys: ['高财'], targets: ['高级财务会计'], allowPrefix: true },
  { keys: ['民总'], targets: ['民法总论'], allowPrefix: true },
  { keys: ['民分'], targets: ['民法分论'], allowPrefix: true },
  { keys: ['刑总'], targets: ['刑法总论'], allowPrefix: true },
  { keys: ['刑分'], targets: ['刑法分论'], allowPrefix: true },
  { keys: ['民诉'], targets: ['民事诉讼法'], allowPrefix: true },
  { keys: ['刑诉'], targets: ['刑事诉讼法'], allowPrefix: true },
  { keys: ['行诉'], targets: ['行政法与行政诉讼法'], allowPrefix: true },
];

const punctuationPattern = /[\s()（）[\]【】《》<>「」『』·\-—–_、，,。:：;；/\\|]/g;
const cjkPattern = /[\u3400-\u9fff]/g;

export function normalizeSearchText(value: string) {
  return value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

export function compactSearchText(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(punctuationPattern, '');
}

const chinesePartNumbers: Record<string, string> = {
  一: '1',
  二: '2',
  三: '3',
  四: '4',
  五: '5',
  六: '6',
  上: '1',
  下: '2',
};

const romanPartNumbers: Record<string, string> = {
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
};

/**
 * Unifies course sequence markers such as （一）/ (1) / Ⅰ / 上 -> 1, （二）/ Ⅱ / 下 -> 2,
 * while avoiding mangling English words (e.g. java/python/ai).
 */
export function unifyCourseNumerals(value: string) {
  const nfkc = value.normalize('NFKC').toLowerCase();
  const unified = nfkc
    .replace(/\(([一二三四五六上下])\)/g, (_, ch: string) => chinesePartNumbers[ch] ?? ch)
    .replace(/\((iii|ii|iv|vi|i|v)\)/g, (_, rom: string) => romanPartNumbers[rom] ?? rom)
    .replace(
      /([\u3400-\u9fff\d\)])(iii|ii|iv|vi|i|v)(?=$|[^a-z])/g,
      (_, prefix: string, rom: string) => prefix + (romanPartNumbers[rom] ?? rom),
    )
    .replace(
      /([\u3400-\u9fffa-z\d])([一二三四五六上下])$/g,
      (_, prefix: string, ch: string) => prefix + (chinesePartNumbers[ch] ?? ch),
    );
  return unified.replace(punctuationPattern, '');
}

export type IndexedCourseText = {
  name: string;
  compact: string;
  numeral: string;
  code: string;
  dept: string;
};

export function indexCourseText(course: { name: string; code: string | null; department: string }): IndexedCourseText {
  return {
    name: normalizeSearchText(course.name),
    compact: compactSearchText(course.name),
    numeral: unifyCourseNumerals(course.name),
    code: normalizeSearchText(course.code ?? ''),
    dept: compactSearchText(course.department),
  };
}

// Sort alias rules longest-key-first so specific rules (e.g. "大物实验") win before shorter prefixes ("大物").
const flattenedRules = courseShortAliases
  .flatMap((rule) =>
    rule.keys.map((key) => ({
      key: compactSearchText(key),
      targets: rule.targets.map((target) => ({
        compact: compactSearchText(target),
        numeral: unifyCourseNumerals(target),
      })),
      allowPrefix: Boolean(rule.allowPrefix),
    })),
  )
  .sort((a, b) => b.key.length - a.key.length);

function expandTokenAliases(rawToken: string) {
  const compact = compactSearchText(rawToken);
  if (!compact) return { compact: '', numeral: '', expanded: [] as { compact: string; numeral: string; exact: boolean }[] };
  const numeral = unifyCourseNumerals(rawToken);
  const expanded: { compact: string; numeral: string; exact: boolean }[] = [];
  const seen = new Set<string>();
  const add = (c: string, n: string, exact: boolean) => {
    const key = `${c}\0${n}`;
    if (!c || seen.has(key)) return;
    seen.add(key);
    expanded.push({ compact: c, numeral: n, exact });
  };
  for (const rule of flattenedRules) {
    if (compact === rule.key) {
      for (const target of rule.targets) add(target.compact, target.numeral, true);
      break;
    }
    if (rule.allowPrefix && compact.startsWith(rule.key) && compact.length > rule.key.length) {
      const suffixRaw = compact.slice(rule.key.length);
      const suffixNum = unifyCourseNumerals(rawToken).slice(unifyCourseNumerals(rule.key).length);
      for (const target of rule.targets) {
        add(target.compact + suffixRaw, target.numeral + (suffixNum || suffixRaw), false);
      }
      break;
    }
  }
  return { compact, numeral, expanded };
}

function cjkCount(value: string) {
  return value.match(cjkPattern)?.length ?? 0;
}

/**
 * Checks whether all characters of `needle` appear in order inside `haystack`
 * within a reasonably compact span so random scattered hits are filtered out.
 */
export function isCompactSubsequence(needle: string, haystack: string) {
  if (!needle || needle.length > haystack.length) return false;
  let first = -1;
  let pos = 0;
  for (let i = 0; i < needle.length; i++) {
    const found = haystack.indexOf(needle[i], pos);
    if (found === -1) return false;
    if (first === -1) first = found;
    pos = found + 1;
  }
  const span = pos - first;
  return span <= Math.max(needle.length * 3, needle.length + 6);
}

function editDistanceAtMostOne(a: string, b: string) {
  const diff = a.length - b.length;
  if (diff < -1 || diff > 1) return false;
  if (diff === 0) {
    let mismatches = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i] && ++mismatches > 1) return false;
    }
    return mismatches <= 1;
  }
  const [shorter, longer] = diff < 0 ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i++;
      j++;
    } else if (skipped) {
      return false;
    } else {
      skipped = true;
      j++;
    }
  }
  return true;
}

/**
 * Fast 1-edit typo check against any sliding window in `haystack`.
 * Requires at least 3 chars (with >=2 CJK chars or >=4 total chars) to avoid noisy short matches.
 */
export function hasTypoMatch(needle: string, haystack: string) {
  const len = needle.length;
  if (len < 3 || (len === 3 && cjkCount(needle) < 2) || haystack.length < len - 1) return false;
  let shared = 0;
  for (let i = 0; i < len; i++) {
    if (haystack.includes(needle[i])) shared++;
  }
  if (shared < len - 1) return false;
  for (const winLen of [len, len - 1, len + 1]) {
    if (winLen < 2 || winLen > haystack.length) continue;
    for (let start = 0; start <= haystack.length - winLen; start++) {
      if (editDistanceAtMostOne(needle, haystack.slice(start, start + winLen))) return true;
    }
  }
  return false;
}

export type PreparedCourseQuery = {
  term: string;
  compact: string;
  numeral: string;
  expanded: { compact: string; numeral: string; exact: boolean }[];
  tokens: {
    raw: string;
    compact: string;
    numeral: string;
    expanded: { compact: string; numeral: string; exact: boolean }[];
  }[];
  allowSubsequence: boolean;
  allowTypo: boolean;
};

export function prepareCourseQuery(rawQuery: string): PreparedCourseQuery {
  const trimmed = rawQuery.trim();
  const term = normalizeSearchText(trimmed);
  const whole = expandTokenAliases(trimmed);
  const parts = trimmed.split(/\s+/).filter(Boolean);
  const tokens = parts.map((part) => {
    const exp = expandTokenAliases(part);
    return { raw: normalizeSearchText(part), ...exp };
  });
  const cjk = cjkCount(whole.compact);
  return {
    term,
    compact: whole.compact,
    numeral: whole.numeral,
    expanded: whole.expanded,
    tokens,
    allowSubsequence: whole.compact.length >= 2 && (cjk >= 2 || whole.compact.length >= 3),
    allowTypo: whole.compact.length >= 3 && (cjk >= 2 || whole.compact.length >= 4),
  };
}

function tokenMatchesCourse(
  token: PreparedCourseQuery['tokens'][number],
  indexed: IndexedCourseText,
) {
  if (
    indexed.name.includes(token.raw) ||
    indexed.code.includes(token.raw) ||
    indexed.compact.includes(token.compact) ||
    indexed.numeral.includes(token.numeral) ||
    indexed.dept.includes(token.compact)
  ) {
    return true;
  }
  for (const exp of token.expanded) {
    if (
      indexed.compact.includes(exp.compact) ||
      indexed.numeral.includes(exp.numeral) ||
      (exp.numeral.length >= 3 && isCompactSubsequence(exp.numeral, indexed.numeral))
    ) {
      return true;
    }
  }
  if (token.compact.length >= 2 && (cjkCount(token.compact) >= 2 || token.compact.length >= 3)) {
    if (
      isCompactSubsequence(token.compact, indexed.compact) ||
      isCompactSubsequence(token.numeral, indexed.numeral)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Returns relevance tier (0 = best, 5 = loosest fuzzy match) or null if the course does not match.
 */
export function scoreCourseMatch(
  query: PreparedCourseQuery,
  indexed: IndexedCourseText,
  options: { code: string | null; aliasCodes: ReadonlySet<string>; exactAliasCodes: ReadonlySet<string> },
): number | null {
  if (!query.term) return 0;

  // Tier 0: exact match on name, code, unified numeral name, exact historical code alias, or exact shorthand target
  if (
    indexed.name === query.term ||
    indexed.code === query.term ||
    (query.compact && indexed.compact === query.compact) ||
    (query.numeral && indexed.numeral === query.numeral) ||
    options.exactAliasCodes.has(options.code ?? '') ||
    query.expanded.some(
      (exp) => exp.exact && (indexed.compact === exp.compact || indexed.numeral === exp.numeral),
    )
  ) {
    return 0;
  }

  // Tier 1: direct prefix match or expanded abbreviation prefix match
  if (
    indexed.name.startsWith(query.term) ||
    (query.compact && indexed.compact.startsWith(query.compact)) ||
    (query.numeral && indexed.numeral.startsWith(query.numeral)) ||
    query.expanded.some(
      (exp) => indexed.compact.startsWith(exp.compact) || indexed.numeral.startsWith(exp.numeral),
    )
  ) {
    return 1;
  }

  // Tier 2: direct substring match (name, compact, unified numeral, code) or expanded alias substring
  if (
    indexed.name.includes(query.term) ||
    indexed.code.includes(query.term) ||
    (query.compact && indexed.compact.includes(query.compact)) ||
    (query.numeral && indexed.numeral.includes(query.numeral)) ||
    options.aliasCodes.has(options.code ?? '') ||
    query.expanded.some(
      (exp) => indexed.compact.includes(exp.compact) || indexed.numeral.includes(exp.numeral),
    )
  ) {
    return 2;
  }

  // Tier 3: multi-token AND match (e.g., "数统 概率", "高数 A", "计算机 组成")
  if (query.tokens.length > 1 && query.tokens.every((token) => tokenMatchesCourse(token, indexed))) {
    return 3;
  }

  // Tier 4: compact ordered subsequence (e.g., "概率统计" -> "概率论与数理统计", "高数上" -> "高等数学A1（一）")
  if (query.allowSubsequence) {
    if (
      isCompactSubsequence(query.compact, indexed.compact) ||
      isCompactSubsequence(query.numeral, indexed.numeral) ||
      query.expanded.some(
        (exp) =>
          isCompactSubsequence(exp.compact, indexed.compact) ||
          isCompactSubsequence(exp.numeral, indexed.numeral),
      )
    ) {
      return 4;
    }
  }

  // Tier 5: 1-character typo tolerance (e.g., "线形代数" -> "线性代数", "数据挖掘" -> "机器学习与数据挖据")
  if (query.allowTypo) {
    if (
      hasTypoMatch(query.compact, indexed.compact) ||
      (query.numeral !== query.compact && hasTypoMatch(query.numeral, indexed.numeral))
    ) {
      return 5;
    }
  }

  return null;
}
