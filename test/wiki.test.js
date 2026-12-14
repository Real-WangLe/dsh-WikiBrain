// wiki.js 单元测试：页面解析/序列化、链接、脚注、哈希、信任、页面变更辅助函数。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KNOWN_KEYS,
  PAGE_TYPES,
  TYPE_DIRS,
  computeContentHash,
  computeTrust,
  extractFootnotes,
  extractLinks,
  isValidPageId,
  normalizeBody,
  pageIdFromPath,
  pagePathFromId,
  parsePage,
  serializePage,
  validatePage,
  withConflicts,
  withContentHash,
  withGenerated,
  withStatus,
  withVerified
} from '../lib/host/wiki.js';

const SAMPLE = `---
type: Procedure
title: SOP-推理-07 显存打满排查
description: 显存打满的标准排查流程：读代码、查散热、核对命中率、查 MemQuota 与 Scheduler。
tags: [推理, 排障]
x-wiki-brain-domain: INFER
status: stable
x-unknown-first: 保留我
generated: { by: "agent:wiki-brain/deepseek-v4.1-flash", at: "2026-12-09T01:30:00+08:00" }
verified: { by: "human:demo", at: "2026-12-09T08:00:00+08:00" }
stale_after: "2027-06-01"
x-wiki-brain-content-hash: "sha256:deadbeef"
sources:
  - id: serving-notes
    resource: /raw/serving-notes.md
    title: 推理服务运维说明（2023 版）
x-unknown-second:
  nested: [1, 2]
x-wiki-brain-conflicts: []
---

# 适用条件

服务出现显存打满。[^serving-notes] 参见 [显存打满](../concept/kv-cache-full.md)。

# 步骤

1. 读取错误码。[^serving-notes]

[^serving-notes]: 推理服务运维说明 第4章 3.2
`;

const SAMPLE_PATH = 'procedure/sop-latency.md';

/** 一个最小可用页面（可覆盖字段）。 */
function makePage(overrides = {}) {
  const body = overrides.body ?? '# 现象\n\n示例结论。[^manual]\n';
  return {
    id: 'concept/kv-cache-full',
    path: 'concept/kv-cache-full.md',
    type: 'Concept',
    title: '显存打满',
    description: '示例描述',
    tags: ['推理'],
    status: 'stable',
    staleAfter: null,
    frontmatter: { type: 'Concept', title: '显存打满', description: '示例描述' },
    body,
    links: [],
    footnotes: { manual: '示例说明 第 1 章' },
    sources: [{ id: 'manual', resource: '/raw/manual.md' }],
    generated: [{ by: 'agent:wiki-brain/test', at: '2026-12-01T10:00:00+08:00' }],
    verified: [],
    conflicts: [],
    contentHash: 'sha256:recorded',
    hashMatches: true,
    ...overrides
  };
}

test('常量：类型、目录、已知键顺序', () => {
  assert.deepEqual(PAGE_TYPES, ['Source', 'Entity', 'Concept', 'Procedure', 'Case', 'Overview']);
  assert.deepEqual(TYPE_DIRS, {
    Source: 'source',
    Entity: 'entity',
    Concept: 'concept',
    Procedure: 'procedure',
    Case: 'case',
    Overview: 'overview'
  });
  assert.deepEqual(KNOWN_KEYS, [
    'type',
    'title',
    'description',
    'tags',
    'status',
    'generated',
    'verified',
    'stale_after',
    'x-wiki-brain-content-hash',
    'sources',
    'x-wiki-brain-conflicts'
  ]);
});

test('pageIdFromPath / pagePathFromId / isValidPageId', () => {
  assert.equal(pageIdFromPath('concept/kv-cache-full.md'), 'concept/kv-cache-full');
  assert.equal(pageIdFromPath('./case/incident-2026-0101.md'), 'case/incident-2026-0101');
  assert.equal(pageIdFromPath('/source/x.md'), 'source/x');
  assert.equal(pagePathFromId('concept/kv-cache-full'), 'concept/kv-cache-full.md');

  for (const ok of ['concept/kv-cache-full', 'a', 'case/incident-2026-0101', 'concept/sub/x']) {
    assert.equal(isValidPageId(ok), true, ok);
  }
  for (const bad of [
    '',
    'concept/',
    '/concept/x',
    '../x',
    'concept/..',
    'concept/Trn',
    'concept/x_y',
    'concept/two--x',
    'concept/-x',
    'concept/x-',
    'concept/x.md',
    'concept\\x',
    'c:/x',
    '概念/x',
    null
  ]) {
    assert.equal(isValidPageId(bad), false, String(bad));
  }
  assert.throws(
    () => pagePathFromId('../etc/passwd'),
    (err) => err.code === 'WIKI_BAD_PATH'
  );
});

test('normalizeBody：BOM/CRLF/行尾空白/连续空行/首尾空行', () => {
  assert.equal(normalizeBody('\uFEFFabc\n'), 'abc\n');
  assert.equal(normalizeBody('a\r\nb\r\n'), 'a\nb\n');
  assert.equal(normalizeBody('a\rb'), 'a\nb\n');
  assert.equal(normalizeBody('a   \nb\t\n'), 'a\nb\n');
  // 3 个连续空行压成 2 个
  assert.equal(normalizeBody('a\n\n\n\nb\n'), 'a\n\n\nb\n');
  assert.equal(normalizeBody('a\n\n\n\n\nb\n'), 'a\n\n\nb\n');
  // 2 个空行不动
  assert.equal(normalizeBody('a\n\n\nb\n'), 'a\n\n\nb\n');
  // 只去行尾空白，行首缩进保留
  assert.equal(normalizeBody('\n\n a \n\n'), ' a\n');
  assert.equal(normalizeBody('a\n\n\n'), 'a\n');
  assert.equal(normalizeBody(''), '');
  assert.equal(normalizeBody('   \n\n\t\n'), '');
  // 幂等
  const once = normalizeBody('a\r\n\r\n\r\n\r\nb  \n\n');
  assert.equal(normalizeBody(once), once);
});

test('computeContentHash：格式、稳定性、区分内容', () => {
  const base = 'a\nb\nc\n';
  const hash = computeContentHash(base);
  assert.match(hash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(computeContentHash(''), 'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  for (const variant of ['a\r\nb\r\nc\r\n', 'a  \nb\t\nc\n', '\n\na\nb\nc\n\n\n', 'a\nb\nc']) {
    assert.equal(computeContentHash(variant), hash, JSON.stringify(variant));
  }
  assert.notEqual(computeContentHash('a\nb\nd\n'), hash);
});

test('parsePage：完整字段、未知键保留、退役的领域键静默忽略', () => {
  const page = parsePage(SAMPLE, { path: SAMPLE_PATH });
  assert.equal(page.id, 'procedure/sop-latency');
  assert.equal(page.path, SAMPLE_PATH);
  assert.equal(page.type, 'Procedure');
  assert.equal(page.title, 'SOP-推理-07 显存打满排查');
  assert.match(page.description, /显存打满的标准排查流程/);
  assert.deepEqual(page.tags, ['推理', '排障']);
  // 主题（领域）退役：Page 不再有 domain 字段，但旧文件的键仍原样留在 frontmatter 里（不报错）
  assert.equal('domain' in page, false);
  assert.equal(page.frontmatter['x-wiki-brain-domain'], 'INFER');
  assert.equal(page.status, 'stable');
  assert.equal(page.staleAfter, '2027-06-01');
  assert.equal(page.contentHash, 'sha256:deadbeef');
  assert.equal(page.hashMatches, false);
  assert.equal(page.generated.length, 1);
  assert.equal(page.generated[0].by, 'agent:wiki-brain/deepseek-v4.1-flash');
  assert.equal(page.verified.length, 1);
  assert.equal(page.verified[0].by, 'human:demo');
  assert.deepEqual(page.sources, [
    {
      id: 'serving-notes',
      resource: '/raw/serving-notes.md',
      title: '推理服务运维说明（2023 版）'
    }
  ]);
  assert.deepEqual(page.links, [
    { text: '显存打满', href: '../concept/kv-cache-full.md', target: 'concept/kv-cache-full' }
  ]);
  assert.deepEqual(page.footnotes, { 'serving-notes': '推理服务运维说明 第4章 3.2' });
  assert.deepEqual(page.conflicts, []);
  assert.ok(page.body.startsWith('# 适用条件\n'));
  assert.ok(!page.body.includes('---\ntype'));
  // 未知键保留
  assert.equal(page.frontmatter['x-unknown-first'], '保留我');
  assert.deepEqual(page.frontmatter['x-unknown-second'], { nested: [1, 2] });

});

test('parsePage：无 frontmatter、tags 字符串、generated 数组', () => {
  const plain = parsePage('# 只有正文\n\n内容\n', { path: 'concept/x.md' });
  assert.equal(plain.type, '');
  assert.equal(plain.title, '');
  assert.equal(plain.body, '# 只有正文\n\n内容\n');
  assert.equal(plain.id, 'concept/x');
  assert.deepEqual(plain.frontmatter, {});

  const tags = parsePage('---\ntype: Concept\ntags: 推理\n---\n\n正文\n', { path: 'concept/x.md' });
  assert.deepEqual(tags.tags, ['推理']);

  const records = parsePage(
    '---\ntype: Concept\ngenerated:\n  - { by: "agent:a", at: "2026-12-01" }\n  - { by: "agent:b", at: "2026-12-02" }\n---\n\n正文\n',
    { path: 'concept/x.md' }
  );
  assert.equal(records.generated.length, 2);
  assert.equal(records.generated[1].by, 'agent:b');
});

test('parsePage：YAML 错误与未闭合 frontmatter → WIKI_INVALID_PAGE', () => {
  const cases = [
    '---\ntype: [unclosed\n---\n\n正文\n',
    '---\ntype: Concept\n\n正文\n',
    '---\n- a\n- b\n---\n\n正文\n'
  ];
  for (const text of cases) {
    assert.throws(
      () => parsePage(text, { path: 'concept/x.md' }),
      (err) => err.code === 'WIKI_INVALID_PAGE',
      text
    );
  }
});

test('parsePage → serializePage → parsePage 往返深度相等', () => {
  const first = parsePage(SAMPLE, { path: SAMPLE_PATH });
  const text = serializePage(first);
  // 退役键 x-wiki-brain-domain 重写时丢弃：比较前从 first 的 frontmatter 里摘掉。
  const expected = { ...first, frontmatter: { ...first.frontmatter } };
  delete expected.frontmatter['x-wiki-brain-domain'];
  const second = parsePage(text, { path: SAMPLE_PATH });
  assert.deepStrictEqual(second, expected);
  assert.equal(second.frontmatter['x-wiki-brain-domain'], undefined);
  // 再序列化一次，文本完全一致（确定性）
  assert.equal(serializePage(second), text);
});

test('serializePage：已知键在前且顺序固定，未知键保持相对顺序', () => {
  const text = serializePage(parsePage(SAMPLE, { path: SAMPLE_PATH }));
  const fm = text.slice(4, text.indexOf('\n---\n'));
  let last = -1;
  for (const key of KNOWN_KEYS) {
    const idx = fm.indexOf(`\n${key}:`) >= 0 ? fm.indexOf(`\n${key}:`) : fm.indexOf(`${key}:`);
    if (idx < 0) continue;
    assert.ok(idx > last, `${key} 顺序不对`);
    last = idx;
  }
  assert.ok(fm.indexOf('x-unknown-first') < fm.indexOf('x-unknown-second'));
  assert.ok(fm.indexOf('x-unknown-first') > fm.indexOf('x-wiki-brain-conflicts:'));
});

test('serializePage：只有 frontmatter 的页面字面量也能正确序列化', () => {
  const text = serializePage({
    id: 'concept/x',
    path: 'concept/x.md',
    type: 'Concept',
    title: 'X',
    description: 'D',
    tags: undefined,
    status: undefined,
    staleAfter: undefined,
    frontmatter: {
      type: 'Concept',
      title: 'X',
      description: 'D',
      tags: ['推理'],
      'x-wiki-brain-domain': 'INFER',
      generated: [{ by: 'agent:a', at: '2026-12-01' }]
    },
    body: '# 小节\n\n正文。[^m]\n'
  });
  assert.match(text, /tags:\n {2}- 推理/);
  // 旧格式里带过来的领域键被静默丢弃，不写回文件
  assert.doesNotMatch(text, /x-wiki-brain-domain/);
  assert.match(text, /generated:\n {2}- by: agent:a/);
  const parsed = parsePage(text, { path: 'concept/x.md' });
  assert.deepEqual(parsed.tags, ['推理']);
});

test('serializePage：generated/verified 保持原形状（单条对象 / 多条数组）', () => {
  const single = serializePage(parsePage(SAMPLE, { path: SAMPLE_PATH }));
  assert.match(single, /generated:\n {2}by: /);
  assert.match(single, /verified:\n {2}by: /);

  const oneArrayText = SAMPLE.replace(
    'generated: { by: "agent:wiki-brain/deepseek-v4.1-flash", at: "2026-12-09T01:30:00+08:00" }',
    'generated: [{ by: "agent:wiki-brain/deepseek-v4.1-flash", at: "2026-12-09T01:30:00+08:00" }]'
  );
  const oneArray = serializePage(parsePage(oneArrayText, { path: SAMPLE_PATH }));
  assert.match(oneArray, /generated:\n {2}- by: /);

  const twoText = SAMPLE.replace(
    'verified: { by: "human:demo", at: "2026-12-09T08:00:00+08:00" }',
    'verified:\n  - { by: "human:demo", at: "2026-12-09T08:00:00+08:00" }\n  - { by: "human:lisi", at: "2026-12-10T08:00:00+08:00" }'
  );
  const two = serializePage(parsePage(twoText, { path: SAMPLE_PATH }));
  assert.match(two, /verified:\n {2}- by: /);
});

test('序列化写的是 normalizeBody：CRLF/行尾空白/连续空行不影响哈希', () => {
  const body = '# 小节\n\n结论一。[^manual]\n\n\n\n结论二。\n';
  const hash = computeContentHash(body);
  const text = `---\ntype: Concept\ntitle: T\ndescription: D\nx-wiki-brain-content-hash: "${hash}"\nsources:\n  - { id: manual, resource: /raw/m.md }\n---\n\n# 小节  \r\n\r\n结论一。[^manual]\r\n\r\n\r\n\r\n结论二。`;
  const page = parsePage(text, { path: 'concept/x.md' });
  assert.equal(page.hashMatches, true);
  const written = serializePage(page);
  assert.ok(written.includes('\n# 小节\n\n结论一。[^manual]\n\n\n结论二。\n'));
  const reread = parsePage(written, { path: 'concept/x.md' });
  assert.equal(reread.contentHash, page.contentHash);
  assert.equal(reread.hashMatches, true);
  assert.equal(reread.body, page.body);
  assert.equal(serializePage(withContentHash(reread)), written);
});

test('旧格式页兼容：x-wiki-brain-domain 静默忽略，重写丢弃且内容哈希 / 复核状态不变', () => {
  const body = '# 现象\n\n显存打满。[^manual]\n\n[^manual]: 说明 第 4 章\n';
  const hash = computeContentHash(body);
  const oldText = `---\ntype: Concept\ntitle: 显存打满\ndescription: 旧格式页面\ntags: [推理]\nx-wiki-brain-domain: INFER\nstatus: stable\nverified: { by: "human:demo", at: "2026-12-05T09:00:00+08:00" }\nx-wiki-brain-content-hash: "${hash}"\nsources:\n  - { id: manual, resource: /raw/manual.md }\n---\n\n${body}`;
  const now = '2026-12-09T12:00:00+08:00';
  const page = parsePage(oldText, { path: 'concept/kv-cache-full.md' });
  // 旧键不报错、不阻塞：仍能解析，domain 字段不存在，frontmatter 原样保留
  assert.equal(page.type, 'Concept');
  assert.equal('domain' in page, false);
  assert.equal(page.frontmatter['x-wiki-brain-domain'], 'INFER');
  assert.equal(page.hashMatches, true);
  const before = computeTrust(page, { now });
  assert.equal(before.lamp, 'green');
  assert.equal(before.label, '已复核');

  // 重写（serializePage）→ 旧键被丢弃，正文与哈希字节不变
  const rewritten = serializePage(page);
  assert.doesNotMatch(rewritten, /x-wiki-brain-domain/);
  assert.equal(rewritten.includes(body), true);
  const reread = parsePage(rewritten, { path: 'concept/kv-cache-full.md' });
  assert.equal(reread.frontmatter['x-wiki-brain-domain'], undefined);
  assert.equal(reread.contentHash, page.contentHash);
  assert.equal(reread.hashMatches, true);
  // frontmatter 变化不影响复核状态
  assert.deepEqual(computeTrust(reread, { now }), before);
});

test('extractLinks：相对/根/外部/锚点/非 md/wikilink/越界', () => {
  const body = [
    '[相对](../concept/a.md)',
    '[根](/procedure/b.md#步骤)',
    '[带标题](../concept/a.md "标题")',
    '[外部](https://example.com/x.md)',
    '[锚点](#局部)',
    '[图片](pic.png)',
    '[无扩展](note)',
    '[[wikilink]]',
    '![图](../img/x.png)',
    '[越界](../../outside.md)'
  ].join('\n');
  const links = extractLinks(body, { path: 'case/wo.md' });
  const byText = new Map(links.map((link) => [link.text, link]));
  assert.equal(byText.get('相对').target, 'concept/a');
  assert.equal(byText.get('根').target, 'procedure/b');
  assert.equal(byText.get('带标题').target, 'concept/a');
  assert.equal(byText.get('外部').target, null);
  assert.equal(byText.get('锚点').target, null);
  assert.equal(byText.get('图片').target, null);
  assert.equal(byText.get('无扩展').target, null);
  assert.equal(byText.has('wikilink'), false);
  assert.equal(byText.has('图'), false);
  assert.equal(byText.get('越界').target, null);
  // 根相对链接在干净路径下同样成立
  assert.equal(extractLinks('[x](/concept/y.md)')[0].target, 'concept/y');
});

test('extractFootnotes：多条定义与缩进续行', () => {
  const notes = extractFootnotes(
    '正文[^a] 与 [^b]\n\n[^a]: 第一行\n  续行\n[^b]: 第二行\n'
  );
  assert.deepEqual(notes, { a: '第一行 续行', b: '第二行' });
  assert.deepEqual(extractFootnotes('没有脚注\n'), {});
});

test('computeTrust：红/绿/黄全部分支（注入 now）', () => {
  const now = '2026-12-09T12:00:00+08:00';
  const human = { by: 'human:demo', at: '2026-12-05T09:00:00+08:00' };

  // 1) 冲突 → 红，tier 仍按规则算
  const conflict = [{ with: '/case/x.md', topic: '复位后是否自检', claim: 'a', theirs: 'b' }];
  const red = computeTrust(makePage({ verified: [human], conflicts: conflict }), { now });
  assert.deepEqual(red, {
    tier: 'human-reviewed',
    lamp: 'red',
    label: '有矛盾',
    reason: '复位后是否自检'
  });
  const redUnverified = computeTrust(makePage({ conflicts: conflict }), { now });
  assert.equal(redUnverified.tier, 'unverified');
  assert.equal(redUnverified.lamp, 'red');
  const redMachine = computeTrust(
    makePage({ conflicts: conflict, verified: [{ by: 'agent:x', at: '2026-12-05T09:00:00+08:00' }] }),
    { now }
  );
  assert.equal(redMachine.tier, 'machine-confirmed');
  assert.equal(redMachine.lamp, 'red');

  // 2) 有效人工复核 → 绿
  assert.deepEqual(computeTrust(makePage({ verified: [human] }), { now }), {
    tier: 'human-reviewed',
    lamp: 'green',
    label: '已复核',
    reason: '由 human:demo 于 2026-12-05T09:00:00+08:00 复核'
  });

  // 3) 机器复核 → 黄
  assert.deepEqual(computeTrust(makePage({ verified: [{ by: 'agent:wiki-brain/x', at: '2026-12-05' }] }), { now }), {
    tier: 'machine-confirmed',
    lamp: 'yellow',
    label: '机器复核',
    reason: '机器复核按未复核处理'
  });
  const machinePrefix = computeTrust(makePage({ verified: [{ by: 'machine:legacy', at: '2026-12-05' }] }), { now });
  assert.equal(machinePrefix.tier, 'machine-confirmed');

  // 4) 哈希不符
  assert.deepEqual(computeTrust(makePage({ verified: [human], hashMatches: false }), { now }), {
    tier: 'unverified',
    lamp: 'yellow',
    label: '正文被手工修改',
    reason: '内容哈希与记录不符'
  });

  // 5) 已过期
  assert.deepEqual(computeTrust(makePage({ verified: [human], staleAfter: '2026-06-01' }), { now }), {
    tier: 'unverified',
    lamp: 'yellow',
    label: '已过期',
    reason: 'stale_after = 2026-06-01'
  });

  // 6) 复核早于最近生成 → 复核已失效
  const staleReview = computeTrust(
    makePage({
      verified: [human],
      generated: [{ by: 'agent:a', at: '2026-12-08T09:00:00+08:00' }]
    }),
    { now }
  );
  assert.deepEqual(staleReview, {
    tier: 'unverified',
    lamp: 'yellow',
    label: '复核已失效',
    reason: '复核后正文被改写'
  });

  // 7) 什么都没 → 未复核
  assert.deepEqual(computeTrust(makePage(), { now }), {
    tier: 'unverified',
    lamp: 'yellow',
    label: '未复核',
    reason: ''
  });

  // 8) 边界：复核时间 == 最近生成时间 → 有效
  const boundary = computeTrust(
    makePage({
      verified: [{ by: 'human:demo', at: '2026-12-01T10:00:00+08:00' }],
      generated: [{ by: 'agent:a', at: '2026-12-01T10:00:00+08:00' }]
    }),
    { now }
  );
  assert.equal(boundary.label, '已复核');
  // 边界：now == stale_after → 过期
  const staleBoundary = computeTrust(
    makePage({ verified: [human], staleAfter: '2026-12-09T12:00:00+08:00' }),
    { now }
  );
  assert.equal(staleBoundary.label, '已过期');
  // now 传函数也支持
  assert.equal(computeTrust(makePage({ verified: [human] }), { now: () => new Date(now) }).label, '已复核');
});

test('computeTrust：没有内容哈希 → 未记录哈希（排在校验不符之前，且不会变绿）', () => {
  const now = '2026-12-09T12:00:00+08:00';
  // 外部导入页：frontmatter 里没有 x-wiki-brain-content-hash
  const noHash = parsePage(
    '---\ntype: Concept\ntitle: 外部导入页\ndescription: 没有记录哈希的页面\n---\n\n# 现象\n\n正文。\n',
    { path: 'concept/no-hash.md' }
  );
  assert.equal(noHash.contentHash, null);
  assert.equal(noHash.hashMatches, false);
  assert.deepEqual(computeTrust(noHash, { now }), {
    tier: 'unverified',
    lamp: 'yellow',
    label: '未记录哈希',
    reason: '页面没有 x-wiki-brain-content-hash'
  });

  // 即使有人工复核记录，无哈希页也不变绿（复核接口会补盖哈希）
  const reviewed = {
    ...noHash,
    verified: [{ by: 'human:demo', at: '2026-12-09T09:00:00+08:00' }]
  };
  const trust = computeTrust(reviewed, { now });
  assert.equal(trust.tier, 'unverified');
  assert.equal(trust.lamp, 'yellow');
  assert.equal(trust.label, '未记录哈希');
  assert.equal(trust.reason, '页面没有 x-wiki-brain-content-hash');

  // “未记录哈希”排在“正文被手工修改”之前：无哈希且 hashMatches 为 false 时也一样
  const forced = { ...noHash, hashMatches: false };
  assert.equal(computeTrust(forced, { now }).label, '未记录哈希');
});

test('validatePage：正常路径与全部错误码', () => {
  const ok = makePage();
  assert.deepEqual(validatePage(ok), { ok: true, errors: [] });

  const codes = (page) => validatePage(page).errors.map((e) => e.code);
  assert.ok(codes(makePage({ type: '' })).includes('missing-type'));
  assert.ok(codes(makePage({ type: 'Note' })).includes('bad-type'));
  assert.ok(codes(makePage({ title: '  ' })).includes('missing-title'));
  assert.ok(codes(makePage({ description: '' })).includes('missing-description'));
  assert.ok(codes(makePage({ body: '\n\n' })).includes('empty-body'));
  assert.ok(codes(makePage({ id: 'Bad/ID' })).includes('bad-id'));
  assert.ok(
    codes(makePage({ footnotes: { ghost: 'x' }, body: '正文[^ghost]\n' })).includes('unknown-source-id')
  );
  assert.ok(
    codes(makePage({ sources: [{ id: 'a', resource: 'raw/x.md' }] })).includes('bad-source-resource')
  );
  assert.ok(
    codes(makePage({ sources: [{ id: 'a', resource: '/notes/x.md' }] })).includes('bad-source-resource')
  );
  // /raw/ 下可以是任意扩展名（pdf、docx…），但空路径与 .. 非法
  assert.deepEqual(
    validatePage(makePage({ sources: [{ id: 'manual', resource: '/raw/x.txt' }] })),
    { ok: true, errors: [] }
  );
  assert.ok(
    codes(makePage({ sources: [{ id: 'a', resource: '/raw/' }] })).includes('bad-source-resource')
  );
  assert.ok(
    codes(makePage({ sources: [{ id: 'a', resource: '/raw/../secret.md' }] })).includes('bad-source-resource')
  );
  // /<type-dir>/….md 合法
  assert.deepEqual(
    validatePage(makePage({ sources: [{ id: 'manual', resource: '/case/x.md' }] })),
    { ok: true, errors: [] }
  );
});

test('withGenerated / withVerified / withContentHash：不可变且 frontmatter 同步', () => {
  const page = makePage();
  const snapshot = structuredClone(page);

  const generated = withGenerated(page, { by: 'agent:wiki-brain/next', at: '2026-12-09T10:00:00+08:00' });
  assert.notEqual(generated, page);
  assert.equal(generated.generated.length, 2);
  assert.equal(generated.generated[1].by, 'agent:wiki-brain/next');
  assert.equal(generated.frontmatter.generated.length, 2);
  assert.deepStrictEqual(page, snapshot);

  const verified = withVerified(page, { by: 'human:demo', at: '2026-12-09T10:00:00+08:00' });
  assert.equal(verified.verified.length, 1);
  assert.deepEqual(verified.verified[0], { by: 'human:demo', at: '2026-12-09T10:00:00+08:00' });
  assert.deepEqual(verified.frontmatter.verified, verified.verified[0]); // 单条 → 对象
  assert.deepStrictEqual(page, snapshot);

  const hashed = withContentHash(page);
  assert.equal(hashed.hashMatches, true);
  assert.equal(hashed.contentHash, computeContentHash(page.body));
  assert.equal(hashed.frontmatter['x-wiki-brain-content-hash'], hashed.contentHash);
  assert.notEqual(hashed.contentHash, page.contentHash);
  assert.deepStrictEqual(page, snapshot);
});

test('withStatus / withConflicts：替换字段并同步 frontmatter', () => {
  const page = makePage({ status: 'stable' });
  const retired = withStatus(page, 'deprecated', { supersededBy: '/concept/new.md' });
  assert.equal(retired.status, 'deprecated');
  assert.equal(retired.frontmatter.status, 'deprecated');
  assert.equal(retired.frontmatter.superseded_by, '/concept/new.md');
  const cleaned = withStatus(retired, 'stable', { supersededBy: null });
  assert.equal(cleaned.frontmatter.superseded_by, undefined);

  const list = [
    { with: '/case/x.md', topic: 't', claim: 'a', theirs: 'b', detected_at: '2026-12-01' }
  ];
  const conflicted = withConflicts(page, list);
  assert.equal(conflicted.conflicts.length, 1);
  assert.equal(conflicted.frontmatter['x-wiki-brain-conflicts'].length, 1);
  const cleared = withConflicts(conflicted, []);
  assert.deepEqual(cleared.conflicts, []);
  assert.equal(cleared.frontmatter['x-wiki-brain-conflicts'], undefined);
});
