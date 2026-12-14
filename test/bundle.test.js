// bundle.js 单元测试：concept 判定、扫描、统计、index 重算、指纹、邻接、冲突。
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import {
  bundleFingerprint,
  findConflicts,
  isConceptPath,
  linkTargets,
  renderIndex,
  scanBundle
} from '../lib/host/bundle.js';
import { PAGE_TYPES } from '../lib/host/wiki.js';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(repo, 'test', 'fixtures', 'kb-mini');
const NOW = '2026-12-09T00:00:00+08:00';

/** @param {import('node:test').TestContext} t @param {string} label */
async function makeTmpDir(t, label) {
  const base = join(repo, '.tmp-test');
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, `${label}-`));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

const INDEX_TEXT = `---
okf_version: "0.3"
title: 测试库
description: 测试用知识库
---
`;

/** 造一页最小合法页面。`legacyDomain` 用于造旧格式（主题退役前）的页面。 */
function pageText(id, { type = 'Concept', legacyDomain = null, title = id, body = '' } = {}) {
  const legacy = legacyDomain === null ? '' : `x-wiki-brain-domain: ${legacyDomain}\n`;
  return `---
type: ${type}
title: ${title}
description: ${title} 的描述
tags: [测试]
${legacy}status: stable
generated: { by: "agent:wiki-brain/test", at: "2026-12-01T10:00:00+08:00" }
sources:
  - { id: m, resource: /raw/m.md }
---

${body || `# 小节\n\n内容。[^m]\n\n[^m]: 出处\n`}`;
}

/** 写一个最小知识库到 dir。 */
async function writeKb(dir, files) {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'index.md'), INDEX_TEXT, 'utf8');
  for (const [rel, text] of Object.entries(files)) {
    const abs = join(dir, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, text, 'utf8');
  }
}

test('isConceptPath：路径判定（点开头/raw/index/log/AGENTS/README/非 md）', () => {
  for (const ok of [
    'concept/kv-cache-full.md',
    './concept/kv-cache-full.md',
    'a.md',
    'concept/sub/deep.md',
    'source/中文资料.md'
  ]) {
    assert.equal(isConceptPath(ok), true, ok);
  }
  for (const bad of [
    '',
    'index.md',
    'log.md',
    'AGENTS.md',
    'README.md',
    'readme.md',
    'raw/manual.md',
    '.wiki-brain/graph.md',
    '.hidden/x.md',
    'concept/.hidden.md',
    'concept/x.txt',
    '/concept/x.md',
    'concept//x.md',
    null
  ]) {
    assert.equal(isConceptPath(bad), false, String(bad));
  }
});

test('scanBundle：kb-mini 夹具的页面、信任、边、统计、问题', async () => {
  const bundle = await scanBundle(FIXTURE, { now: NOW });

  assert.equal(bundle.root, FIXTURE);
  assert.equal(bundle.index.title, 'kb-mini 测试知识库');
  assert.match(bundle.index.description, /最小 OKF bundle/);
  assert.equal(bundle.index.okf_version, '0.3');
  assert.equal('domains' in bundle.index, false, 'index 不再有 domains');
  assert.equal(bundle.pages.length, 9);
  assert.equal(bundle.byId.size, 9);
  for (const page of bundle.pages) {
    assert.ok(page.trust, `${page.id} 缺 trust`);
    assert.deepEqual(Object.keys(page.trust).sort(), ['label', 'lamp', 'reason', 'tier']);
  }

  const expected = {
    'source/serving-notes': ['green', 'human-reviewed', '已复核'],
    'source/batch-notes': ['yellow', 'unverified', '复核已失效'],
    'entity/paged-kv': ['yellow', 'unverified', '未复核'],
    'concept/kv-cache-full': ['yellow', 'machine-confirmed', '机器复核'],
    'concept/batch-backlog': ['yellow', 'unverified', '正文被手工修改'],
    'procedure/sop-oom': ['red', 'human-reviewed', '有矛盾'],
    'case/incident-2026-0101': ['red', 'unverified', '有矛盾'],
    'procedure/sop-backlog': ['yellow', 'unverified', '已过期'],
    'overview/batch-start': ['yellow', 'unverified', '未复核']
  };
  assert.deepEqual(bundle.pages.map((p) => p.id), Object.keys(expected).sort());
  for (const [id, [lamp, tier, label]] of Object.entries(expected)) {
    const page = bundle.byId.get(id);
    assert.equal(page.trust.lamp, lamp, `${id} lamp`);
    assert.equal(page.trust.tier, tier, `${id} tier`);
    assert.equal(page.trust.label, label, `${id} label`);
  }
  assert.equal(bundle.byId.get('concept/batch-backlog').hashMatches, false);
  assert.equal(bundle.byId.get('concept/kv-cache-full').hashMatches, true);

  assert.deepEqual(bundle.stats, {
    pages: 9,
    edges: 13,
    sources: 2,
    byType: { Source: 2, Entity: 1, Concept: 2, Procedure: 2, Case: 1, Overview: 1 },
    byLamp: { green: 1, yellow: 6, red: 2 },
    conflicts: 1,
    stale: 1,
    hashMismatch: 1,
    verified: 2,
    unverified: 7,
    scaleLimit: 500,
    scaleWarning: false
  });
  assert.deepEqual(bundle.problems, []);

  // 边：链接边 + 来源边，去重，死链不产生边
  const edgeKeys = bundle.edges.map((e) => `${e.source}|${e.target}|${e.kind}`).sort();
  assert.deepEqual(edgeKeys, [
    'case/incident-2026-0101|procedure/sop-oom|link',
    'case/incident-2026-0101|source/serving-notes|source',
    'concept/batch-backlog|procedure/sop-backlog|link',
    'concept/kv-cache-full|procedure/sop-oom|link',
    'entity/paged-kv|concept/kv-cache-full|link',
    'procedure/sop-backlog|case/incident-2026-0101|link',
    'procedure/sop-backlog|concept/batch-backlog|link',
    'procedure/sop-backlog|source/batch-notes|link',
    'procedure/sop-oom|case/incident-2026-0101|link',
    'procedure/sop-oom|entity/paged-kv|link',
    'source/batch-notes|procedure/sop-backlog|link',
    'source/serving-notes|concept/kv-cache-full|link',
    'source/serving-notes|entity/paged-kv|link'
  ].sort());
  assert.ok(!edgeKeys.some((key) => key.includes('infer-missing')), '死链不应产生边');

  // 确定性：同一输入两次扫描结果一致
  const again = await scanBundle(FIXTURE, { now: NOW });
  assert.equal(
    JSON.stringify({ pages: again.pages, edges: again.edges, stats: again.stats, problems: again.problems }),
    JSON.stringify({ pages: bundle.pages, edges: bundle.edges, stats: bundle.stats, problems: bundle.problems })
  );
});

test('renderIndex：夹具 index.md 与工具重算结果完全一致', async () => {
  const bundle = await scanBundle(FIXTURE, { now: NOW });
  const disk = await readFile(join(FIXTURE, 'index.md'), 'utf8');
  assert.equal(renderIndex(bundle), disk);
  assert.equal(renderIndex(bundle), renderIndex(await scanBundle(FIXTURE, { now: NOW })));
});

test('scanBundle：index.md 正文漂移 → index-drift；重写后消失', async (t) => {
  const dir = await makeTmpDir(t, 'A1-bundle');
  const kb = join(dir, 'kb');
  await cp(FIXTURE, kb, { recursive: true });
  await appendFile(join(kb, 'index.md'), '\n- 手写漂移行\n', 'utf8');

  const drifted = await scanBundle(kb, { now: NOW });
  const problem = drifted.problems.find((p) => p.code === 'index-drift');
  assert.ok(problem, '应报 index-drift');
  assert.equal(problem.id, 'index.md');
  assert.equal(typeof problem.message, 'string');

  // 用 renderIndex 重写后不再有漂移
  await writeFile(join(kb, 'index.md'), renderIndex(drifted), 'utf8');
  const fixed = await scanBundle(kb, { now: NOW });
  assert.equal(fixed.problems.some((p) => p.code === 'index-drift'), false);
});

test('scanBundle：缺 index / 空目录（不再要求主题词表）', async (t) => {
  const dir = await makeTmpDir(t, 'A1-bundle');
  const empty = await scanBundle(dir, { now: NOW });
  assert.equal(empty.pages.length, 0);
  assert.equal(empty.stats.pages, 0);
  assert.equal(empty.stats.edges, 0);
  assert.equal(empty.stats.sources, 0);
  assert.equal(empty.index.title, dir.split('/').pop()); // 回落成目录名
  assert.ok(empty.problems.some((p) => p.code === 'index-missing'));

  const kb = join(dir, 'kb');
  await writeKb(kb, { 'concept/a.md': pageText('concept/a') });
  await writeFile(join(kb, 'index.md'), '---\ntitle: 无词表\n---\n\n# 无词表\n', 'utf8');
  const noDomains = await scanBundle(kb, { now: NOW });
  // 主题退役：缺词表不再是 problem
  assert.equal(noDomains.problems.some((p) => p.code === 'missing-domains'), false);
  assert.equal('domains' in noDomains.index, false);
  assert.equal('domain' in noDomains.byId.get('concept/a'), false);
});

test('scanBundle：旧格式库（index 带 x-wiki-brain-domains、页面带 x-wiki-brain-domain）正常扫描', async (t) => {
  const dir = await makeTmpDir(t, 'A1-bundle');
  const kb = join(dir, 'kb');
  await writeKb(kb, {
    'concept/a.md': pageText('concept/a', { legacyDomain: 'INFER' }),
    'concept/b.md': pageText('concept/b', { legacyDomain: 'BATCH' })
  });
  // 旧版 index.md：frontmatter 里带着主题词表
  await writeFile(
    join(kb, 'index.md'),
    `---\nokf_version: "0.3"\ntitle: 旧库\ndescription: 主题退役前的库\nx-wiki-brain-domains:\n  - { id: INFER, name: 推理, color: "#22D3EE" }\n  - { id: BATCH, name: 批处理, color: "#F87171" }\n---\n\n# 旧库\n\n主题退役前的库\n`,
    'utf8'
  );
  const bundle = await scanBundle(kb, { now: NOW });
  // 旧词表静默忽略：不报 problem、index 不带 domains、页面不带 domain
  assert.deepEqual(bundle.problems.filter((p) => p.code !== 'index-drift'), []);
  assert.equal('domains' in bundle.index, false);
  assert.equal(bundle.pages.length, 2);
  for (const id of ['concept/a', 'concept/b']) {
    const page = bundle.byId.get(id);
    assert.equal('domain' in page, false, `${id} 不应有 domain`);
    // 旧键仍原样留在 frontmatter（解析不丢信息），重写时由 serializePage 丢弃
    assert.ok(['INFER', 'BATCH'].includes(page.frontmatter['x-wiki-brain-domain']));
  }
  // 旧词表也不出现在渲染结果里
  assert.doesNotMatch(renderIndex(bundle), /x-wiki-brain-domain/);
});

test('scanBundle：坏页跳过并记 problem；旧领域键不影响解析', async (t) => {
  const dir = await makeTmpDir(t, 'A1-bundle');
  const kb = join(dir, 'kb');
  await writeKb(kb, {
    'concept/ok.md': pageText('concept/ok'),
    'concept/broken.md': '---\ntype: [unclosed\n---\n\n正文\n',
    'concept/other-domain.md': pageText('concept/other-domain', { legacyDomain: 'BATCH' })
  });
  const bundle = await scanBundle(kb, { now: NOW });
  assert.deepEqual(bundle.pages.map((p) => p.id), ['concept/ok', 'concept/other-domain']);
  const bad = bundle.problems.find((p) => p.code === 'invalid-page');
  assert.ok(bad);
  assert.equal(bad.id, 'concept/broken');
  // 退役的领域键被静默忽略：页面照常解析，只是不再有 domain 维度
  const other = bundle.byId.get('concept/other-domain');
  assert.equal('domain' in other, false);
  assert.equal(other.frontmatter['x-wiki-brain-domain'], 'BATCH');
  assert.ok(bundle.problems.some((p) => p.code === 'index-drift'), 'index 未包含页面，应报漂移');
});

test('scanBundle：同一目标重复链接/来源只产生一条边，自链接忽略', async (t) => {
  const dir = await makeTmpDir(t, 'A1-bundle');
  const kb = join(dir, 'kb');
  const a = `---
type: Concept
title: A
description: A 的描述
sources:
  - { id: m, resource: /raw/m.md }
  - { id: b1, resource: /concept/b.md }
  - { id: b2, resource: /concept/b.md }
---

# 小节

[a](../concept/b.md) 再 [a2](../concept/b.md)，还有[自链接](../concept/a.md)。[^m]

[^m]: 出处
`;
  await writeKb(kb, { 'concept/a.md': a, 'concept/b.md': pageText('concept/b') });
  const bundle = await scanBundle(kb, { now: NOW });
  const keys = bundle.edges.map((e) => `${e.source}|${e.target}|${e.kind}`).sort();
  assert.deepEqual(keys, ['concept/a|concept/b|link', 'concept/a|concept/b|source']);
  assert.equal(bundle.stats.edges, 2);
});

test('scanBundle：规模上限 500 页触发 scaleWarning', async (t) => {
  const dir = await makeTmpDir(t, 'A1-bundle');
  const kb = join(dir, 'kb');
  await mkdir(kb, { recursive: true });
  await writeFile(join(kb, 'index.md'), INDEX_TEXT, 'utf8');
  await mkdir(join(kb, 'concept'), { recursive: true });
  const writes = [];
  for (let i = 0; i < 501; i += 1) {
    writes.push(
      writeFile(join(kb, 'concept', `p-${String(i).padStart(3, '0')}.md`), pageText(`concept/p-${i}`, { title: `页面 ${i}` }), 'utf8')
    );
  }
  await Promise.all(writes);
  const bundle = await scanBundle(kb, { now: NOW });
  assert.equal(bundle.stats.pages, 501);
  assert.equal(bundle.stats.scaleWarning, true);
  assert.equal(bundle.stats.byType.Concept, 501);
});

test('renderIndex：分节顺序、中文标题排序、并列按 id、frontmatter 键', () => {
  const pages = [
    { id: 'concept/b', path: 'concept/b.md', type: 'Concept', title: '同样的标题', description: 'b' },
    { id: 'concept/a', path: 'concept/a.md', type: 'Concept', title: '同样的标题', description: 'a' },
    { id: 'entity/x', path: 'entity/x.md', type: 'Entity', title: '乙设备', description: '' },
    { id: 'entity/y', path: 'entity/y.md', type: 'Entity', title: '甲设备', description: '有\n换行 的描述' },
    { id: 'overview/o', path: 'overview/o.md', type: 'Overview', title: '总览', description: 'o' },
    { id: 'case/c', path: 'case/c.md', type: 'Case', title: '案例', description: 'c' },
    { id: 'procedure/p', path: 'procedure/p.md', type: 'Procedure', title: '流程', description: 'p' },
    { id: 'source/s', path: 'source/s.md', type: 'Source', title: '资料', description: 's' }
  ];
  const bundle = {
    root: '/kb',
    index: {
      okf_version: '0.3',
      title: '排序测试',
      description: '描述'
    },
    pages,
    byId: new Map(pages.map((p) => [p.id, p])),
    edges: [],
    stats: {},
    problems: []
  };
  const text = renderIndex(bundle);
  const match = /^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/.exec(text);
  assert.ok(match, 'index 结构应为 frontmatter + 正文');
  const fm = YAML.parse(match[1]);
  assert.deepEqual(Object.keys(fm), ['okf_version', 'title', 'description']);
  assert.equal(fm.okf_version, '0.3');
  assert.equal(renderIndex(bundle), text, '确定性');

  const body = match[2];
  const sectionOrder = [...body.matchAll(/^## (\w+)$/gm)].map((m) => m[1]);
  assert.deepEqual(sectionOrder, ['Source', 'Entity', 'Concept', 'Procedure', 'Case', 'Overview']);
  // 节内按标题 localeCompare('zh-Hans-CN')：八 > 牵？不假设具体顺序，只验证与 localeCompare 一致
  const expectedEntityOrder = ['entity/y', 'entity/x'].sort((a, b) => {
    const ta = pages.find((p) => p.id === a).title;
    const tb = pages.find((p) => p.id === b).title;
    return ta.localeCompare(tb, 'zh-Hans-CN') || (a < b ? -1 : 1);
  });
  const entityLines = body
    .split('## Entity')[1]
    .split('## Concept')[0]
    .split('\n')
    .filter((line) => line.startsWith('- '));
  assert.deepEqual(
    entityLines.map((line) => /\(([^)]+)\)/.exec(line)[1]),
    expectedEntityOrder.map((id) => `${id}.md`)
  );
  // 同标题并列按 id
  const conceptLines = body
    .split('## Concept')[1]
    .split('## Procedure')[0]
    .split('\n')
    .filter((line) => line.startsWith('- '));
  assert.deepEqual(conceptLines.map((line) => /\(([^)]+)\)/.exec(line)[1]), ['concept/a.md', 'concept/b.md']);
  // description 里的换行被压成单行
  assert.ok(body.includes('- [甲设备](entity/y.md) — 有 换行 的描述'));
  assert.ok(!body.includes('有\n换行'));
  // 空类型不出现分节（这里都有，用另一个 bundle 验证）
  const onlyConcept = renderIndex({ ...bundle, pages: [pages[0]] });
  assert.ok(!onlyConcept.includes('## Source'));
  assert.ok(onlyConcept.includes('## Concept'));
});

test('bundleFingerprint：稳定、随 concept/raw 变化、忽略 .wiki-brain', async (t) => {
  const dir = await makeTmpDir(t, 'A1-bundle');
  const kb = join(dir, 'kb');
  await cp(FIXTURE, kb, { recursive: true });

  const first = await bundleFingerprint(kb);
  assert.match(first, /^sha256:[0-9a-f]{64}$/);
  assert.equal(await bundleFingerprint(kb), first);

  // .wiki-brain 里的变化不影响指纹
  await mkdir(join(kb, '.wiki-brain'), { recursive: true });
  await writeFile(join(kb, '.wiki-brain', 'graph.json'), '{"x":1}', 'utf8');
  assert.equal(await bundleFingerprint(kb), first);

  // concept 文件变化 → 指纹变化
  await appendFile(join(kb, 'concept', 'kv-cache-full.md'), '\n追加一行。\n', 'utf8');
  const afterPage = await bundleFingerprint(kb);
  assert.notEqual(afterPage, first);

  // raw 文件变化 → 指纹变化
  await appendFile(join(kb, 'raw', 'serving-notes.md'), '\n追加一行。\n', 'utf8');
  assert.notEqual(await bundleFingerprint(kb), afterPage);
});

test('bundleFingerprint / scanBundle：错误码', async (t) => {
  const dir = await makeTmpDir(t, 'A1-bundle');
  const missing = join(dir, 'nope');
  await assert.rejects(() => bundleFingerprint(missing), (err) => err.code === 'KB_NOT_FOUND');
  await assert.rejects(() => scanBundle(missing, { now: NOW }), (err) => err.code === 'KB_NOT_FOUND');
  await assert.rejects(() => scanBundle('', { now: NOW }), (err) => err.code === 'WIKI_BAD_PATH');
  await assert.rejects(() => bundleFingerprint(''), (err) => err.code === 'WIKI_BAD_PATH');
});

test('linkTargets：无向合并、含孤页、含全部页面', async () => {
  const bundle = await scanBundle(FIXTURE, { now: NOW });
  const adjacency = linkTargets(bundle);
  assert.equal(adjacency.size, 9);
  for (const page of bundle.pages) assert.ok(adjacency.has(page.id));
  // 无向：source/serving-notes ←→ entity/paged-kv
  assert.ok(adjacency.get('source/serving-notes').has('entity/paged-kv'));
  assert.ok(adjacency.get('entity/paged-kv').has('source/serving-notes'));
  // 来源边也算邻接
  assert.ok(adjacency.get('source/serving-notes').has('case/incident-2026-0101'));
  // 孤页
  assert.equal(adjacency.get('overview/batch-start').size, 0);
});

test('findConflicts：冲突对去重、方向与字段', async () => {
  const bundle = await scanBundle(FIXTURE, { now: NOW });
  const conflicts = findConflicts(bundle);
  assert.equal(conflicts.length, 1);
  const [conflict] = conflicts;
  assert.deepEqual(
    [conflict.a, conflict.b].sort(),
    ['case/incident-2026-0101', 'procedure/sop-oom'].sort()
  );
  assert.equal(conflict.topic, '复位后是否需要重新自检');
  assert.ok(conflict.claim.length > 0);
  assert.ok(conflict.theirs.length > 0);
  assert.equal(conflict.detected_at, '2026-11-28T10:00:00+08:00');

  // 只有一边写冲突记录时仍然只算一对
  const oneSided = {
    ...bundle,
    pages: bundle.pages.map((page) =>
      page.id === 'procedure/sop-oom' ? { ...page, conflicts: [] } : page
    )
  };
  assert.equal(findConflicts(oneSided).length, 1);

  // 冲突目标不存在 → 忽略
  const dangling = {
    ...bundle,
    pages: bundle.pages.map((page) => ({ ...page, conflicts: [{ ...page.conflicts[0], with: '/case/missing.md' }] }))
  };
  assert.deepEqual(findConflicts(dangling), []);
});

test('scanBundle：PAGE_TYPES 与 byType 键齐全（含 0）', async (t) => {
  const dir = await makeTmpDir(t, 'A1-bundle');
  const kb = join(dir, 'kb');
  await writeKb(kb, { 'concept/only.md': pageText('concept/only') });
  const bundle = await scanBundle(kb, { now: NOW });
  assert.deepEqual(Object.keys(bundle.stats.byType), PAGE_TYPES);
  assert.equal(bundle.stats.byType.Overview, 0);
});
