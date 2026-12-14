// layout.js 单元测试：确定性、球面均匀点阵、连通性质量、增量稳定、hubs、边界输入、性能。
//
// 布局契约（task-9）：不再按页面类型分球冠，球面用均匀黄金螺旋点阵铺满，
// 页面按「链接连通性」分配位置——相连的页挨得近，颜色（类型）自然打散。
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeLayout } from '../lib/host/layout.js';
import { PAGE_TYPES } from '../lib/host/wiki.js';

const RADIUS_FACTOR = 15;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const chord = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const radiusOf = (position) => Math.hypot(position[0], position[1], position[2]);

/**
 * 合成图：`count` 页，两条确定性边链（i→i+1、i→i+3），用来测性能与点阵均匀性。
 * @param {number} count
 */
function syntheticGraph(count) {
  const nodes = Array.from({ length: count }, (_, i) => ({
    id: 'p' + String(i).padStart(4, '0'),
    type: i % 3 ? 'Concept' : 'Case',
  }));
  /** @type {{source:string,target:string}[]} */
  const edges = [];
  for (let i = 0; i + 1 < count; i += 1) edges.push({ source: nodes[i].id, target: nodes[i + 1].id });
  for (let i = 0; i + 3 < count; i += 3) edges.push({ source: nodes[i].id, target: nodes[i + 3].id });
  return { nodes, edges };
}

/**
 * 结构化小图：两条链 + 一条跨链边（`half` 页每条链，总 2·half 页）。
 * @param {number} half
 */
function chainGraph(half) {
  /** @type {{id:string,type:string}[]} */
  const nodes = [];
  for (let i = 0; i < half; i += 1) nodes.push({ id: 'a' + i, type: 'Case' });
  for (let i = 0; i < half; i += 1) nodes.push({ id: 'b' + i, type: 'Concept' });
  /** @type {{source:string,target:string}[]} */
  const edges = [];
  for (let i = 0; i + 1 < half; i += 1) edges.push({ source: 'a' + i, target: 'a' + (i + 1) });
  for (let i = 0; i + 1 < half; i += 1) edges.push({ source: 'b' + i, target: 'b' + (i + 1) });
  edges.push({ source: 'a' + (half - 1), target: 'b0' });
  return { nodes, edges };
}

/** 所有坐标都落在半径 R 的球面上（输出保留 3 位小数，所以容差按舍入误差给 1e-3）。 */
function assertOnSphere(positions, ids, radius) {
  for (const id of ids) {
    const position = positions[id];
    assert.ok(Array.isArray(position), `${id} 没有坐标`);
    assert.equal(position.length, 3);
    for (const value of position) {
      assert.equal(typeof value, 'number');
      assert.ok(Number.isFinite(value), `${id} 的坐标不是有限数`);
      assert.equal(value, Math.round(value * 1000) / 1000, `${id} 的坐标没有保留 3 位小数`);
      assert.ok(!Object.is(value, -0), `${id} 的坐标出现了 -0`);
    }
    const r = radiusOf(position);
    assert.ok(Math.abs(r - radius) <= 1e-3, `${id} 不在半径 ${radius.toFixed(3)} 的球面上：|p|=${r.toFixed(6)}`);
  }
}

test('computeLayout：输出形状与球面约束（全部 |p|≈R、无重复点、3 位小数）', () => {
  const { nodes, edges } = chainGraph(10);
  const ids = nodes.map((node) => node.id);
  const layout = computeLayout({ nodes, edges, mode: 'full' });
  const radius = RADIUS_FACTOR * Math.cbrt(nodes.length);

  assert.equal(typeof layout.durationMs, 'number');
  assert.ok(Number.isFinite(layout.durationMs) && layout.durationMs >= 0);
  assert.deepEqual(Object.keys(layout.positions).sort(), ids.slice().sort());
  assertOnSphere(layout.positions, ids, radius);

  // 点阵点互不重复：球面被铺满、没有两个页叠在一起。
  const unique = new Set(ids.map((id) => layout.positions[id].join(',')));
  assert.equal(unique.size, ids.length, '出现了重复坐标');

  // 任意两页之间都有距离（最近波长 > 0），也旁证「无窟窿」的点阵不被压扁。
  let minChord = Infinity;
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      minChord = Math.min(minChord, chord(layout.positions[ids[i]], layout.positions[ids[j]]));
    }
  }
  assert.ok(minChord > 0, '存在坐标完全相同的两页');
});

test('computeLayout：同一输入两次逐位一致（固定 seed，结果确定）', () => {
  const { nodes, edges } = chainGraph(10);
  const first = computeLayout({ nodes, edges, mode: 'full' });
  const second = computeLayout({ nodes, edges, mode: 'full' });
  assert.deepEqual(second.positions, first.positions);
  assert.deepEqual(second.hubs, first.hubs);

  // 显式 seed 同样确定；换 seed 仍是合法球面布局。
  const seeded = computeLayout({ nodes, edges, mode: 'full', seed: 42 });
  const seededAgain = computeLayout({ nodes, edges, mode: 'full', seed: 42 });
  assert.deepEqual(seededAgain.positions, seeded.positions);
  assertOnSphere(seeded.positions, nodes.map((node) => node.id), RADIUS_FACTOR * Math.cbrt(nodes.length));
});

test('computeLayout：点阵均匀铺满球面（没有窟窿）', () => {
  const count = 200;
  const { nodes, edges } = syntheticGraph(count);
  const layout = computeLayout({ nodes, edges, mode: 'full' });
  const radius = RADIUS_FACTOR * Math.cbrt(count);
  const unit = nodes.map((node) => {
    const position = layout.positions[node.id];
    return [position[0] / radius, position[1] / radius, position[2] / radius];
  });

  // 在球面均匀撒 3000 个方向，量「离最近点阵点的角距」：最大值小 → 没有大窟窿。
  const samples = 3000;
  const gaps = [];
  for (let i = 0; i < samples; i += 1) {
    const y = 1 - (2 * (i + 0.5)) / samples;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = GOLDEN_ANGLE * i;
    const direction = [Math.cos(theta) * ring, y, Math.sin(theta) * ring];
    let best = -1;
    for (const point of unit) {
      const dot = point[0] * direction[0] + point[1] * direction[1] + point[2] * direction[2];
      if (dot > best) best = dot;
    }
    gaps.push(Math.acos(Math.max(-1, Math.min(1, best))));
  }
  gaps.sort((a, b) => a - b);
  const mean = gaps.reduce((sum, value) => sum + value, 0) / gaps.length;

  assert.ok(gaps[gaps.length - 1] < 0.3, `最坏角距 ${gaps[gaps.length - 1].toFixed(3)} rad 偏大（有窟窿）`);
  assert.ok(mean < 0.2, `平均角距 ${mean.toFixed(3)} rad 偏大（点阵不均）`);

  // 200 个点：最近邻弦长不应接近 0（说明点阵没有被挤成一团）。
  let minChord = Infinity;
  for (let i = 0; i < unit.length; i += 1) {
    for (let j = i + 1; j < unit.length; j += 1) {
      minChord = Math.min(minChord, chord(unit[i], unit[j]));
    }
  }
  assert.ok(minChord > 0.05, `最近两点弦长 ${minChord.toFixed(3)} 太小`);
});

test('computeLayout：相连页挨得近（两条链 + 跨链边，每条边弦长 < 1.0R）', () => {
  const { nodes, edges } = chainGraph(10);
  const layout = computeLayout({ nodes, edges, mode: 'full' });
  const radius = RADIUS_FACTOR * Math.cbrt(nodes.length);
  const lengths = edges.map((edge) => chord(layout.positions[edge.source], layout.positions[edge.target]) / radius);

  for (let i = 0; i < edges.length; i += 1) {
    assert.ok(
      lengths[i] < 1.0,
      `相连页 ${edges[i].source}→${edges[i].target} 弦长 ${lengths[i].toFixed(3)}R 太远（应 < 1.0R）`,
    );
  }
  const mean = lengths.reduce((sum, value) => sum + value, 0) / lengths.length;
  assert.ok(mean < 0.85, `相连页平均弦长 ${mean.toFixed(3)}R 偏大`);
});

test('computeLayout：hubs 取每种类型入度最高页，并列取字典序最小，未知类型不进 hubs', () => {
  const nodes = [
    { id: 'c1', type: 'Concept' },
    { id: 'c2', type: 'Concept' },
    { id: 'c3', type: 'Concept' },
    { id: 'p1', type: 'Procedure' },
    { id: 'p2', type: 'Procedure' },
    { id: 'p3', type: 'Procedure' },
    { id: 'o1', type: null },
    { id: 'o2', type: null },
  ];
  const edges = [
    { source: 'c1', target: 'c2', kind: 'link' },
    { source: 'c3', target: 'c2', kind: 'link' },
    { source: 'c2', target: 'c1', kind: 'link' },
    { source: 'p1', target: 'p2', kind: 'link' },
    { source: 'p3', target: 'p2', kind: 'link' },
    { source: 'p1', target: 'o1', kind: 'link' },
    { source: 'o1', target: 'o2', kind: 'link' },
  ];
  const { hubs } = computeLayout({ nodes, edges });
  assert.deepEqual(hubs, { Concept: 'c2', Procedure: 'p2' });
  assert.equal('Source' in hubs, false, '没有页面的类型不出现在 hubs 里');

  const tie = computeLayout({
    nodes: [
      { id: 'src', type: 'Source' },
      { id: 'zz', type: 'Source' },
      { id: 'aa', type: 'Source' },
    ],
    edges: [
      { source: 'src', target: 'zz' },
      { source: 'src', target: 'aa' },
    ],
  });
  assert.equal(tie.hubs.Source, 'aa', '入度并列时应取 id 字典序最小的');

  // 无类型页的入度再高也不进 hubs（类型不在 PAGE_TYPES 里）。
  const orphanHeavy = computeLayout({
    nodes: [
      { id: 'p1', type: 'Procedure' },
      { id: 'n1', type: null },
      { id: 'n2', type: null },
    ],
    edges: [
      { source: 'n1', target: 'n2' },
      { source: 'p1', target: 'n2' },
    ],
  });
  assert.deepEqual(orphanHeavy.hubs, { Procedure: 'p1' });

  // 6 种类型的 hub 只取决于入度，与页面数无关。
  const everyType = computeLayout({
    nodes: PAGE_TYPES.map((type, index) => ({ id: `t${index}`, type })),
    edges: [],
  });
  assert.equal(Object.keys(everyType.hubs).length, PAGE_TYPES.length);
});

test('computeLayout：增量模式钉住老页坐标（零位移，只动新页）', () => {
  const base = syntheticGraph(120);
  const first = computeLayout({ ...base, mode: 'full' });
  const added = [
    { id: 'new-a', type: 'Case' },
    { id: 'new-b', type: 'Concept' },
  ];
  const nextNodes = base.nodes.concat(added);
  const nextEdges = base.edges.concat([
    { source: base.nodes[0].id, target: 'new-a' },
    { source: base.nodes[1].id, target: 'new-b' },
    { source: 'new-a', target: 'new-b' },
  ]);
  const incremental = computeLayout({ nodes: nextNodes, edges: nextEdges, previous: first.positions, mode: 'incremental' });
  const radius = RADIUS_FACTOR * Math.cbrt(nextNodes.length);

  // 老页坐标一字不动（严格 0 位移）。
  for (const node of base.nodes) {
    assert.deepEqual(
      incremental.positions[node.id],
      first.positions[node.id],
      `${node.id} 的增量坐标应与上次完全相同`,
    );
  }

  // 新页有合法球面坐标，且不与老页叠在一起。
  const newIds = added.map((node) => node.id);
  assertOnSphere(incremental.positions, newIds, radius);
  const occupied = new Set(base.nodes.map((node) => incremental.positions[node.id].join(',')));
  for (const id of newIds) {
    assert.equal(occupied.has(incremental.positions[id].join(',')), false, `${id} 与老页坐标重复`);
  }

  // 没有任何新页时（纯刷新）：坐标逐位不变。
  const refresh = computeLayout({ nodes: base.nodes, edges: base.edges, previous: first.positions, mode: 'incremental' });
  assert.deepEqual(refresh.positions, first.positions, '纯刷新不该移动任何页面');

  // previous 里已不存在的节点被忽略。
  const ghost = { ...first.positions, ghost: [11, 12, 13] };
  const withGhost = computeLayout({ nodes: base.nodes, edges: base.edges, previous: ghost, mode: 'incremental' });
  assert.equal('ghost' in withGhost.positions, false, 'previous 里已删除的页不应回到输出里');

  // full 模式忽略 previous，整图重排（老页会动）。
  const fullAgain = computeLayout({ nodes: nextNodes, edges: nextEdges, previous: first.positions, mode: 'full' });
  assert.notDeepEqual(fullAgain.positions, incremental.positions, 'full 模式应重新排列旧页');
});

test('computeLayout：增量局部交换计算新旧页连线时使用锚定页坐标', () => {
  const layout = computeLayout({
    nodes: [
      { id: 'new-a', type: 'Concept' },
      { id: 'new-b', type: 'Concept' },
      { id: 'old', type: 'Case' },
    ],
    edges: [
      { source: 'new-a', target: 'new-b' },
      { source: 'new-b', target: 'old' },
    ],
    previous: { old: [10, 0, 0] },
    mode: 'incremental',
    seed: 1,
  });

  assert.deepEqual(layout.positions.old, [10, 0, 0], '锚定页坐标必须保持不变');
  for (const id of ['new-a', 'new-b']) {
    assert.ok(layout.positions[id].every(Number.isFinite), `${id} 坐标必须是有限数`);
  }
});

test('computeLayout：previous 无有效坐标时等同全量重排；full 模式忽略 previous', () => {
  const { nodes, edges } = chainGraph(10);
  const full = computeLayout({ nodes, edges, mode: 'full' });
  const noPrevious = computeLayout({ nodes, edges, previous: null });
  assert.deepEqual(noPrevious.positions, full.positions);

  // 全部条目都非法：按新页处理，结果与不传 previous 一致。
  const broken = computeLayout({
    nodes,
    edges,
    previous: { a0: [1, 2], a1: 'nope', a2: ['x', 1, 2], ghost: [1, 2, 3] },
  });
  assert.deepEqual(broken.positions, full.positions);
  assert.deepEqual(broken.hubs, full.hubs);

  // full 模式即使给了 previous 也整图重排（结果与不给 previous 的 full 相同）。
  const fullWithPrevious = computeLayout({ nodes, edges, previous: full.positions, mode: 'full' });
  assert.deepEqual(fullWithPrevious.positions, full.positions);
});

test('computeLayout：边界输入（空、单页、无边、脏边、未知类型、不改写输入）', () => {
  assert.deepEqual(computeLayout().positions, {});
  assert.deepEqual(computeLayout().hubs, {});
  assert.deepEqual(computeLayout({ nodes: [], edges: [] }).positions, {});

  // 单个页面：落在球面上（R = 15·cbrt(1) = 15）。
  const single = computeLayout({ nodes: [{ id: 'only', type: 'Case' }], edges: [] });
  assert.deepEqual(Object.keys(single.positions), ['only']);
  assert.ok(Math.abs(radiusOf(single.positions.only) - RADIUS_FACTOR) <= 1e-3);
  assert.deepEqual(single.hubs, { Case: 'only' });

  // 没有任何边的页：照样分到点阵位置，不会漏掉、不会 NaN。
  const isolated = computeLayout({
    nodes: [
      { id: 'x', type: 'Entity' },
      { id: 'y', type: 'Entity' },
      { id: 'z', type: 'Entity' },
    ],
    edges: [],
  });
  assert.equal(Object.keys(isolated.positions).length, 3);
  assertOnSphere(isolated.positions, ['x', 'y', 'z'], RADIUS_FACTOR * Math.cbrt(3));
  assert.equal(isolated.hubs.Entity, 'x'); // 入度都是 0 → 字典序最小

  // 指向不存在节点的边 / 自环 / 重复边：忽略，不抛错。
  const { nodes, edges } = chainGraph(4);
  const dirty = computeLayout({
    nodes,
    edges: edges.concat([
      { source: 'a0', target: 'ghost/page' },
      { source: 'ghost/page', target: 'a0' },
      { source: 'a0', target: 'a0' },
      { source: 'a0', target: 'a1' },
    ]),
  });
  assert.equal(Object.keys(dirty.positions).length, nodes.length);
  // 每条链的入度都集中在中间页：入度并列时取 id 字典序最小（a1 / b0）。
  assert.deepEqual(dirty.hubs, { Case: 'a1', Concept: 'b0' });

  // 未知 / 空 type：仍然落位、不进 hubs。
  const unknownType = computeLayout({
    nodes: [
      { id: 'u1', type: 'Note' },
      { id: 'u2', type: '' },
      { id: 'u3' },
    ],
    edges: [{ source: 'u1', target: 'u2' }],
  });
  assert.equal(Object.keys(unknownType.positions).length, 3);
  assert.deepEqual(unknownType.hubs, {});
  assertOnSphere(unknownType.positions, ['u1', 'u2', 'u3'], RADIUS_FACTOR * Math.cbrt(3));

  // 边端点接受 `{ id }` 对象形式（容错）。
  const objectEdges = computeLayout({
    nodes: [
      { id: 'e1', type: 'Overview' },
      { id: 'e2', type: 'Overview' },
    ],
    edges: [{ source: { id: 'e1' }, target: { id: 'e2' } }],
  });
  assert.deepEqual(objectEdges.hubs, { Overview: 'e2' });

  // 输入不被就地改写（算法只读输入，输出是新对象）。
  const inputEdges = [{ source: 'a0', target: 'a1' }];
  const inputNodes = [
    { id: 'a0', type: 'Case' },
    { id: 'a1', type: 'Case' },
  ];
  computeLayout({ nodes: inputNodes, edges: inputEdges });
  assert.deepEqual(inputEdges, [{ source: 'a0', target: 'a1' }]);
  assert.deepEqual(inputNodes, [
    { id: 'a0', type: 'Case' },
    { id: 'a1', type: 'Case' },
  ]);
});

test('computeLayout：结果带 layoutVersion（旧 graph.json 据此触发全量重排）', () => {
  const layout = computeLayout({
    nodes: [
      { id: 'a', type: 'Case' },
      { id: 'b', type: 'Concept' },
    ],
    edges: [{ source: 'a', target: 'b' }],
  });
  assert.equal(typeof layout.layoutVersion, 'number');
  assert.ok(layout.layoutVersion >= 2, '布局版本号应 >= 2（类型球冠那种老布局是 1）');
});

test('computeLayout：示例库规模（498 页 / 1154 边）性能 < 150ms', () => {
  const { nodes, edges } = syntheticGraph(498);
  const layout = computeLayout({ nodes, edges, mode: 'full' });
  assert.equal(Object.keys(layout.positions).length, 498);
  assert.ok(layout.durationMs < 150, `498 页布局耗时 ${layout.durationMs}ms，超过 150ms 预算`);
});

test('类型吸附系数：0 = 纯连通性；默认值让同类更容易挨在一起，且仍保持球面与确定性', () => {
  // 200 页环形邻接图（每页连 i+1/i+2/i+3），类型交替 —— 连通性本身不区分类型，
  // 类型吸附系数应该明显提高「最近邻里同类占比」，同时不破坏球面与确定性。
  const nodes = Array.from({ length: 200 }, (_, i) => ({ id: `n${i}`, type: i % 2 ? 'Case' : 'Concept' }));
  /** @type {{source:string,target:string}[]} */
  const edges = [];
  for (let i = 0; i < 200; i += 1) {
    for (let d = 1; d <= 3; d += 1) edges.push({ source: `n${i}`, target: `n${(i + d) % 200}` });
  }

  const purityOf = (positions) => {
    const dirs = nodes.map((node) => {
      const p = positions[node.id];
      const length = Math.hypot(p[0], p[1], p[2]);
      return [p[0] / length, p[1] / length, p[2] / length];
    });
    let sum = 0;
    for (let i = 0; i < nodes.length; i += 1) {
      /** @type {[number,number][]} */
      const scored = [];
      for (let j = 0; j < nodes.length; j += 1) {
        if (i === j) continue;
        scored.push([dirs[i][0] * dirs[j][0] + dirs[i][1] * dirs[j][1] + dirs[i][2] * dirs[j][2], j]);
      }
      scored.sort((a, b) => b[0] - a[0]);
      const same = scored.slice(0, 6).filter(([, j]) => nodes[j].type === nodes[i].type).length;
      sum += same / 6;
    }
    return sum / nodes.length;
  };

  const loose = computeLayout({ nodes, edges, mode: 'full', cohesion: 0 });
  const defaulted = computeLayout({ nodes, edges, mode: 'full' });
  const tuned = computeLayout({ nodes, edges, mode: 'full', cohesion: 2.5 });
  const loosePurity = purityOf(loose.positions);
  const defaultPurity = purityOf(defaulted.positions);
  const tunedPurity = purityOf(tuned.positions);
  assert.ok(
    defaultPurity > loosePurity + 0.02,
    `默认吸附系数应让同类更靠近：${(defaultPurity * 100).toFixed(1)}% vs ${(loosePurity * 100).toFixed(1)}%`
  );
  assert.ok(tunedPurity >= defaultPurity, '系数加大，同类占比应不降');

  // 仍都在球面上，且确定性不变
  const radius = 15 * Math.cbrt(nodes.length);
  for (const node of nodes) {
    // 坐标保留 3 位小数，落到球面的误差最多 ~0.002·√3·R ≈ 0.16，取 0.2 的容差。
    assert.ok(Math.abs(radiusOf(defaulted.positions[node.id]) - radius) < 0.2);
  }
  const again = computeLayout({ nodes, edges, mode: 'full' });
  assert.deepEqual(again.positions, defaulted.positions, '带吸附系数也要确定性');
});
