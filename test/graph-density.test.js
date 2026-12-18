// graph-density 单元测试：权重公式、互链保留、2 跳骨架、最少可见边、确定性、分组与兜底。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DENSITY_MIN_VISIBLE_DEGREE,
  analyzeGraphDensity,
  ensureGraphDensity,
  groupGraphEdges,
} from '../lib/host/graph-density.js';

const approx = (actual, expected, label = '') => {
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    `${label}：期望 ${expected}，实际 ${actual}`,
  );
};

/** 把 backbone 图转成邻接表，判断原图每条边的两端在 backbone 里是否 ≤2 跳可达。 */
function assertWithinTwoHops(pairs, backbonePairs, label = '') {
  const kept = new Map();
  for (const pair of backbonePairs) {
    if (!kept.has(pair.source)) kept.set(pair.source, new Set());
    if (!kept.has(pair.target)) kept.set(pair.target, new Set());
    kept.get(pair.source).add(pair.target);
    kept.get(pair.target).add(pair.source);
  }
  const within = (u, v) => {
    const a = kept.get(u);
    const b = kept.get(v);
    if (!a || !b) return false;
    if (a.has(v)) return true;
    for (const w of a) if (b.has(w)) return true;
    return false;
  };
  for (const pair of pairs) {
    assert.ok(within(pair.source, pair.target), `${label} ${pair.source} ↔ ${pair.target} 在主干里超过 2 跳`);
  }
}

// ── 权重公式 ──────────────────────────────────────────────────────────

test('analyzeGraphDensity：W = 10·互链 + 2·共享来源 + 0.5·互提次数 + Adamic-Adar', () => {
  const edges = [
    { source: 'a', target: 'b', kind: 'link' },
    { source: 'b', target: 'a', kind: 'link' },
    { source: 'a', target: 'c', kind: 'link' },
    { source: 'c', target: 'b', kind: 'link' },
  ];
  const sourcesById = new Map([
    ['a', ['s1', 's2']],
    ['b', ['s2', 's3']],
    ['c', ['s1']],
  ]);
  const mentionsById = new Map([
    ['a', new Map([['b', 2], ['c', 1]])],
    ['b', new Map([['a', 1]])],
    ['c', new Map([['b', 1]])],
  ]);
  const { pairs, stats } = analyzeGraphDensity(edges, { sourcesById, mentionsById });
  const byKey = new Map(pairs.map((pair) => [`${pair.source}|${pair.target}`, pair]));
  // 三个节点度都是 2：AA = 1/ln(2+2) = 1/ln4
  const AA = 1 / Math.log(4);
  const ab = byKey.get('a|b');
  assert.equal(ab.mutual, true);
  assert.equal(ab.shared, 1);
  assert.equal(ab.mentions, 3);
  approx(ab.weight, 10 + 2 + 0.5 * 3 + AA, '互链边');
  const ac = byKey.get('a|c');
  assert.equal(ac.mutual, false);
  assert.equal(ac.shared, 1);
  assert.equal(ac.mentions, 1);
  approx(ac.weight, 2 + 0.5 + AA, 'a→c');
  const cb = byKey.get('b|c');
  assert.equal(cb.mutual, false);
  assert.equal(cb.shared, 0);
  assert.equal(cb.mentions, 1);
  approx(cb.weight, 0.5 + AA, 'c→b');
  assert.deepEqual(stats, {
    directedEdges: 4,
    pairs: 3,
    mutualPairs: 1,
    backbonePairs: 3,
    hiddenPairs: 0,
  });
});

test('analyzeGraphDensity：缺 sources/mentions 时退化为互链 + Adamic-Adar（旧库兜底也不崩）', () => {
  const edges = [
    { source: 'a', target: 'b' },
    { source: 'b', target: 'a' },
    { source: 'a', target: 'c' },
    { source: 'c', target: 'b' },
  ];
  const { pairs } = analyzeGraphDensity(edges);
  const ab = pairs.find((pair) => pair.source === 'a' && pair.target === 'b');
  assert.equal(ab.shared, 0);
  assert.equal(ab.mentions, 0);
  approx(ab.weight, 10 + 1 / Math.log(4));
  assert.ok(pairs.every((pair) => typeof pair.weight === 'number' && pair.weight > 0));
});

// ── 2 跳骨架 + 最少可见边 ─────────────────────────────────────────────

test('主干：互链必留、单向冗余边隐藏、全部原直接邻居 ≤2 跳可达、每页至少 2 条可见边', () => {
  // 结构：h 与 l1/l2/l3 互链；叶子之间有三条单向边（都可经 h 两跳到达）；叶子各连 x（x 只靠这三条边接入）。
  const edges = [
    { source: 'h', target: 'l1' },
    { source: 'l1', target: 'h' },
    { source: 'h', target: 'l2' },
    { source: 'l2', target: 'h' },
    { source: 'h', target: 'l3' },
    { source: 'l3', target: 'h' },
    { source: 'l1', target: 'l2' },
    { source: 'l2', target: 'l3' },
    { source: 'l1', target: 'l3' },
    { source: 'l1', target: 'x' },
    { source: 'l2', target: 'x' },
    { source: 'l3', target: 'x' },
  ];
  const { pairs, edges: annotated, stats } = analyzeGraphDensity(edges);
  const backbone = pairs.filter((pair) => pair.backbone);
  const hidden = pairs.filter((pair) => !pair.backbone);

  // 互链全保留；被隐藏的正好是三条叶子间单向边（各有 l1-h-l2 这类 2 跳路径）。
  for (const pair of pairs) {
    if (pair.mutual) assert.equal(pair.backbone, true, `互链 ${pair.source}↔${pair.target} 不应被隐藏`);
  }
  assert.deepEqual(
    hidden.map((pair) => pair.key.replace('\u0000', '|')).sort(),
    ['l1|l2', 'l1|l3', 'l2|l3'],
  );
  assert.equal(stats.mutualPairs, 3);
  assert.equal(stats.backbonePairs, 6);
  assert.equal(stats.hiddenPairs, 3);
  assert.equal(stats.directedEdges, 12);
  assertWithinTwoHops(pairs, backbone);

  // 每页的可见度：h=3，l1/l2/l3=2，x=3 —— 都 ≥ DENSITY_MIN_VISIBLE_DEGREE。
  for (const id of ['h', 'l1', 'l2', 'l3', 'x']) {
    const kept = backbone.filter((pair) => pair.source === id || pair.target === id).length;
    assert.ok(kept >= DENSITY_MIN_VISIBLE_DEGREE, `${id} 的可见边只有 ${kept} 条`);
  }
  assert.equal(DENSITY_MIN_VISIBLE_DEGREE, 2);

  // 有向边全部保留（数据层不删）：互链两条都带 weight / backbone，隐藏边标 false。
  assert.equal(annotated.length, edges.length);
  for (const edge of annotated) {
    assert.equal(typeof edge.weight, 'number');
    assert.equal(typeof edge.backbone, 'boolean');
  }
  const hiddenEdge = annotated.find((edge) => edge.source === 'l1' && edge.target === 'l2');
  assert.equal(hiddenEdge.backbone, false);
  const mutualEdge = annotated.find((edge) => edge.source === 'h' && edge.target === 'l1');
  assert.equal(mutualEdge.backbone, true);
});

test('主干：保底可见度可通过 minVisibleDegree 调高；隐藏边仍 ≤2 跳可达', () => {
  // 上面那张图：l1/l2/l3 的原度为 4（h、两个叶子、x），默认只留 2 条；要求 3 条时补回。
  const edges = [
    { source: 'h', target: 'l1' }, { source: 'l1', target: 'h' },
    { source: 'h', target: 'l2' }, { source: 'l2', target: 'h' },
    { source: 'h', target: 'l3' }, { source: 'l3', target: 'h' },
    { source: 'l1', target: 'l2' }, { source: 'l2', target: 'l3' }, { source: 'l1', target: 'l3' },
    { source: 'l1', target: 'x' }, { source: 'l2', target: 'x' }, { source: 'l3', target: 'x' },
  ];
  const { pairs, stats } = analyzeGraphDensity(edges, { minVisibleDegree: 3 });
  const backbone = pairs.filter((pair) => pair.backbone);
  assert.ok(stats.backbonePairs > 6, '调高保底后应补回更多可见边');
  for (const id of ['h', 'l1', 'l2', 'l3', 'x']) {
    const kept = backbone.filter((pair) => pair.source === id || pair.target === id).length;
    assert.ok(kept >= 3, `${id} 的可见边只有 ${kept} 条`);
  }
  assertWithinTwoHops(pairs, backbone);
});

test('主干：确定性（同输入两次结果逐字节一致）', () => {
  const edges = [
    { source: 'a', target: 'b' }, { source: 'b', target: 'a' },
    { source: 'a', target: 'c' }, { source: 'c', target: 'a' },
    { source: 'b', target: 'c' }, { source: 'c', target: 'b' },
    { source: 'a', target: 'd' }, { source: 'b', target: 'd' }, { source: 'c', target: 'd' },
    { source: 'd', target: 'e' }, { source: 'e', target: 'd' },
    { source: 'd', target: 'f' }, { source: 'e', target: 'f' }, { source: 'f', target: 'd' },
  ];
  const first = analyzeGraphDensity(edges);
  const second = analyzeGraphDensity(edges);
  assert.deepEqual(first, second);
  assertWithinTwoHops(first.pairs, first.pairs.filter((pair) => pair.backbone));
});

// ── 分组与兜底 ────────────────────────────────────────────────────────

test('groupGraphEdges：双向互链合并为一对（edgeCount=2 / mutual=true），不同 kind 不重复成线', () => {
  const edges = [
    { source: 'b', target: 'a', kind: 'link', weight: 12, backbone: true },
    { source: 'a', target: 'b', kind: 'link', weight: 12, backbone: true },
    { source: 'a', target: 'c', kind: 'source', weight: 4, backbone: false },
  ];
  const pairs = groupGraphEdges(edges);
  assert.equal(pairs.length, 2);
  const ab = pairs.find((pair) => pair.source === 'a' && pair.target === 'b');
  assert.equal(ab.mutual, true);
  assert.equal(ab.edgeCount, 2);
  assert.equal(ab.weight, 12);
  assert.equal(ab.backbone, true);
  const ac = pairs.find((pair) => pair.source === 'a' && pair.target === 'c');
  assert.equal(ac.mutual, false);
  assert.equal(ac.backbone, false);
  assert.deepEqual(ac.kinds, ['source']);
  assert.ok(pairs.every((pair) => pair.source < pair.target), 'source/target 应规范为字典序');
});

test('ensureGraphDensity：带齐 weight/backbone 的图原样返回；缺失时补算（互链 + AA）', () => {
  const annotated = [
    { source: 'a', target: 'b', kind: 'link', weight: 11, backbone: true },
    { source: 'b', target: 'a', kind: 'link', weight: 11, backbone: true },
  ];
  assert.equal(ensureGraphDensity(annotated), annotated, '已标注的边不应被重算');

  const raw = [
    { source: 'a', target: 'b', kind: 'link' },
    { source: 'b', target: 'a', kind: 'link' },
    { source: 'a', target: 'c', kind: 'link' },
    { source: 'c', target: 'b', kind: 'link' },
  ];
  const filled = ensureGraphDensity(raw);
  assert.equal(filled.length, raw.length);
  for (const edge of filled) {
    assert.equal(typeof edge.weight, 'number');
    assert.equal(typeof edge.backbone, 'boolean');
  }
  const ab = filled.filter(
    (edge) => (edge.source === 'a' && edge.target === 'b') || (edge.source === 'b' && edge.target === 'a'),
  );
  assert.ok(ab.every((edge) => edge.backbone === true), '旧图兜底也应保留互链');
  assert.equal(ensureGraphDensity([]).length, 0);
});
