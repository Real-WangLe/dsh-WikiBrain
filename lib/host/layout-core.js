// 布局核心算法（纯函数、无 Node 内置依赖）：服务端 `layout.js` 与浏览器 `web/src/demo-data.js` 共用。
//
// 设计（task-9，用户拍板）：不再按页面类型分球冠 —— 球面用均匀黄金螺旋点阵铺满（不留窟窿），
// 页面按「链接连通性」分配位置：相连的页挨得近，颜色（页面类型）自然打散。
//
// 算法：
//   1. 单位球面生成 N 个黄金螺旋点（均匀、无窟窿、不重复）。
//   2. BFS（从度数最大的页出发）给出「先放有已放邻居的页」的顺序；
//      不连通的分量依次处理（每次取未访问里度数最大的页）。
//   3. 按顺序给每页挑「离已放邻居质心方向最近」的空闲点阵点；
//      没有已放邻居就取序号最小的空闲点（保持点阵均匀扫过）。
//   4. 3 轮固定 seed 的局部交换：随机互换两页的点阵位置，全图边长之和变小才保留。
//   5. 点阵 × R，R = 15·cbrt(N)；坐标保留 3 位小数（graph.json 的既有契约）。
//
// 增量模式（传了 previous）：已有页的坐标**一字不动**（沿用上次的 x/y/z），
// 只把它们的「最近点阵点」占住，新页再挑空闲点填空位；随后 1 轮局部交换
// **只动新页**（新页之间互换 / 新页挪到空位），老页不会被移动。

/** 布局算法版本：算法/参数一改就 +1；旧 graph.json 没有这个标记或版本不符时自动全量重排。 */
export const LAYOUT_VERSION = 2;

/** 球半径系数：R = 15·cbrt(N)。 */
export const RADIUS_FACTOR = 15;
/** 默认 seed（布局契约里的固定值）。 */
export const DEFAULT_SEED = 20261209;
/** 全量重排的交换轮数 / 每轮尝试次数。 */
const SWAP_ROUNDS = 3;
const SWAP_TRIES = 4000;
/** 增量模式：1 轮交换（只动新页）。 */
const SWAP_ROUNDS_INCREMENTAL = 1;
/** 挑空闲点时最多比较的候选数（其余按步长抽样）。 */
const CANDIDATE_SAMPLES = 600;
/** 边长比较的浮点余量：只有严格变小才接受互换。 */
const EPSILON = 1e-12;
/** 黄金角。 */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * 类型吸附系数（0 = 纯按连通性；值越大，同类型页面越容易挨在一起）。
 * 实现方式是在局部交换的代价里加一项：`alpha × (1 - cos(页面方向, 该类型质心方向))`，
 * 质心每轮重算 —— 相当于给「同类型」加一点很弱的引力，连线的权重仍然占主导。
 */
export const TYPE_COHESION = 1.5;

/** 坐标保留 3 位小数，并消掉 -0。 @param {number} value */
export function round3(value) {
  const rounded = Math.round(value * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

/**
 * 固定 seed 的线性同余 PRNG（只用于局部交换，保证同一输入结果逐位一致）。
 * @param {number} seed
 * @returns {() => number}
 */
export function createRandom(seed) {
  let state = (Number(seed) >>> 0) || 1;
  return function random() {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

/**
 * 单位球面上的 N 个黄金螺旋点（近似均匀分布、互不重复）。
 * @param {number} count
 * @returns {[number,number,number][]}
 */
export function buildLattice(count) {
  /** @type {[number,number,number][]} */
  const points = [];
  for (let i = 0; i < count; i += 1) {
    // 取带偏移的纬度，避免正好落在两极；count=1 时落在赤道上。
    const y = count === 1 ? 0 : 1 - (2 * (i + 0.5)) / count;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = GOLDEN_ANGLE * i;
    points.push([Math.cos(theta) * ring, y, Math.sin(theta) * ring]);
  }
  return points;
}

/** @param {unknown} value */
function nodeId(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && typeof (/** @type {any} */ (value).id) === 'string') {
    return /** @type {any} */ (value).id;
  }
  return '';
}

/**
 * 无向邻接表（按邻居集合去重：`a→b` 与 `b→a` 是两条边，但只产生一个邻居）。
 * 指向不存在页面的边、自环、重复边都忽略。
 * @param {string[]} ids
 * @param {{source:unknown, target:unknown}[]} edges
 * @returns {number[][]}
 */
export function buildAdjacency(ids, edges) {
  const total = ids.length;
  const index = new Map(ids.map((id, i) => [id, i]));
  const sets = Array.from({ length: total }, () => new Set());
  for (const edge of Array.isArray(edges) ? edges : []) {
    if (!edge || typeof edge !== 'object') continue;
    const a = index.get(nodeId(/** @type {any} */ (edge).source));
    const b = index.get(nodeId(/** @type {any} */ (edge).target));
    if (a === undefined || b === undefined || a === b) continue;
    sets[a].add(b);
    sets[b].add(a);
  }
  return sets.map((neighbors) => [...neighbors]);
}

/**
 * BFS 放置顺序：从度数最大的页出发（并列取 id 字典序最小），邻居按度数降序、id 升序入队；
 * 不连通的分量后续依次处理（每次取未访问里度数最大的页）。
 * @param {string[]} ids
 * @param {number[][]} adjacency
 * @returns {Int32Array}
 */
export function orderByConnectivity(ids, adjacency) {
  const total = ids.length;
  const degree = adjacency.map((neighbors) => neighbors.length);
  const seen = new Uint8Array(total);
  const order = new Int32Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  let written = 0;

  /** 度数降序、id 升序（越小越靠前）。 */
  const compare = (a, b) => degree[b] - degree[a] || (ids[a] < ids[b] ? -1 : ids[a] > ids[b] ? 1 : 0);

  while (written < total) {
    if (head >= tail) {
      // 新的连通分量：未访问里度数最大（并列 id 最小）的页。
      let start = -1;
      for (let i = 0; i < total; i += 1) {
        if (seen[i]) continue;
        if (start < 0 || compare(i, start) < 0) start = i;
      }
      if (start < 0) break;
      seen[start] = 1;
      queue[tail] = start;
      tail += 1;
    }
    const current = queue[head];
    head += 1;
    order[written] = current;
    written += 1;
    const next = adjacency[current].filter((neighbor) => !seen[neighbor]);
    next.sort(compare);
    for (const neighbor of next) {
      seen[neighbor] = 1;
      queue[tail] = neighbor;
      tail += 1;
    }
  }
  return order;
}

/**
 * 在 `free` 里按步长抽样、取 score 最大的点（完全平手时保留先遇到的，即序号更小的）。
 * @param {[number,number,number][]} points
 * @param {number[]} free 升序的空闲点序号
 * @param {(point:[number,number,number]) => number} scoreOf
 * @returns {number}
 */
function bestFreePoint(points, free, scoreOf) {
  const step = Math.max(1, Math.floor(free.length / CANDIDATE_SAMPLES));
  let best = free[0];
  let bestScore = -Infinity;
  for (let i = 0; i < free.length; i += step) {
    const pointIndex = free[i];
    const score = scoreOf(points[pointIndex]);
    if (score > bestScore) {
      bestScore = score;
      best = pointIndex;
    }
  }
  return best;
}

/** 在全部点阵点里取与单位方向 dir 最近（dot 最大）的点。 */
function nearestPoint(points, dir) {
  const all = [];
  for (let i = 0; i < points.length; i += 1) all.push(i);
  return bestFreePoint(points, all, (point) => point[0] * dir[0] + point[1] * dir[1] + point[2] * dir[2]);
}

/** 单位化；零向量返回 null。 */
function unitVector(vector) {
  const [x, y, z] = vector;
  const length = Math.hypot(x, y, z);
  if (!(length > 1e-9)) return null;
  return [x / length, y / length, z / length];
}

/**
 * 一个点（或一个已放邻居）的「方向」：点阵点直接用，老页坐标先归一化。
 * @param {[number,number,number][]} points
 * @param {number} pointIndex
 * @param {Map<number,[number,number,number]>} anchors
 * @param {number} node
 */
function neighborDirection(node, pointOf, points, anchors) {
  if (anchors && anchors.has(node)) return unitVector(anchors.get(node));
  const pointIndex = pointOf[node];
  if (pointIndex < 0) return null;
  return points[pointIndex];
}

/**
 * 分配一个节点：有已放邻居 → 邻居质心方向最近的空闲点；否则 → 序号最小的空闲点。
 * @param {number} node
 * @param {Int32Array} pointOf
 * @param {number[][]} adjacency
 * @param {[number,number,number][]} points
 * @param {number[]} free
 * @param {Map<number,[number,number,number]>|null} anchors
 * @returns {number}
 */
function pickFreePoint(node, pointOf, adjacency, points, free, anchors) {
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let count = 0;
  for (const neighbor of adjacency[node]) {
    const dir = neighborDirection(neighbor, pointOf, points, anchors);
    if (!dir) continue;
    cx += dir[0];
    cy += dir[1];
    cz += dir[2];
    count += 1;
  }
  if (count === 0) return free[0]; // 没有已放邻居：按点阵序号均匀扫过
  const centroid = unitVector([cx, cy, cz]);
  if (!centroid) return free[0];
  const [dx, dy, dz] = centroid;
  return bestFreePoint(points, free, (point) => point[0] * dx + point[1] * dy + point[2] * dz);
}

/**
 * 全量分配：按 BFS 顺序逐页挑点。
 * @param {Int32Array} order
 * @param {number[][]} adjacency
 * @param {[number,number,number][]} points
 * @returns {Int32Array}
 */
export function assignPoints(order, adjacency, points) {
  const total = order.length;
  const pointOf = new Int32Array(total).fill(-1);
  const free = [];
  for (let i = 0; i < total; i += 1) free.push(i);

  for (let k = 0; k < total; k += 1) {
    const node = order[k];
    const chosen = pickFreePoint(node, pointOf, adjacency, points, free, null);
    free.splice(free.indexOf(chosen), 1);
    pointOf[node] = chosen;
  }
  return pointOf;
}

/**
 * 增量分配：老页沿用上次坐标（不落点阵），只占住「离它最近的点阵点」防重叠；
 * 新页按连通性填空位。
 * @param {Int32Array} order
 * @param {number[][]} adjacency
 * @param {[number,number,number][]} points
 * @param {Map<number,[number,number,number]>} anchors 老页序号 → 上次坐标
 * @returns {{ pointOf: Int32Array, movable: Uint8Array, freePoints: number[] }}
 */
export function assignAnchored(order, adjacency, points, anchors) {
  const total = order.length;
  const pointOf = new Int32Array(total).fill(-1);
  const movable = new Uint8Array(total);
  const taken = new Uint8Array(points.length);

  // 1) 老页：坐标不动，只把它「最近的点阵点」标成占用（新页别叠上去）。
  for (const [node, coord] of anchors) {
    const dir = unitVector(coord);
    const pointIndex = dir ? nearestPoint(points, dir) : 0;
    taken[pointIndex] = 1;
  }
  const free = [];
  for (let i = 0; i < points.length; i += 1) if (!taken[i]) free.push(i);

  // 2) 新页：按 BFS 顺序挑离「已放邻居质心」最近的空闲点（老页邻居贡献归一化方向）。
  for (let k = 0; k < total; k += 1) {
    const node = order[k];
    if (anchors.has(node)) continue;
    movable[node] = 1;
    const chosen = pickFreePoint(node, pointOf, adjacency, points, free, anchors);
    free.splice(free.indexOf(chosen), 1);
    pointOf[node] = chosen;
  }
  return { pointOf, movable, freePoints: free };
}

/**
 * 一对节点（a、b）相关的边长度之和：只算一次「a-b」这条边。
 * @param {number} a
 * @param {number} b
 * @param {Int32Array} pointOf
 * @param {number[][]} adjacency
 * @param {[number,number,number][]} points
 * @returns {number}
 */
function incidentLength(a, b, pointOf, adjacency, points, anchorPoints) {
  let sum = 0;
  const pointOfNode = (node) => neighborDirection(node, pointOf, points, anchorPoints);
  const pointA = pointOfNode(a);
  const pointB = pointOfNode(b);
  for (const neighbor of adjacency[a]) {
    const q = pointOfNode(neighbor);
    if (!pointA || !q) continue;
    sum += Math.hypot(pointA[0] - q[0], pointA[1] - q[1], pointA[2] - q[2]);
  }
  for (const neighbor of adjacency[b]) {
    if (neighbor === a) continue; // a-b 已在上面算过
    const q = pointOfNode(neighbor);
    if (!pointB || !q) continue;
    sum += Math.hypot(pointB[0] - q[0], pointB[1] - q[1], pointB[2] - q[2]);
  }
  return sum;
}

/**
 * 单个节点在某个点上的「相邻边长度之和」（镜像到该点，不真的改 pointOf）。
 * @param {number} node
 * @param {number} pointIndex
 * @param {Int32Array} pointOf
 * @param {number[][]} adjacency
 * @param {[number,number,number][]} points
 * @param {Map<number,[number,number,number]>|null} anchorPoints
 */
function nodeLengthAt(node, pointIndex, pointOf, adjacency, points, anchorPoints) {
  const p = points[pointIndex];
  let sum = 0;
  for (const neighbor of adjacency[node]) {
    const q = neighborDirection(neighbor, pointOf, points, anchorPoints);
    if (!q) continue;
    sum += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  }
  return sum;
}

/**
 * 局部交换优化：随机选两页互换点阵位置，相关边总长严格变小才保留。
 *
 * - 全量模式（movable = null）：任意两页都可以互换。
 * - 增量模式（给了 movable / freePoints）：**只动新页** —— 新页之间互换，或把新页挪到空位；
 *   老页的坐标完全不参与、不会被移动。
 *
 * @param {{ pointOf:Int32Array, points:[number,number,number][], adjacency:number[][], rounds:number, tries:number, random:()=>number, movable?:Uint8Array|null, freePoints?:number[]|null }} input
 * @returns {number} 实际接受的互换/搬移次数
 */
export function refineSwaps({ pointOf, points, adjacency, rounds, tries, random, movable = null, freePoints = null, cohesion = null, anchorPoints = null }) {
  const total = pointOf.length;
  if (total < 2) return 0;
  const free = Array.isArray(freePoints) ? [...freePoints] : null;
  let accepted = 0;

  // ── 类型吸附（可选）：每轮重算各类型质心，代价里加「离自己类型质心有多远」 ──
  const typeOf = cohesion && cohesion.typeOf ? cohesion.typeOf : null;
  const alpha = cohesion && Number.isFinite(Number(cohesion.alpha)) ? Number(cohesion.alpha) : 0;
  /** @type {Map<number, number[]>} 类型 → 成员节点下标 */
  const members = new Map();
  if (typeOf && alpha > 0) {
    for (let i = 0; i < total; i += 1) {
      const type = typeOf[i];
      if (type < 0) continue;
      if (!members.has(type)) members.set(type, []);
      members.get(type).push(i);
    }
  }
  /** @type {Map<number, [number,number,number]>} */
  const centroids = new Map();
  const refreshCentroids = () => {
    centroids.clear();
    for (const [type, list] of members) {
      let x = 0, y = 0, z = 0;
      for (const node of list) {
        // 增量模式下老页不在点阵上（pointOf = -1），用它们钉住的真实坐标（归一化成方向）。
        const anchored = anchorPoints && anchorPoints.get(node);
        let point;
        if (anchored) {
          const length = Math.hypot(anchored[0], anchored[1], anchored[2]) || 1;
          point = [anchored[0] / length, anchored[1] / length, anchored[2] / length];
        } else {
          point = points[pointOf[node]];
        }
        if (!point) continue;
        x += point[0]; y += point[1]; z += point[2];
      }
      const length = Math.hypot(x, y, z);
      if (length > 1e-9) centroids.set(type, [x / length, y / length, z / length]);
    }
  };
  /** 单个节点放在某个点阵点上的「类型偏离代价」（无类型/无质心 → 0）。 */
  const typeTerm = (node, pointIndex) => {
    if (!typeOf || alpha <= 0) return 0;
    const centroid = centroids.get(typeOf[node]);
    if (!centroid) return 0;
    const point = points[pointIndex];
    return 1 - (point[0] * centroid[0] + point[1] * centroid[1] + point[2] * centroid[2]);
  };
  /** 两页互换的总代价：相关边长 + alpha × 类型偏离。 */
  const pairCost = (a, b) =>
    incidentLength(a, b, pointOf, adjacency, points, anchorPoints) + alpha * (typeTerm(a, pointOf[a]) + typeTerm(b, pointOf[b]));
  if (typeOf && alpha > 0) refreshCentroids();

  for (let round = 0; round < rounds; round += 1) {
    if (typeOf && alpha > 0 && round > 0) refreshCentroids();
    for (let attempt = 0; attempt < tries; attempt += 1) {
      if (!movable) {
        // 全量模式：随机两页互换。
        const a = Math.floor(random() * total);
        const b = Math.floor(random() * total);
        if (a === b) continue;
        const before = pairCost(a, b);
        if (before === 0) continue;
        const pointA = pointOf[a];
        const pointB = pointOf[b];
        pointOf[a] = pointB;
        pointOf[b] = pointA;
        if (pairCost(a, b) < before - EPSILON) {
          accepted += 1;
        } else {
          pointOf[a] = pointA;
          pointOf[b] = pointB;
        }
        continue;
      }

      // 增量模式：只挑新页。
      const a = Math.floor(random() * total);
      if (!movable[a]) continue;
      const relocate = random() < 0.5 || !free || free.length === 0;
      if (relocate) {
        // 新页挪到空位（空位不占用老页的坐标）。
        let slot = -1;
        if (free && free.length > 0) {
          slot = free[Math.floor(random() * free.length)];
        }
        if (slot >= 0) {
          const before = nodeLengthAt(a, pointOf[a], pointOf, adjacency, points, anchorPoints) + alpha * typeTerm(a, pointOf[a]);
          if (nodeLengthAt(a, slot, pointOf, adjacency, points, anchorPoints) + alpha * typeTerm(a, slot) < before - EPSILON) {
            const previous = pointOf[a];
            pointOf[a] = slot;
            free.splice(free.indexOf(slot), 1);
            free.push(previous);
            accepted += 1;
          }
          continue;
        }
      }
      // 新页与新页互换。
      const b = Math.floor(random() * total);
      if (b === a || !movable[b]) continue;
      const before = pairCost(a, b);
      if (before === 0) continue;
      const pointA = pointOf[a];
      const pointB = pointOf[b];
      pointOf[a] = pointB;
      pointOf[b] = pointA;
      if (pairCost(a, b) < before - EPSILON) {
        accepted += 1;
      } else {
        pointOf[a] = pointA;
        pointOf[b] = pointB;
      }
    }
  }
  return accepted;
}

/**
 * 计算球面坐标（纯函数，服务端与浏览器共用）。
 *
 * @param {Object} [options]
 * @param {{id:string}[]} [options.nodes]
 * @param {{source:unknown, target:unknown}[]} [options.edges]
 * @param {Record<string,[number,number,number]>|null} [options.previous] 上次坐标（增量模式沿用旧页坐标）
 * @param {'incremental'|'full'} [options.mode]
 * @param {number} [options.seed]
 * @param {number} [options.cohesion] 类型吸附系数（0 = 纯连通性；默认 TYPE_COHESION）
 * @returns {{ positions: Record<string,[number,number,number]>, radius: number }}
 */
export function layoutPositions({ nodes = [], edges = [], previous = null, mode = 'incremental', seed = DEFAULT_SEED, cohesion = TYPE_COHESION } = {}) {
  /** @type {string[]} */
  const ids = [];
  /** @type {(string|null)[]} */
  const rawTypes = [];
  for (const raw of Array.isArray(nodes) ? nodes : []) {
    if (!raw || typeof raw !== 'object') continue;
    const id = nodeId(/** @type {any} */ (raw).id);
    if (id === '' || ids.includes(id)) continue;
    ids.push(id);
    const type = /** @type {any} */ (raw).type;
    rawTypes.push(typeof type === 'string' && type !== '' ? type : null);
  }
  const total = ids.length;
  if (total === 0) return { positions: {}, radius: 0 };

  // 类型下标表（-1 = 未知类型，不参与吸附）。
  const typeIndex = new Map();
  const typeOf = new Int32Array(total);
  for (let i = 0; i < total; i += 1) {
    const raw = rawTypes[i];
    if (!raw) { typeOf[i] = -1; continue; }
    if (!typeIndex.has(raw)) typeIndex.set(raw, typeIndex.size);
    typeOf[i] = typeIndex.get(raw);
  }
  const alpha = Number.isFinite(Number(cohesion)) && Number(cohesion) > 0 ? Number(cohesion) : 0;

  const adjacency = buildAdjacency(ids, edges);
  const order = orderByConnectivity(ids, adjacency);
  const points = buildLattice(total);
  const radius = RADIUS_FACTOR * Math.cbrt(total);

  // 增量：只认「previous 里有合法坐标」的老页（非法条目按新页处理）。
  let anchors = null;
  if (mode !== 'full' && previous && typeof previous === 'object') {
    /** @type {Map<number,[number,number,number]>} */
    const collected = new Map();
    for (let i = 0; i < total; i += 1) {
      const value = /** @type {any} */ (previous)[ids[i]];
      if (!Array.isArray(value) || value.length < 3) continue;
      const coord = [Number(value[0]), Number(value[1]), Number(value[2])];
      if (!coord.every((item) => Number.isFinite(item))) continue;
      collected.set(i, /** @type {[number,number,number]} */ (coord));
    }
    if (collected.size > 0) anchors = collected;
  }

  const random = createRandom(Number.isFinite(Number(seed)) ? Number(seed) : DEFAULT_SEED);
  /** @type {Int32Array} */
  let pointOf;
  let movable = null;
  let freePoints = null;
  if (anchors) {
    const assigned = assignAnchored(order, adjacency, points, anchors);
    pointOf = assigned.pointOf;
    movable = assigned.movable;
    freePoints = assigned.freePoints;
  } else {
    pointOf = assignPoints(order, adjacency, points);
  }

  refineSwaps({
    pointOf,
    points,
    adjacency,
    rounds: anchors ? SWAP_ROUNDS_INCREMENTAL : SWAP_ROUNDS,
    tries: SWAP_TRIES,
    random,
    movable,
    freePoints,
    cohesion: alpha > 0 ? { typeOf, alpha } : null,
    anchorPoints: anchors,
  });

  /** @type {Record<string,[number,number,number]>} */
  const positions = {};
  for (let i = 0; i < total; i += 1) {
    if (anchors && anchors.has(i)) {
      // 老页坐标一字不动（use previous as-is）。
      const [x, y, z] = anchors.get(i);
      positions[ids[i]] = [x, y, z];
      continue;
    }
    const point = points[pointOf[i]];
    positions[ids[i]] = [round3(point[0] * radius), round3(point[1] * radius), round3(point[2] * radius)];
  }
  return { positions, radius };
}
