// kb.js 单元测试：扫描/图谱形状、index 自愈、layout 模式、writePage、状态与错误。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createKb } from '../lib/host/kb.js';
import { createSearch } from '../lib/host/search.js';
import { PAGE_TYPES, computeTrust, parsePage, serializePage } from '../lib/host/wiki.js';
import { renderIndex, scanBundle } from '../lib/host/bundle.js';

const REPO = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.join(REPO, 'test', 'fixtures', 'kb-mini');
const NOW = '2026-12-09T00:00:00+08:00';
const TMP_ROOT = path.join(REPO, '.tmp-test');
const tmpDirs = [];

after(async () => {
  for (const dir of tmpDirs) await fs.rm(dir, { recursive: true, force: true });
});

async function makeTmpDir(prefix) {
  await fs.mkdir(TMP_ROOT, { recursive: true });
  const dir = await fs.mkdtemp(path.join(TMP_ROOT, prefix));
  tmpDirs.push(dir);
  return dir;
}

/** 复制一份 kb-mini，返回 { dir, kb, search, graph }。 */
async function freshKb(prefix = 'A2-kb-') {
  const dir = await makeTmpDir(prefix);
  await fs.cp(FIXTURE, dir, { recursive: true });
  const search = createSearch();
  const kb = createKb({ name: 'kb-mini', root: dir, search, now: () => new Date(NOW) });
  const graph = await kb.load();
  return { dir, kb, search, graph };
}

const NODE_KEYS = [
  'id',
  'title',
  'type',
  'description',
  'tags',
  'status',
  'lamp',
  'tier',
  'label',
  'reason',
  'inDegree',
  'outDegree',
  'x',
  'y',
  'z'
];

const NEW_PAGE_TEXT = `---
type: Concept
title: 外部新增页
description: 通过外部编辑加入的页面。
tags:
  - 推理
x-wiki-brain-domain: INFER
status: draft
---

# 现象

外部新增内容，指向[显存打满](../concept/kv-cache-full.md)。
`;

test('createKb：未 load 时 graph()/bundle()/page() 为 null，status 显示未加载', () => {
  const kb = createKb({ root: FIXTURE, search: null, now: () => new Date(NOW) });
  assert.equal(kb.graph(), null);
  assert.equal(kb.bundle(), null);
  assert.equal(kb.page('concept/kv-cache-full'), null);
  const status = kb.status();
  assert.equal(status.lastIndexedAt, null);
  assert.equal(status.counts, null);
  assert.deepEqual(status.scale, { pages: 0, limit: 500, warning: false });
  assert.equal(status.lastError, null);

  // 非法 logger 退回 no-op，不影响构造
  assert.doesNotThrow(() => createKb({ root: FIXTURE, search: null, logger: /** @type {any} */ ('nope') }));
  assert.doesNotThrow(() =>
    createKb({ root: FIXTURE, search: null, logger: { info() {}, warn() {}, error() {} } })
  );
});

test('load()：Graph 形状符合 §3.4，坐标/度数/信任字段齐全', async () => {
  const { dir, kb, search, graph } = await freshKb();

  assert.deepEqual(Object.keys(graph).sort(), [
    'edges',
    'generatedAt',
    'hubs',
    'kb',
    'layoutCohesion',
    'layoutVersion',
    'nodes',
    'stats',
    'title'
  ]);
  assert.equal(graph.layoutVersion, 2, 'graph.json 应带当前布局版本号');
  assert.equal(graph.layoutCohesion, 1.5, '默认类型吸附系数 1.5');
  assert.equal(graph.kb, 'kb-mini');
  assert.equal(graph.title, 'kb-mini 测试知识库');
  assert.match(graph.generatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
  assert.equal(graph.generatedAt, NOW);

  assert.deepEqual(Object.keys(graph.stats).sort(), [
    'byLamp',
    'conflicts',
    'edges',
    'hashMismatch',
    'pages',
    'scaleLimit',
    'scaleWarning',
    'sources',
    'stale'
  ]);
  assert.deepEqual(graph.stats, {
    pages: 9,
    edges: 13,
    sources: 2,
    byLamp: { green: 1, yellow: 6, red: 2 },
    conflicts: 1,
    stale: 1,
    hashMismatch: 1,
    scaleLimit: 500,
    scaleWarning: false
  });

  // 主题退役：graph 不再有 domains；hubs 改为「每种页面类型入度最高的页」
  assert.deepEqual(graph.hubs, {
    Source: 'source/batch-notes',
    Entity: 'entity/paged-kv',
    Concept: 'concept/kv-cache-full',
    Procedure: 'procedure/sop-backlog',
    Case: 'case/incident-2026-0101',
    Overview: 'overview/batch-start'
  });

  assert.equal(graph.nodes.length, 9);
  assert.deepEqual(graph.nodes.map((node) => node.id), [...graph.nodes.map((node) => node.id)].sort());
  for (const node of graph.nodes) {
    assert.deepEqual(Object.keys(node).sort(), NODE_KEYS.slice().sort());
    assert.ok(['green', 'yellow', 'red'].includes(node.lamp));
    assert.ok(['human-reviewed', 'machine-confirmed', 'unverified'].includes(node.tier));
    assert.equal(typeof node.label, 'string');
    assert.equal(typeof node.reason, 'string');
    assert.ok(Number.isInteger(node.inDegree) && node.inDegree >= 0);
    assert.ok(Number.isInteger(node.outDegree) && node.outDegree >= 0);
    for (const value of [node.x, node.y, node.z]) {
      assert.ok(Number.isFinite(value));
      assert.equal(value, Math.round(value * 1000) / 1000);
    }
    // 类型中心在半径 100 的球面上，页面在 ±35 以内
    assert.ok(Math.hypot(node.x, node.y, node.z) <= 135);
    assert.ok(PAGE_TYPES.includes(node.type), `${node.id} 的 type 应是页面类型`);
  }

  const lock = graph.nodes.find((node) => node.id === 'concept/kv-cache-full');
  assert.equal(lock.title, '显存打满');
  assert.equal(lock.type, 'Concept');
  assert.equal('domain' in lock, false, '节点不再有 domain');
  assert.equal(lock.lamp, 'yellow');
  assert.equal(lock.tier, 'machine-confirmed');
  assert.equal(lock.label, '机器复核');
  assert.equal(lock.inDegree, 2);
  assert.equal(lock.outDegree, 1);

  const conflict = graph.nodes.find((node) => node.id === 'procedure/sop-oom');
  assert.equal(conflict.lamp, 'red');
  assert.equal(conflict.label, '有矛盾');
  assert.equal(conflict.reason, '复位后是否需要重新自检');

  assert.equal(graph.edges.length, 13);
  assert.deepEqual(Object.keys(graph.edges[0]).sort(), ['backbone', 'kind', 'source', 'target', 'weight']);
  for (const edge of graph.edges) {
    assert.equal(typeof edge.weight, 'number', `${edge.source}→${edge.target} 的 weight 应为数字`);
    assert.ok(Number.isFinite(edge.weight), `${edge.source}→${edge.target} 的 weight 应为有限数`);
    assert.equal(typeof edge.backbone, 'boolean', `${edge.source}→${edge.target} 的 backbone 应为布尔`);
  }
  assert.ok(
    graph.edges.some((edge) => edge.backbone === true),
    '默认主干至少应保留一部分边',
  );
  assert.ok(
    graph.edges.some(
      (edge) => edge.source === 'case/incident-2026-0101' && edge.target === 'source/serving-notes' && edge.kind === 'source'
    )
  );

  // 检索索引也建好了
  assert.ok(search.count() > 0);
  assert.ok(search.query('显存打满').some((hit) => hit.pageId === 'concept/kv-cache-full'));

  // graphPath 是绝对路径
  assert.ok(path.isAbsolute(kb.graphPath()));
  assert.ok(kb.graphPath().endsWith(path.join('.wiki-brain', 'graph.json')));
  assert.ok(kb.graphPath().startsWith(dir));
});

test('load()：graph.json 已原子写入，内容就是 Graph；重复 load 幂等', async () => {
  const { dir, kb, graph } = await freshKb();
  const graphFile = path.join(dir, '.wiki-brain', 'graph.json');
  assert.ok(existsSync(graphFile));
  const onDisk = JSON.parse(await fs.readFile(graphFile, 'utf8'));
  assert.deepEqual(onDisk, graph);

  const again = await kb.load();
  assert.deepEqual(again, graph);
});

test('status()：字段与 bundle.stats 一致', async () => {
  const { dir, kb, graph } = await freshKb();
  const status = kb.status();
  assert.deepEqual(Object.keys(status).sort(), [
    'counts',
    'lastError',
    'lastIndexedAt',
    'name',
    'root',
    'scale',
    'title'
  ]);
  assert.equal(status.name, 'kb-mini');
  assert.equal(status.root, dir);
  assert.equal(status.title, 'kb-mini 测试知识库');
  assert.deepEqual(status.counts, kb.bundle().stats);
  assert.equal(status.counts.pages, 9);
  assert.deepEqual(status.scale, { pages: 9, limit: 500, warning: false });
  assert.equal(status.lastIndexedAt, NOW);
  assert.equal(status.lastError, null);
  assert.equal(kb.graph(), graph);
});

test('page() / bundle()：读内存快照，未知 ID 返回 null', async () => {
  const { kb } = await freshKb();
  const page = kb.page('concept/kv-cache-full');
  assert.ok(page);
  assert.equal(page.id, 'concept/kv-cache-full');
  assert.equal(page.title, '显存打满');
  assert.equal(page.trust.tier, 'machine-confirmed');
  assert.equal(kb.page('no/such-page'), null);
  assert.equal(kb.page(/** @type {any} */ (null)), null);

  const bundle = kb.bundle();
  assert.equal(bundle.pages.length, 9);
  assert.equal(bundle.byId.size, 9);
  assert.equal(bundle.root, kb.status().root);
});

test('writePage()：原子写入 + 同步内存快照，不重建索引', async () => {
  const { dir, kb } = await freshKb();
  const page = parsePage(NEW_PAGE_TEXT, { path: 'concept/new-written.md' });
  await kb.writePage(page);

  const abs = path.join(dir, 'concept', 'new-written.md');
  assert.ok(existsSync(abs));
  assert.equal(await fs.readFile(abs, 'utf8'), serializePage(page));
  assert.equal(kb.page('concept/new-written')?.title, '外部新增页');
  assert.equal(kb.bundle().pages.length, 10);
  assert.equal(kb.bundle().byId.size, 10);
  // 没有 rebuild：图谱快照仍是旧的
  assert.equal(kb.graph().nodes.length, 9);

  const graph = await kb.reindex();
  assert.equal(graph.nodes.length, 10);
  const node = graph.nodes.find((item) => item.id === 'concept/new-written');
  assert.equal(node.label, '未记录哈希');
  assert.equal(node.tier, 'unverified');
  assert.ok(graph.stats.edges > 13, '新页的链接应产生新边');

  // 同一 ID 再写一次：覆盖已有条目，不重复追加
  const existing = parsePage(await fs.readFile(path.join(dir, 'concept', 'kv-cache-full.md'), 'utf8'), {
    path: 'concept/kv-cache-full.md'
  });
  const updated = { ...existing, title: '显存打满（改）', frontmatter: { ...existing.frontmatter, title: '显存打满（改）' } };
  await kb.writePage(updated);
  assert.equal(kb.page('concept/kv-cache-full')?.title, '显存打满（改）');
  assert.equal(kb.bundle().pages.length, 10);
  assert.equal(kb.bundle().byId.size, 10);
});

test('旧库兼容：带主题词表的旧库正常加载，reindex 后 index.md 无 domains，正文哈希与复核状态不丢', async () => {
  const dir = await makeTmpDir('A2-kb-legacy-');
  await fs.cp(FIXTURE, dir, { recursive: true });

  // ① 旧格式 index.md：把主题词表塞回 frontmatter（放在 --- 之后）
  const indexFile = path.join(dir, 'index.md');
  const indexText = await fs.readFile(indexFile, 'utf8');
  const legacyIndex = indexText.replace(
    /^---\n/,
    '---\nx-wiki-brain-domains:\n  - { id: INFER, name: 推理, color: "#22D3EE" }\n  - { id: BATCH, name: 批处理, color: "#F87171" }\n'
  );
  await fs.writeFile(indexFile, legacyIndex, 'utf8');

  // ② 旧格式页面：把 x-wiki-brain-domain 塞回 frontmatter（正文与内容哈希保持原样）
  const legacyPage = async (rel, domain) => {
    const abs = path.join(dir, rel);
    const text = await fs.readFile(abs, 'utf8');
    await fs.writeFile(abs, text.replace(/^---\n/, `---\nx-wiki-brain-domain: ${domain}\n`), 'utf8');
  };
  await legacyPage('concept/kv-cache-full.md', 'INFER');
  await legacyPage('case/incident-2026-0101.md', 'BATCH');

  const lockBefore = parsePage(await fs.readFile(path.join(dir, 'concept/kv-cache-full.md'), 'utf8'), {
    path: 'concept/kv-cache-full.md'
  });
  assert.equal(lockBefore.hashMatches, true, '旧页正文哈希本来就匹配');
  const lockTrustBefore = computeTrust(lockBefore, { now: NOW });

  // ③ 正常加载：旧键静默忽略，不报错、不阻塞
  const kb = createKb({ name: 'legacy', root: dir, search: null, now: () => new Date(NOW) });
  const graph = await kb.load();
  assert.equal(graph.nodes.length, 9);
  const lock = kb.page('concept/kv-cache-full');
  assert.equal('domain' in lock, false, 'Page 不再有 domain 字段');
  assert.equal(lock.frontmatter['x-wiki-brain-domain'], 'INFER', '旧键仍在 frontmatter 里（未报错）');

  // ④ graph / status 不再有任何 domains / domain 字段
  assert.equal('domains' in graph, false);
  assert.equal('domains' in graph.stats, false);
  for (const node of graph.nodes) assert.equal('domain' in node, false, `${node.id} 不应带 domain`);
  assert.equal('domains' in kb.status().counts, false);

  // ⑤ 正文哈希与复核状态不丢
  assert.equal(lock.contentHash, lockBefore.contentHash);
  assert.equal(lock.hashMatches, true);
  assert.deepEqual(lock.trust, lockTrustBefore);

  // ⑥ reindex 后 index.md 不再有 domains
  const indexAfter = await fs.readFile(indexFile, 'utf8');
  assert.doesNotMatch(indexAfter, /x-wiki-brain-domain/);
  await kb.reindex();
  assert.doesNotMatch(await fs.readFile(indexFile, 'utf8'), /x-wiki-brain-domain/);
  const lockAgain = kb.page('concept/kv-cache-full');
  assert.equal(lockAgain.contentHash, lockBefore.contentHash, '正文哈希不变');
  assert.equal(lockAgain.hashMatches, true);
  assert.deepEqual(lockAgain.trust, lockTrustBefore);

  // ⑦ 重写该页（serializePage 路径）时旧键自然丢弃，正文哈希与复核状态仍不变
  await kb.writePage(lockAgain);
  const rewritten = await fs.readFile(path.join(dir, 'concept/kv-cache-full.md'), 'utf8');
  assert.doesNotMatch(rewritten, /x-wiki-brain-domain/);
  const lockRewritten = kb.page('concept/kv-cache-full');
  assert.equal(lockRewritten.contentHash, lockBefore.contentHash);
  assert.equal(lockRewritten.hashMatches, true);
  assert.deepEqual(lockRewritten.trust, lockTrustBefore);
});

test('reindex()：外部改页面后节点/边变化，index.md 被自愈重写', async () => {
  const { dir, kb, graph: before } = await freshKb();
  const indexFile = path.join(dir, 'index.md');
  const indexBefore = await fs.readFile(indexFile, 'utf8');

  // 外部新增一页（不经过 kb.writePage）
  await fs.writeFile(path.join(dir, 'concept', 'new-ext.md'), NEW_PAGE_TEXT, 'utf8');

  const graph = await kb.reindex();
  assert.equal(graph.stats.pages, 10);
  assert.equal(before.stats.pages, 9);
  assert.equal(graph.nodes.length, 10);
  assert.equal(graph.stats.edges, 14, '新页有一条出链 → 边 +1');
  assert.ok(graph.nodes.some((node) => node.id === 'concept/new-ext'));

  const indexAfter = await fs.readFile(indexFile, 'utf8');
  assert.notEqual(indexAfter, indexBefore);
  assert.ok(indexAfter.includes('外部新增页'));
  assert.ok(indexAfter.includes('concept/new-ext.md'));

  // index.md 被手改后，下一次 reindex 会重算回去
  await fs.writeFile(indexFile, `${indexAfter}\n\n手工加的一行\n`, 'utf8');
  await kb.reindex();
  assert.equal(await fs.readFile(indexFile, 'utf8'), indexAfter);

  // 索引同步到新页面
  assert.ok(kb.bundle().pages.length === 10);
  assert.equal(kb.status().counts.pages, 10);
});

test('reindex()：自愈重写 index.md 后，内存快照里不再带 index-drift', async () => {
  const { dir, kb } = await freshKb();
  const driftOf = (bundle) => (bundle.problems ?? []).filter((problem) => problem.code === 'index-drift');
  const assertDiskConsistent = async () => {
    const disk = await scanBundle(dir, { now: new Date(NOW) });
    assert.deepEqual(driftOf(disk), [], '磁盘上的 index.md 应与页面清单一致');
    assert.equal(await fs.readFile(path.join(dir, 'index.md'), 'utf8'), renderIndex(disk));
  };

  // ① 模拟 ingest 提交：先原子写新页（writePage 不重建 index），再 reindex 自愈
  const page = parsePage(NEW_PAGE_TEXT, { path: 'concept/new-ext.md' });
  await kb.writePage({ ...page, path: 'concept/new-ext.md' });
  assert.deepEqual(driftOf(await scanBundle(dir, { now: new Date(NOW) })).length, 1, '写页后扫描应带 index-drift');
  await kb.reindex();
  assert.equal(kb.graph().stats.pages, 10);
  assert.deepEqual(driftOf(kb.bundle()), [], 'kb.bundle() 不应再带 index-drift');
  await assertDiskConsistent();

  // ② 外部新增一页（index.md 与页面清单不一致）后 reindex，同样清掉
  await fs.writeFile(path.join(dir, 'concept', 'new-ext2.md'), NEW_PAGE_TEXT.replace('外部新增页', '外部新增页 2'), 'utf8');
  await kb.reindex();
  assert.deepEqual(driftOf(kb.bundle()), []);
  await assertDiskConsistent();
});

test('reindex()：incremental 钉住旧坐标，layout:full 全量重排', async () => {
  const { dir, kb, graph: first } = await freshKb();
  const oldPositions = new Map(first.nodes.map((node) => [node.id, [node.x, node.y, node.z]]));

  // 加一页（带链接）后增量重建：旧节点坐标必须一模一样
  await fs.writeFile(path.join(dir, 'concept', 'new-ext.md'), NEW_PAGE_TEXT, 'utf8');
  const incremental = await kb.reindex();
  for (const node of incremental.nodes) {
    if (!oldPositions.has(node.id)) continue;
    assert.deepEqual([node.x, node.y, node.z], oldPositions.get(node.id), `${node.id} 的坐标应被钉住`);
  }
  assert.ok(incremental.nodes.some((node) => node.id === 'concept/new-ext'));

  // full：忽略 previous，全部重排，至少有一个旧节点动了
  const full = await kb.reindex({ layout: 'full' });
  const moved = full.nodes.filter((node) => {
    const previous = oldPositions.get(node.id);
    if (!previous) return false;
    return node.x !== previous[0] || node.y !== previous[1] || node.z !== previous[2];
  });
  assert.ok(moved.length > 0, 'full 模式应重新排列旧节点');
  assert.notDeepEqual(
    full.nodes.map((node) => [node.x, node.y, node.z]),
    incremental.nodes.map((node) => [node.x, node.y, node.z])
  );

  // full 之后 graph.json 记的是全量坐标
  const onDisk = JSON.parse(await fs.readFile(path.join(dir, '.wiki-brain', 'graph.json'), 'utf8'));
  assert.deepEqual(onDisk, full);
});

// ───────────────────────── 类型吸附系数（cohesion） ─────────────────────────

test('cohesion：默认 1.5；构造时传入的值生效并写进 graph.layoutCohesion，非法值按默认处理', async () => {
  const { dir, kb, graph } = await freshKb();
  assert.equal(kb.cohesion(), 1.5);
  assert.equal(graph.layoutCohesion, 1.5);

  const zero = createKb({ name: 'kb-mini', root: dir, now: () => new Date(NOW), cohesion: 0 });
  const zeroGraph = await zero.load();
  assert.equal(zero.cohesion(), 0);
  assert.equal(zeroGraph.layoutCohesion, 0);

  const text = createKb({ name: 'kb-mini', root: dir, now: () => new Date(NOW), cohesion: '2.5' });
  assert.equal(text.cohesion(), 2.5);

  // 非法入参：退回默认 1.5（只记一条 warn，不抛）
  for (const bad of ['abc', null, NaN]) {
    const kbBad = createKb({ name: 'kb-mini', root: dir, now: () => new Date(NOW), cohesion: bad });
    assert.equal(kbBad.cohesion(), 1.5, `非法值 ${String(bad)} 应按默认 1.5`);
  }
});

test('setCohesion()：夹到 0–4；非法值忽略并保持原值', () => {
  const kb = createKb({ root: FIXTURE, now: () => new Date(NOW) });
  assert.equal(kb.cohesion(), 1.5);
  assert.equal(kb.setCohesion(3), 3);
  assert.equal(kb.cohesion(), 3);
  assert.equal(kb.setCohesion(9), 4, '超过上限夹到 4');
  assert.equal(kb.setCohesion(-2), 0, '低于下限夹到 0');
  assert.equal(kb.setCohesion('2.5'), 2.5, '数字字符串也认');
  for (const bad of ['abc', null, undefined, NaN, Infinity]) {
    const before = kb.cohesion();
    assert.equal(kb.setCohesion(bad), before, `非法值 ${String(bad)} 不应改变系数`);
  }
});

test('reindex()：换系数后 full 重排会用新系数（坐标变化 + graph.json 记录），增量只记录不挪老页', async () => {
  const { dir, kb, graph: first } = await freshKb();
  assert.equal(first.layoutCohesion, 1.5);
  const coords = (graph) => new Map(graph.nodes.map((node) => [node.id, [node.x, node.y, node.z]]));
  const movedFrom = (before, after) =>
    after.nodes.filter((node) => {
      const previous = before.get(node.id);
      return previous && (node.x !== previous[0] || node.y !== previous[1] || node.z !== previous[2]);
    }).length;
  const firstCoords = coords(first);

  // 1.5 → 4：同类型强抱团，全量重排
  kb.setCohesion(4);
  const strong = await kb.reindex({ layout: 'full' });
  assert.equal(strong.layoutCohesion, 4);
  assert.ok(movedFrom(firstCoords, strong) > 0, '换系数后全量重排应改变至少一个节点坐标');
  const strongCoords = coords(strong);
  const onDisk = JSON.parse(await fs.readFile(path.join(dir, '.wiki-brain', 'graph.json'), 'utf8'));
  assert.equal(onDisk.layoutCohesion, 4, 'graph.json 应记录本次布局用的系数');
  assert.equal(onDisk.layoutVersion, 2);

  // 4 → 0：完全按链接，坐标再次变化
  kb.setCohesion(0);
  const loose = await kb.reindex({ layout: 'full' });
  assert.equal(loose.layoutCohesion, 0);
  assert.ok(movedFrom(strongCoords, loose) > 0, '系数 4 → 0 后坐标应再次变化');

  // 增量模式也带当前系数，但老页被钉住（系数只影响交换代价，不挪已有坐标）
  const looseCoords = coords(loose);
  kb.setCohesion(2);
  const incremental = await kb.reindex();
  assert.equal(incremental.layoutCohesion, 2);
  for (const node of incremental.nodes) {
    const previous = looseCoords.get(node.id);
    if (!previous) continue;
    assert.deepEqual([node.x, node.y, node.z], previous, `${node.id} 的坐标在增量重排里应被钉住`);
  }
});

test('reindex()：旧版 graph.json（无 layoutVersion）自动全量重排，不沿用旧坐标', async () => {  const { dir, kb } = await freshKb();
  const graphFile = path.join(dir, '.wiki-brain', 'graph.json');
  const legacy = JSON.parse(await fs.readFile(graphFile, 'utf8'));
  delete legacy.layoutVersion; // 模拟布局改版前写下的 graph.json
  for (const node of legacy.nodes) {
    node.x += 5;
    node.y -= 5;
    node.z += 5;
  }
  const legacyPositions = new Map(legacy.nodes.map((node) => [node.id, [node.x, node.y, node.z]]));
  await fs.writeFile(graphFile, `${JSON.stringify(legacy, null, 2)}\n`, 'utf8');

  const again = await kb.reindex();
  assert.equal(again.layoutVersion, 2, '重新生成的 graph.json 应带当前布局版本');
  const pinned = again.nodes.filter((node) => {
    const old = legacyPositions.get(node.id);
    return old && node.x === old[0] && node.y === old[1] && node.z === old[2];
  });
  assert.equal(pinned.length, 0, '旧版本坐标不应被沿用（应全量重排）');
  const onDisk = JSON.parse(await fs.readFile(graphFile, 'utf8'));
  assert.equal(onDisk.layoutVersion, 2);
});

test('createKb：0 页知识库不报错，返回空图', async () => {
  const dir = await makeTmpDir('A2-kb-empty-');
  const search = createSearch();
  const kb = createKb({ name: 'empty', root: dir, search, now: () => new Date(NOW) });
  const graph = await kb.load();
  assert.deepEqual(graph.nodes, []);
  assert.deepEqual(graph.edges, []);
  assert.deepEqual(graph.hubs, {});
  assert.equal('domains' in graph, false);
  assert.equal(graph.stats.pages, 0);
  assert.equal(graph.stats.edges, 0);
  assert.equal(graph.stats.scaleWarning, false);
  assert.equal(kb.status().counts.pages, 0);
  assert.equal(kb.page('concept/anything'), null);
  // 自愈会补一个最小的 index.md
  assert.ok(existsSync(path.join(dir, 'index.md')));
  // 再 load 一次仍然稳定
  const again = await kb.load();
  assert.deepEqual(again.nodes, []);
  assert.equal(search.count(), 0);
  search.close();
});

test('createKb：根目录不存在 → load 抛 KB_NOT_FOUND 并记录 lastError', async () => {
  const dir = await makeTmpDir('A2-kb-missing-');
  const kb = createKb({ name: 'gone', root: path.join(dir, 'does-not-exist'), search: null });
  await assert.rejects(
    () => kb.load(),
    (err) => {
      assert.equal(err.code, 'KB_NOT_FOUND');
      assert.match(err.message, /知识库不存在/);
      return true;
    }
  );
  assert.equal(kb.graph(), null);
  assert.ok(kb.status().lastError);
  assert.equal(kb.status().lastIndexedAt, null);

  await assert.rejects(() => kb.reindex({ layout: 'full' }), (err) => err.code === 'KB_NOT_FOUND');
});

test('createKb：根路径为空 → CONFIG_INVALID', () => {
  assert.throws(
    () => createKb({ root: '' }),
    (err) => err.code === 'CONFIG_INVALID'
  );
});

test('reindex()：graph.json 损坏时按全量布局继续，不抛错', async () => {
  const { dir, kb } = await freshKb();
  const graphFile = path.join(dir, '.wiki-brain', 'graph.json');
  await fs.writeFile(graphFile, '{ 这不是 JSON', 'utf8');
  const graph = await kb.reindex();
  assert.equal(graph.nodes.length, 9);
  assert.deepEqual(JSON.parse(await fs.readFile(graphFile, 'utf8')), graph);

  // JSON 合法但坐标不可用 → 同样退回全量布局
  await fs.writeFile(graphFile, JSON.stringify({ nodes: [{ id: 'concept/kv-cache-full', x: 'x', y: 1 }] }), 'utf8');
  const again = await kb.reindex();
  assert.equal(again.nodes.length, 9);
  for (const node of again.nodes) {
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y) && Number.isFinite(node.z));
  }
});

test('reindex：记录扫描、布局、graph 写盘与检索索引重建耗时', async () => {
  const dir = await makeTmpDir('A2-kb-reindex-metrics-');
  await fs.cp(FIXTURE, dir, { recursive: true });
  const events = [];
  const logger = { info(event) { events.push(event); }, warn() {}, error() {} };
  const search = createSearch();
  const kb = createKb({ name: 'kb-mini', root: dir, search, logger, now: () => new Date(NOW) });

  await kb.load();

  const event = events.find((item) => item?.event === 'kb.reindex.performance');
  assert.ok(event, 'reindex 应输出性能摘要');
  assert.equal(event.layout, 'incremental');
  assert.equal(event.pages, 9);
  assert.equal(event.edges, 13);
  assert.ok(event.timingsMs.total >= event.timingsMs.layout);
  for (const key of ['scan', 'indexHeal', 'previousRead', 'layout', 'graphBuild', 'graphWrite', 'searchRebuild', 'total']) {
    assert.ok(Number.isFinite(event.timingsMs[key]) && event.timingsMs[key] >= 0, `${key} 耗时应为非负有限值`);
  }
  search.close();
});

test('reindex 失败日志保留失败阶段的耗时', async () => {
  const dir = await makeTmpDir('A2-kb-reindex-failed-metrics-');
  await fs.cp(FIXTURE, dir, { recursive: true });
  const errors = [];
  const logger = { info() {}, warn() {}, error(...args) { errors.push(args); } };
  const search = {
    rebuild() {
      const startedAt = performance.now();
      while (performance.now() - startedAt < 10) { /* 留出可观测的失败耗时 */ }
      throw new Error('search rebuild failed');
    },
  };
  const kb = createKb({ name: 'kb-mini', root: dir, search, logger, now: () => new Date(NOW) });

  await assert.rejects(kb.load(), /search rebuild failed/);

  const event = errors.map((args) => args[1]).find((item) => item?.event === 'kb.reindex.failed');
  assert.ok(event, '失败时应输出结构化重建事件');
  assert.ok(event.timingsMs.searchRebuild >= 5, '失败阶段的运行时间应包含到失败日志');
  assert.ok(event.timingsMs.total >= event.timingsMs.searchRebuild);
});

test('writePage()：缺 path 抛 WIKI_BAD_PATH；未 load 时只写盘不更新快照', async () => {
  const { dir, kb } = await freshKb();
  await assert.rejects(
    () => kb.writePage(/** @type {any} */ ({ id: 'concept/x' })),
    (err) => err.code === 'WIKI_BAD_PATH'
  );
  await assert.rejects(
    () => kb.writePage(/** @type {any} */ ({ id: 'concept/x', path: '../escape.md' })),
    (err) => err.code === 'WIKI_BAD_PATH'
  );

  const freshDir = await makeTmpDir('A2-kb-noload-');
  await fs.cp(FIXTURE, freshDir, { recursive: true });
  const kb2 = createKb({ name: 'kb-mini', root: freshDir, search: null, now: () => new Date(NOW) });
  const page = parsePage(NEW_PAGE_TEXT, { path: 'concept/blind.md' });
  await kb2.writePage(page);
  assert.ok(existsSync(path.join(freshDir, 'concept', 'blind.md')));
  assert.equal(kb2.page('concept/blind'), null, '未 load 时没有内存快照');
  // 随后 load 会扫到它
  const graph = await kb2.load();
  assert.equal(graph.nodes.length, 10);
});
