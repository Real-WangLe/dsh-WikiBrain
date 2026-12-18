/**
 * 星图连线降密：纯函数（服务端 buildGraph、演示库 demoGraph、浏览器渲染共用）。
 *
 * 方案（2026-12-18，推荐档）：
 *   1. 双向互链 A↔B 合并为一条「无向可视线」；数据层的两条有向边原样保留。
 *   2. 边权 W = 10·互链 + 2·min(共享来源数, 3) + 0.5·min(正文互提次数, 3) + Adamic-Adar。
 *   3. 按 W 降序贪心构造「2 跳骨架」：互链必留；其余边若两端已在已保留图里 ≤2 跳可达就隐藏，
 *      否则保留。这样每条被隐藏的边都有一条 ≤2 跳的可见路径。
 *   4. 保底：原始度 ≥ minVisibleDegree 的页面至少保留 minVisibleDegree 条可见边。
 *
 * 输出边字段：`weight`（数值）与 `backbone`（布尔，是否属于默认主干）。
 * 该模块不依赖 DOM / Node API，可被 esbuild 打进浏览器包。
 */

export const DENSITY_MIN_VISIBLE_DEGREE = 2;

/** @typedef {{ source: string, target: string, kind?: string, weight?: number, backbone?: boolean }} GraphEdge */
/** @typedef {{ key: string, source: string, target: string, mutual: boolean, weight: number|null, backbone: boolean|null, kinds: string[], edgeCount: number, shared?: number, mentions?: number, commonNeighbors?: number, aa?: number }} LinkPair */

const SEP = '\u0000';

/** @param {string} a @param {string} b */
function pairKey(a, b) {
  return a < b ? `${a}${SEP}${b}` : `${b}${SEP}${a}`;
}

/** Map 或普通对象取值。 */
function getEntry(container, key) {
  if (!container) return undefined;
  if (container instanceof Map) return container.get(key);
  return container[key];
}

/** @param {unknown} value @returns {Set<string>} */
function toSet(value) {
  if (value instanceof Set) return value;
  if (Array.isArray(value)) return new Set(value);
  if (value && typeof value === 'object') return new Set(Object.keys(value));
  return new Set();
}

/**
 * 把有向边聚成无向对（保持输入中的方向信息，用于判断互链）。
 * 只读取已存在的 `weight` / `backbone` 字段：两者都齐全时直接沿用，否则为 null（由 analyzeGraphDensity 计算）。
 *
 * @param {GraphEdge[]} edges
 * @returns {LinkPair[]}
 */
export function groupGraphEdges(edges) {
  /** @type {Map<string, any>} */
  const map = new Map();
  for (const edge of Array.isArray(edges) ? edges : []) {
    if (!edge || typeof edge.source !== 'string' || typeof edge.target !== 'string') continue;
    if (edge.source === edge.target) continue;
    const [source, target] = edge.source < edge.target ? [edge.source, edge.target] : [edge.target, edge.source];
    const key = pairKey(source, target);
    let group = map.get(key);
    if (!group) {
      group = {
        key,
        source,
        target,
        forward: false,
        backward: false,
        kinds: new Set(),
        edgeCount: 0,
        weight: null,
        weightSeen: false,
        backbone: null,
        backboneSeen: false,
      };
      map.set(key, group);
    }
    if (edge.source === source) group.forward = true;
    else group.backward = true;
    group.edgeCount += 1;
    group.kinds.add(typeof edge.kind === 'string' ? edge.kind : 'link');
    if (Number.isFinite(edge.weight)) {
      group.weightSeen = true;
      group.weight = group.weight == null ? Number(edge.weight) : Math.max(group.weight, Number(edge.weight));
    }
    if (typeof edge.backbone === 'boolean') {
      group.backboneSeen = true;
      group.backbone = (group.backbone ?? false) || edge.backbone;
    }
  }
  return [...map.values()]
    .map((group) => ({
      key: group.key,
      source: group.source,
      target: group.target,
      mutual: group.forward && group.backward,
      weight: group.weightSeen ? group.weight : null,
      backbone: group.backboneSeen ? Boolean(group.backbone) : null,
      kinds: [...group.kinds].sort(),
      edgeCount: group.edgeCount,
    }))
    .sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : a.target < b.target ? -1 : a.target > b.target ? 1 : 0));
}

/**
 * 计算全部无向对的边权与默认主干（backbone），并给每条有向边补上 `weight` / `backbone`。
 *
 * @param {GraphEdge[]} edges
 * @param {{
 *   sourcesById?: Map<string, Iterable<string>>|Record<string, Iterable<string>>,
 *   mentionsById?: Map<string, Map<string, number>|Record<string, number>>|Record<string, Map<string, number>|Record<string, number>>,
 *   minVisibleDegree?: number,
 * }} [context]
 * @returns {{ pairs: LinkPair[], edges: GraphEdge[], stats: { directedEdges: number, pairs: number, mutualPairs: number, backbonePairs: number, hiddenPairs: number } }}
 */
export function analyzeGraphDensity(edges, context = {}) {
  const list = Array.isArray(edges) ? edges : [];
  const pairs = groupGraphEdges(list);

  // 原始无向邻接 + 度（Adamic-Adar 用）。
  /** @type {Map<string, Set<string>>} */
  const adjacency = new Map();
  for (const pair of pairs) {
    if (!adjacency.has(pair.source)) adjacency.set(pair.source, new Set());
    if (!adjacency.has(pair.target)) adjacency.set(pair.target, new Set());
    adjacency.get(pair.source).add(pair.target);
    adjacency.get(pair.target).add(pair.source);
  }
  /** @param {string} id */
  const degreeOf = (id) => adjacency.get(id)?.size ?? 0;

  // 来源集合与正文提及次数（缺省时只用拓扑信号：互链 + 共同邻居）。
  /** @type {Map<string, Set<string>>} */
  const sources = new Map();
  const rawSources = context.sourcesById;
  if (rawSources) {
    const entries = rawSources instanceof Map ? rawSources.entries() : Object.entries(rawSources);
    for (const [id, value] of entries) sources.set(id, toSet(value));
  }
  /** @type {Map<string, Map<string, number>>} */
  const mentions = new Map();
  const rawMentions = context.mentionsById;
  if (rawMentions) {
    const entries = rawMentions instanceof Map ? rawMentions.entries() : Object.entries(rawMentions);
    for (const [id, value] of entries) {
      const counts = new Map();
      const pairsOfCounts =
        value instanceof Map ? value.entries() : value && typeof value === 'object' ? Object.entries(value) : [];
      for (const [target, count] of pairsOfCounts) {
        const number = Number(count);
        if (Number.isFinite(number) && number > 0) counts.set(String(target), number);
      }
      mentions.set(id, counts);
    }
  }

  /** 两个集合交集大小（遍历小的一边）。 */
  const intersectionSize = (a, b) => {
    if (!a || !b || !a.size || !b.size) return 0;
    const [small, large] = a.size <= b.size ? [a, b] : [b, a];
    let count = 0;
    for (const item of small) if (large.has(item)) count += 1;
    return count;
  };

  for (const pair of pairs) {
    const u = pair.source;
    const v = pair.target;
    if (!adjacency.has(u)) adjacency.set(u, new Set());
    if (!adjacency.has(v)) adjacency.set(v, new Set());
    const shared = intersectionSize(sources.get(u), sources.get(v));
    const mentionCount = (mentions.get(u)?.get(v) ?? 0) + (mentions.get(v)?.get(u) ?? 0);
    let common = 0;
    let aa = 0;
    for (const w of adjacency.get(u)) {
      if (!adjacency.get(v).has(w)) continue;
      common += 1;
      aa += 1 / Math.log(2 + degreeOf(w));
    }
    const weight =
      (pair.mutual ? 10 : 0) + 2 * Math.min(shared, 3) + 0.5 * Math.min(mentionCount, 3) + aa;
    Object.assign(pair, { shared, mentions: mentionCount, commonNeighbors: common, aa, weight, backbone: false });
  }

  // 贪心 2 跳骨架：先互链，再按权重从高到低补边；已被 ≤2 跳覆盖的边隐藏。
  /** @type {Map<string, Set<string>>} */
  const keptAdj = new Map();
  /** @type {Set<string>} */
  const keptKeys = new Set();
  const addPair = (pair) => {
    if (keptKeys.has(pair.key)) return;
    keptKeys.add(pair.key);
    if (!keptAdj.has(pair.source)) keptAdj.set(pair.source, new Set());
    if (!keptAdj.has(pair.target)) keptAdj.set(pair.target, new Set());
    keptAdj.get(pair.source).add(pair.target);
    keptAdj.get(pair.target).add(pair.source);
  };
  const keptDegree = (id) => keptAdj.get(id)?.size ?? 0;
  const withinTwoHops = (u, v) => {
    const a = keptAdj.get(u);
    const b = keptAdj.get(v);
    if (!a || !b) return false;
    if (a.has(v)) return true;
    const [small, large] = a.size <= b.size ? [a, b] : [b, a];
    for (const w of small) if (large.has(w)) return true;
    return false;
  };
  const order = [...pairs].sort(
    (a, b) =>
      (b.weight ?? 0) - (a.weight ?? 0) ||
      (b.commonNeighbors ?? 0) - (a.commonNeighbors ?? 0) ||
      (a.source < b.source ? -1 : a.source > b.source ? 1 : 0) ||
      (a.target < b.target ? -1 : a.target > b.target ? 1 : 0),
  );
  for (const pair of order) if (pair.mutual) addPair(pair);
  for (const pair of order) {
    if (pair.mutual) continue;
    if (withinTwoHops(pair.source, pair.target)) continue;
    addPair(pair);
  }

  // 保底：原度 ≥ minVisibleDegree 的页面至少保留 minVisibleDegree 条可见边。
  const minVisibleDegree = Number.isFinite(context.minVisibleDegree)
    ? Math.max(0, Math.floor(Number(context.minVisibleDegree)))
    : DENSITY_MIN_VISIBLE_DEGREE;
  if (minVisibleDegree > 1) {
    for (const node of [...adjacency.keys()].sort()) {
      if (degreeOf(node) < minVisibleDegree) continue;
      if (keptDegree(node) >= minVisibleDegree) continue;
      for (const pair of order) {
        if (pair.source !== node && pair.target !== node) continue;
        const other = pair.source === node ? pair.target : pair.source;
        if (keptAdj.get(node)?.has(other)) continue;
        addPair(pair);
        if (keptDegree(node) >= minVisibleDegree) break;
      }
    }
  }

  for (const pair of pairs) pair.backbone = keptKeys.has(pair.key);
  const pairByKey = new Map(pairs.map((pair) => [pair.key, pair]));

  /** @type {GraphEdge[]} */
  const annotated = list.map((edge) => {
    if (!edge || typeof edge.source !== 'string' || typeof edge.target !== 'string' || edge.source === edge.target) {
      return { ...edge };
    }
    const pair = pairByKey.get(pairKey(edge.source, edge.target));
    if (!pair) return { ...edge };
    return { ...edge, weight: pair.weight ?? 0, backbone: pair.backbone === true };
  });

  const mutualPairs = pairs.filter((pair) => pair.mutual).length;
  return {
    pairs,
    edges: annotated,
    stats: {
      directedEdges: list.length,
      pairs: pairs.length,
      mutualPairs,
      backbonePairs: keptKeys.size,
      hiddenPairs: pairs.length - keptKeys.size,
    },
  };
}

/**
 * 给缺少 `weight` / `backbone` 的 graph 边补算降密字段（旧 graph.json / 夹具 / 演示数据兜底）。
 * 已经带齐的图直接原样返回，不重复计算。
 *
 * @param {GraphEdge[]} edges
 * @returns {GraphEdge[]}
 */
export function ensureGraphDensity(edges) {
  const list = Array.isArray(edges) ? edges : [];
  if (!list.length) return list;
  const annotated = list.every(
    (edge) => edge && typeof edge === 'object' && Number.isFinite(edge.weight) && typeof edge.backbone === 'boolean',
  );
  if (annotated) return list;
  return analyzeGraphDensity(list).edges;
}
