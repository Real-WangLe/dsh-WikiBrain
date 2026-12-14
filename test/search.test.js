// search.js 单元测试：分节索引、关键词（MATCH/LIKE/3-gram）、bm25、一跳扩展、边界与错误路径。
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { linkTargets, scanBundle } from '../lib/host/bundle.js';
import { createSearch } from '../lib/host/search.js';

const REPO = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.join(REPO, 'test', 'fixtures', 'kb-mini');
const NOW = '2026-12-09T00:00:00+08:00';

/** @type {any} */
let bundle;
/** @type {ReturnType<typeof createSearch>} */
let search;
const tmpDirs = [];

before(async () => {
  bundle = await scanBundle(FIXTURE, { now: NOW });
  search = createSearch();
  search.rebuild(bundle.pages, linkTargets(bundle));
});

after(async () => {
  search.close();
  for (const dir of tmpDirs) await fs.rm(dir, { recursive: true, force: true });
});

async function makeTmpDir(prefix) {
  await fs.mkdir(path.join(REPO, '.tmp-test'), { recursive: true });
  const dir = await fs.mkdtemp(path.join(REPO, '.tmp-test', prefix));
  tmpDirs.push(dir);
  return dir;
}

/** 夹具里 `#` 小节总数（与实现独立统计，用来核对行数）。 */
function countHeadings(pages) {
  let total = 0;
  for (const page of pages) total += (page.body.match(/^#{1,6}[ \t]+/gm) ?? []).length;
  return total;
}

test('rebuild / count：每页一行首页 + 每个 # 小节一行', () => {
  assert.equal(bundle.pages.length, 9);
  assert.equal(countHeadings(bundle.pages), 25);
  assert.equal(search.count(), bundle.pages.length + countHeadings(bundle.pages));

  const hits = search.query('显存打满');
  assert.ok(hits.length > 0);
  // 首页小节（anchor 为空）也在索引里
  assert.ok(hits.some((hit) => hit.pageId === 'concept/kv-cache-full' && hit.anchor === ''));
  // 小节行带锚点
  assert.ok(hits.some((hit) => hit.pageId === 'concept/kv-cache-full' && hit.anchor === '现象'));
});

test('检索：搜“显存打满”命中对应页面，snippet ≤160 字符且命中词用 ‹…› 包住', () => {
  const hits = search.query('显存打满');
  const top = hits.find((hit) => hit.pageId === 'concept/kv-cache-full' && hit.anchor === '');
  assert.ok(top, '应命中 concept/kv-cache-full 的首页小节');
  assert.equal(top.sectionTitle, '显存打满');
  assert.ok(top.score > 0);
  assert.match(top.snippet, /‹显存打满›/);
  for (const hit of hits) {
    assert.ok([...hit.snippet].length <= 160, `snippet 超长：${hit.snippet}`);
    assert.equal(typeof hit.pageId, 'string');
    assert.equal(typeof hit.anchor, 'string');
    assert.equal(typeof hit.sectionTitle, 'string');
    assert.ok(Number.isFinite(hit.score));
  }
  // 命中页覆盖到夹具里的相关页面
  const ids = new Set(hits.map((hit) => hit.pageId));
  assert.ok(ids.has('procedure/sop-oom'));
  assert.ok(ids.has('case/incident-2026-0101'));
});

test('检索：2 字中文词走 LIKE（固定 0.5 分），3 字以上走 MATCH', () => {
  const shortHits = search.query('打满', { expand: false });
  assert.ok(shortHits.length > 0);
  for (const hit of shortHits) assert.equal(hit.score, 0.5);
  assert.ok(shortHits.some((hit) => hit.pageId === 'concept/kv-cache-full'));

  const longHits = search.query('错误码', { expand: false });
  assert.ok(longHits.length > 0);
  for (const hit of longHits) assert.ok(hit.score > 0.5, 'MATCH 得分不应等于 LIKE 的固定分');
  assert.ok(longHits.some((hit) => hit.pageId === 'procedure/sop-oom'));
});

test('检索：长中文串切 3-gram（整串没有逐字出现也能命中）', () => {
  // 夹具里没有“显存打满的排查流程”这个整串（只有“显存打满的示例排查流程”），
  // 未做 3-gram 切分时 MATCH 会把整串当短语，必然零命中。
  const hits = search.query('显存打满的排查流程');
  assert.ok(hits.length > 0);
  assert.ok(hits.some((hit) => hit.pageId === 'procedure/sop-oom'));
  assert.ok(hits.some((hit) => hit.pageId === 'concept/kv-cache-full' && hit.anchor === '排查入口'));
  for (const hit of hits) {
    assert.ok(!hit.snippet.includes('‹‹'));
    assert.ok(!hit.snippet.includes('››'));
  }
});

test('检索：含 FTS5 特殊字符的查询不抛错且结果合理', () => {
  const queries = [
    '推理 "打满"',
    '推理*',
    'NEAR(推理 打满)',
    '推理 NEAR/3 打满',
    '推理 AND 打满',
    '推理 OR 打满',
    '推理-打满',
    '^推理',
    '标题:推理',
    'a"b*c',
    "O'Reilly",
    '\\',
    '%',
    '_',
    '()',
    '**'
  ];
  for (const q of queries) {
    const hits = search.query(q);
    assert.ok(Array.isArray(hits), `${q} 应返回数组`);
  }
  for (const q of ['推理 "打满"', '推理*', 'NEAR(推理 打满)', '推理 AND 打满', '推理-打满', '^推理']) {
    assert.ok(search.query(q).length > 0, `${q} 应当仍能命中“推理/打满”相关页面`);
  }
});

test('检索：空查询、纯空白、单字、全是停用词都返回 []', () => {
  for (const q of ['', '   ', '\n\t  ', '锁', 'a', 'A', '为什么', '是不是', '为什么怎么办']) {
    assert.deepEqual(search.query(q), [], `${JSON.stringify(q)} 应返回空数组`);
  }
  for (const q of [undefined, null, 42, {}, []]) {
    assert.deepEqual(search.query(/** @type {any} */ (q)), []);
  }
});

test('检索：limit 生效，limit ≤ 0 返回 []', () => {
  const all = search.query('推理', { limit: 1000 });
  assert.ok(all.length > 2);
  assert.equal(search.query('推理', { limit: 2 }).length, 2);
  assert.equal(search.query('推理', { limit: 1 }).length, 1);
  assert.deepEqual(search.query('推理', { limit: 0 }), []);
  assert.deepEqual(search.query('推理', { limit: -3 }), []);
  // 同样的查询两次结果一致（顺序稳定）
  assert.deepEqual(search.query('推理', { limit: 5 }), search.query('推理', { limit: 5 }));
});

test('检索：一跳扩展带出邻居页，但扩展分一律低于直接命中', () => {
  const expanded = search.query('自检', { expand: true });
  const plain = search.query('自检', { expand: false });
  assert.ok(plain.length > 0);
  assert.ok(expanded.length >= plain.length, 'expand:true 不该比直接命中更少');

  // 直接命中都在结果里（扩展不能把直接命中挤掉）
  for (const hit of plain) {
    assert.ok(
      expanded.some((item) => item.pageId === hit.pageId && item.anchor === hit.anchor),
      `直接命中被扩展挤掉：${hit.pageId}#${hit.anchor}`
    );
  }
  const directMin = Math.min(...plain.map((hit) => hit.score));
  const expandedOnly = expanded.filter((hit) => !plain.some((item) => item.pageId === hit.pageId && item.anchor === hit.anchor));
  for (const hit of expandedOnly) {
    assert.ok(hit.score < directMin, `扩展命中分数不低于直接命中：${hit.pageId} ${hit.score} vs ${directMin}`);
  }

  // 自定义邻接表：A 命中，B 正文无关但通过一跳进来
  const custom = createSearch();
  custom.rebuild(
    [
      { id: 'p/a', title: '甲页', description: '测试页', body: '# 甲\n\n量子纠缠与超导' },
      { id: 'p/b', title: '乙页', description: '无关', body: '# 乙\n\n完全无关的内容' }
    ],
    new Map([
      ['p/a', new Set(['p/b'])],
      ['p/b', new Set(['p/a'])]
    ])
  );
  const withNeighbor = custom.query('量子纠缠');
  const withoutNeighbor = custom.query('量子纠缠', { expand: false });
  assert.ok(withoutNeighbor.some((hit) => hit.pageId === 'p/a'));
  assert.equal(withoutNeighbor.some((hit) => hit.pageId === 'p/b'), false);
  const neighborHit = withNeighbor.find((hit) => hit.pageId === 'p/b');
  assert.ok(neighborHit, 'expand:true 应带出邻居页面');
  const directScore = Math.max(...withNeighbor.filter((hit) => hit.pageId === 'p/a').map((hit) => hit.score));
  assert.ok(neighborHit.score < directScore, '邻居分必须低于直接命中');
  custom.close();
});

test('检索：冲突边扩展把「矛盾对手页」带进来（关键词没命中也能召回）', () => {
  const custom = createSearch();
  custom.rebuild(
    [
      { id: 'procedure/sop-x', title: '复位后必须自检', description: '规范', body: '# 复位后必须自检\n\n复位后必须重新自检。' },
      { id: 'case/wo-x', title: '复位后未自检直接上线', description: '案例', body: '# 复位后未自检直接上线\n\n复位后未自检直接上线，当次未复发。' },
      { id: 'concept/other', title: '无关页', description: '无关', body: '# 无关页\n\n别的内容。' }
    ],
    new Map(),
    new Map([
      ['case/wo-x', new Set(['procedure/sop-x'])],
      ['procedure/sop-x', new Set(['case/wo-x'])]
    ])
  );
  // 只命中案例一页：规范页标题里没有这个词，关键词搜不到
  const hits = custom.query('未自检直接上线', { limit: 8 });
  const ids = hits.map((hit) => hit.pageId);
  assert.ok(ids.includes('case/wo-x'), '应直接命中案例页');
  assert.ok(ids.includes('procedure/sop-x'), '冲突边扩展应把对手页带进来');

  // 不带冲突表时，对手页不会被召回
  const plain = createSearch();
  plain.rebuild([
    { id: 'procedure/sop-x', title: '复位后必须自检', description: '规范', body: '# 复位后必须自检\n\n复位后必须重新自检。' },
    { id: 'case/wo-x', title: '复位后未自检直接上线', description: '案例', body: '# 复位后未自检直接上线\n\n复位后未自检直接上线，当次未复发。' }
  ]);
  assert.ok(!plain.query('未自检直接上线', { limit: 8 }).some((hit) => hit.pageId === 'procedure/sop-x'));
  plain.close();
  custom.close();
});

test('检索：top-k 按页铺开，同一页最多占 2 个小节', () => {
  const custom = createSearch();
  const body = (name) => `# ${name}\n\n## 一\n\n复位自检说明。\n\n## 二\n\n复位自检要求。\n\n## 三\n\n复位自检记录。\n`;
  custom.rebuild([
    { id: 'p/multi', title: '多节页', description: '一页多节', body: body('多节页') },
    { id: 'p/b', title: '乙页', description: '乙', body: '# 乙\n\n复位自检说明。' },
    { id: 'p/c', title: '丙页', description: '丙', body: '# 丙\n\n复位自检说明。' },
    { id: 'p/d', title: '丁页', description: '丁', body: '# 丁\n\n复位自检说明。' }
  ]);
  const hits = custom.query('复位自检', { limit: 4, expand: false });
  const ids = hits.map((hit) => hit.pageId);
  assert.equal(new Set(ids).size, 4, 'limit=4 应尽量给 4 个不同的页，而不是被一页占满：' + ids.join(','));
  const multiCount = ids.filter((id) => id === 'p/multi').length;
  assert.ok(multiCount <= 2, '同一页最多 2 个小节');
  custom.close();
});

test('检索：snippet 截断到 160 字符以内并保留命中词标记', () => {
  const longBody = `# 长节\n\n${'无关文字。'.repeat(60)}目标词出现在很靠后的位置，后面还有更多无关文字。`;
  const custom = createSearch();
  custom.rebuild([
    { id: 'p/long', title: '长页', description: '很长的正文', body: longBody },
    { id: 'p/link', title: '链接页', description: '', body: '# 段\n\n按[目标流程](../x/y.md)执行。' }
  ]);

  const longHits = custom.query('目标词');
  assert.ok(longHits.length > 0);
  const hit = longHits.find((item) => item.pageId === 'p/long' && item.anchor === '长节');
  assert.ok(hit);
  assert.ok([...hit.snippet].length <= 160);
  assert.match(hit.snippet, /‹目标词›/);

  const linkHit = custom.query('目标流程').find((item) => item.pageId === 'p/link');
  assert.ok(linkHit);
  assert.match(linkHit.snippet, /‹目标流程›/);
  assert.ok(!linkHit.snippet.includes(']('), '摘要里不应保留 Markdown 链接语法');
  custom.close();
});

test('rebuild：整表重建后旧词不再命中；count 随页面数变化', () => {
  const custom = createSearch();
  custom.rebuild([{ id: 'x/a', title: '旧页', description: '', body: '# 段\n\n噚字词语在这里' }]);
  assert.equal(custom.count(), 2);
  assert.ok(custom.query('噚字词语').length > 0);

  custom.rebuild([{ id: 'x/b', title: '新页', description: '', body: '# 段\n\n完全不同的内容' }]);
  assert.equal(custom.count(), 2);
  assert.deepEqual(custom.query('噚字词语'), []);
  assert.ok(custom.query('完全不同').length > 0);

  custom.rebuild([], null);
  assert.equal(custom.count(), 0);
  assert.deepEqual(custom.query('不同'), []);
  custom.close();
});

test('dbPath：落盘到文件、可重开、可清空', async () => {
  const dir = await makeTmpDir('A2-search-');
  const dbPath = path.join(dir, 'nested', 'search.sqlite');
  const fileSearch = createSearch({ dbPath });
  fileSearch.rebuild([{ id: 'f/a', title: '文件库页', description: '', body: '# 段\n\n持久化测试词' }]);
  assert.equal(fileSearch.count(), 2);
  fileSearch.close();
  assert.ok(existsSync(dbPath));

  const reopened = createSearch({ dbPath });
  assert.equal(reopened.count(), 2);
  assert.ok(reopened.query('持久化测试词').length > 0);
  reopened.close();
});

test('错误路径：SQLite 出错时记 warn 并返回 []，不抛给调用者', () => {
  const warnings = [];
  const logger = {
    info() {},
    warn: (...args) => warnings.push(args),
    error() {}
  };
  const custom = createSearch({ logger });
  custom.rebuild([{ id: 'x/y', title: '页', description: '', body: '# 段\n\n关闭后查询' }]);
  custom.close();
  assert.deepEqual(custom.query('关闭后查询'), []);
  assert.equal(warnings.length > 0, true);
  assert.equal(custom.count(), 0);
  custom.close(); // 重复关闭不抛错

  // 已经关掉的库上重建：抛给调用者（重建是显式写操作，不属于 query 的容错范围）
  const closed = createSearch({ logger });
  closed.close();
  assert.throws(() => closed.rebuild([{ id: 'x/z', title: '页', description: '', body: '# 段\n\n内容' }]));
  assert.deepEqual(closed.query('内容'), []);

  // 重建中途失败：事务回滚，旧索引仍然可用
  const rolled = createSearch({ logger });
  rolled.rebuild([{ id: 'x/ok', title: '旧页', description: '', body: '# 段\n\n旧内容' }]);
  const bad = { id: 'x/bad', description: '', body: '# 段\n\n新内容' };
  Object.defineProperty(bad, 'title', {
    get() {
      throw new Error('boom');
    }
  });
  assert.throws(() => rolled.rebuild([bad]), /boom/);
  assert.ok(rolled.query('旧内容').length > 0, '回滚后旧索引应保留');
  assert.equal(rolled.count(), 2);
  rolled.close();
});

test('索引：围栏代码块里的 # 不算小节，重复标题的 anchor 追加序号', () => {
  const custom = createSearch();
  custom.rebuild([
    {
      id: 'p/fence',
      title: '围栏页',
      description: '',
      body: '# 真小节\n\n正文。\n\n```\n# 代码里的井号\n```\n\n# 真小节\n\n后半段。\n\n# ！？\n\n只有标点。'
    }
  ]);
  // 1 个首页行 + 3 个真小节（围栏里的 # 不算）
  assert.equal(custom.count(), 4);
  const tail = custom.query('后半段');
  assert.ok(tail.some((hit) => hit.pageId === 'p/fence' && hit.anchor === '真小节-2'));
  const head = custom.query('正文');
  assert.ok(head.some((hit) => hit.pageId === 'p/fence' && hit.anchor === '真小节'));
  const punct = custom.query('只有标点');
  assert.ok(punct.some((hit) => hit.pageId === 'p/fence' && hit.anchor === 'section-3'));
  custom.close();
});

test('检索：命中词密集时摘要仍截断在 160 字符内且标记完整', () => {
  const custom = createSearch();
  custom.rebuild([
    {
      id: 'p/dense',
      title: '密集页',
      description: '',
      body: `# 密集\n\n${'目标词。'.repeat(60)}`
    },
    {
      // 命中词在最前面、后面全是填充：截断点正好落在完整标记之后
      id: 'p/edge',
      title: '边界页',
      description: '',
      body: `# 边界\n\n目标词${'字'.repeat(200)}`
    }
  ]);
  const hit = custom.query('目标词').find((item) => item.pageId === 'p/dense' && item.anchor === '密集');
  assert.ok(hit);
  assert.ok([...hit.snippet].length <= 160);
  assert.match(hit.snippet, /‹目标词›/);
  // 截断可能丢掉半截标记，但不能留下孤立的 ‹
  const opens = (hit.snippet.match(/‹/gu) ?? []).length;
  const closes = (hit.snippet.match(/›/gu) ?? []).length;
  assert.equal(opens, closes);

  const edge = custom.query('目标词').find((item) => item.pageId === 'p/edge' && item.anchor === '边界');
  assert.ok(edge);
  assert.ok([...edge.snippet].length <= 160);
  assert.match(edge.snippet, /^‹目标词›/);
  assert.ok(edge.snippet.endsWith('…'));
  custom.close();
});
test('检索：snippet 截断到 160 字符以内并保留命中词标记', () => {
  const longBody = `# 长节\n\n${'无关文字。'.repeat(60)}目标词出现在很靠后的位置，后面还有更多无关文字。`;
  const custom = createSearch();
  custom.rebuild([
    { id: 'p/long', title: '长页', description: '很长的正文', body: longBody },
    { id: 'p/link', title: '链接页', description: '', body: '# 段\n\n按[目标流程](../x/y.md)执行。' }
  ]);

  const longHits = custom.query('目标词');
  assert.ok(longHits.length > 0);
  const hit = longHits.find((item) => item.pageId === 'p/long' && item.anchor === '长节');
  assert.ok(hit);
  assert.ok([...hit.snippet].length <= 160);
  assert.match(hit.snippet, /‹目标词›/);

  const linkHit = custom.query('目标流程').find((item) => item.pageId === 'p/link');
  assert.ok(linkHit);
  assert.match(linkHit.snippet, /‹目标流程›/);
  assert.ok(!linkHit.snippet.includes(']('), '摘要里不应保留 Markdown 链接语法');
  custom.close();
});

test('rebuild：整表重建后旧词不再命中；count 随页面数变化', () => {
  const custom = createSearch();
  custom.rebuild([{ id: 'x/a', title: '旧页', description: '', body: '# 段\n\n噚字词语在这里' }]);
  assert.equal(custom.count(), 2);
  assert.ok(custom.query('噚字词语').length > 0);

  custom.rebuild([{ id: 'x/b', title: '新页', description: '', body: '# 段\n\n完全不同的内容' }]);
  assert.equal(custom.count(), 2);
  assert.deepEqual(custom.query('噚字词语'), []);
  assert.ok(custom.query('完全不同').length > 0);

  custom.rebuild([], null);
  assert.equal(custom.count(), 0);
  assert.deepEqual(custom.query('不同'), []);
  custom.close();
});

test('dbPath：落盘到文件、可重开、可清空', async () => {
  const dir = await makeTmpDir('A2-search-');
  const dbPath = path.join(dir, 'nested', 'search.sqlite');
  const fileSearch = createSearch({ dbPath });
  fileSearch.rebuild([{ id: 'f/a', title: '文件库页', description: '', body: '# 段\n\n持久化测试词' }]);
  assert.equal(fileSearch.count(), 2);
  fileSearch.close();
  assert.ok(existsSync(dbPath));

  const reopened = createSearch({ dbPath });
  assert.equal(reopened.count(), 2);
  assert.ok(reopened.query('持久化测试词').length > 0);
  reopened.close();
});

test('错误路径：SQLite 出错时记 warn 并返回 []，不抛给调用者', () => {
  const warnings = [];
  const logger = {
    info() {},
    warn: (...args) => warnings.push(args),
    error() {}
  };
  const custom = createSearch({ logger });
  custom.rebuild([{ id: 'x/y', title: '页', description: '', body: '# 段\n\n关闭后查询' }]);
  custom.close();
  assert.deepEqual(custom.query('关闭后查询'), []);
  assert.equal(warnings.length > 0, true);
  assert.equal(custom.count(), 0);
  custom.close(); // 重复关闭不抛错

  // 已经关掉的库上重建：抛给调用者（重建是显式写操作，不属于 query 的容错范围）
  const closed = createSearch({ logger });
  closed.close();
  assert.throws(() => closed.rebuild([{ id: 'x/z', title: '页', description: '', body: '# 段\n\n内容' }]));
  assert.deepEqual(closed.query('内容'), []);

  // 重建中途失败：事务回滚，旧索引仍然可用
  const rolled = createSearch({ logger });
  rolled.rebuild([{ id: 'x/ok', title: '旧页', description: '', body: '# 段\n\n旧内容' }]);
  const bad = { id: 'x/bad', description: '', body: '# 段\n\n新内容' };
  Object.defineProperty(bad, 'title', {
    get() {
      throw new Error('boom');
    }
  });
  assert.throws(() => rolled.rebuild([bad]), /boom/);
  assert.ok(rolled.query('旧内容').length > 0, '回滚后旧索引应保留');
  assert.equal(rolled.count(), 2);
  rolled.close();
});

test('索引：围栏代码块里的 # 不算小节，重复标题的 anchor 追加序号', () => {
  const custom = createSearch();
  custom.rebuild([
    {
      id: 'p/fence',
      title: '围栏页',
      description: '',
      body: '# 真小节\n\n正文。\n\n```\n# 代码里的井号\n```\n\n# 真小节\n\n后半段。\n\n# ！？\n\n只有标点。'
    }
  ]);
  // 1 个首页行 + 3 个真小节（围栏里的 # 不算）
  assert.equal(custom.count(), 4);
  const tail = custom.query('后半段');
  assert.ok(tail.some((hit) => hit.pageId === 'p/fence' && hit.anchor === '真小节-2'));
  const head = custom.query('正文');
  assert.ok(head.some((hit) => hit.pageId === 'p/fence' && hit.anchor === '真小节'));
  const punct = custom.query('只有标点');
  assert.ok(punct.some((hit) => hit.pageId === 'p/fence' && hit.anchor === 'section-3'));
  custom.close();
});

test('检索：命中词密集时摘要仍截断在 160 字符内且标记完整', () => {
  const custom = createSearch();
  custom.rebuild([
    {
      id: 'p/dense',
      title: '密集页',
      description: '',
      body: `# 密集\n\n${'目标词。'.repeat(60)}`
    },
    {
      // 命中词在最前面、后面全是填充：截断点正好落在完整标记之后
      id: 'p/edge',
      title: '边界页',
      description: '',
      body: `# 边界\n\n目标词${'字'.repeat(200)}`
    }
  ]);
  const hit = custom.query('目标词').find((item) => item.pageId === 'p/dense' && item.anchor === '密集');
  assert.ok(hit);
  assert.ok([...hit.snippet].length <= 160);
  assert.match(hit.snippet, /‹目标词›/);
  // 截断可能丢掉半截标记，但不能留下孤立的 ‹
  const opens = (hit.snippet.match(/‹/gu) ?? []).length;
  const closes = (hit.snippet.match(/›/gu) ?? []).length;
  assert.equal(opens, closes);

  const edge = custom.query('目标词').find((item) => item.pageId === 'p/edge' && item.anchor === '边界');
  assert.ok(edge);
  assert.ok([...edge.snippet].length <= 160);
  assert.match(edge.snippet, /^‹目标词›/);
  assert.ok(edge.snippet.endsWith('…'));
  custom.close();
});
