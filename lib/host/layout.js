// 3D 坐标预计算（纯函数、确定性）：均匀球面点阵 + 按页面链接的连通性分配。
//
// 主题（领域）退役、类型球冠也退役之后，布局不再按页面类型分区：**相连的页挨得近**，
// 颜色（页面类型）由节点自己带着，于是自然打散；球面用黄金螺旋点阵铺满，不留窟窿。
// 契约：设计约定文档 §3.4、§5.8。
//
// 算法本体在 `layout-core.js`（纯函数，浏览器 demo 数据也用同一份，保证观感一致）；
// 这里只做输入归一化（节点/边容错）、hubs 计算与耗时统计。
import { PAGE_TYPES } from './wiki.js';
import { layoutPositions, LAYOUT_VERSION } from './layout-core.js';

/**
 * @typedef {{ id:string, type:string|null }} LayoutNode
 * @typedef {{ source:string, target:string }} LayoutEdge
 * @typedef {{ positions: Record<string,[number,number,number]>, hubs: Record<string,string>, durationMs: number, layoutVersion: number }} LayoutResult
 */

/** @param {unknown} value */
function nodeId(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && typeof (/** @type {any} */ (value).id) === 'string') {
    return /** @type {any} */ (value).id;
  }
  return '';
}

/**
 * 归一化节点：去重、只认 `{id, type}`；type 不在 6 种页面类型里（含空串 / 缺字段）按 null。
 * @param {unknown} nodes
 * @returns {LayoutNode[]}
 */
function normalizeNodes(nodes) {
  /** @type {LayoutNode[]} */
  const list = [];
  const seen = new Set();
  for (const raw of Array.isArray(nodes) ? nodes : []) {
    if (!raw || typeof raw !== 'object') continue;
    const id = nodeId(/** @type {any} */ (raw).id);
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    const type = /** @type {any} */ (raw).type;
    list.push({ id, type: typeof type === 'string' && PAGE_TYPES.includes(type) ? type : null });
  }
  return list;
}

/**
 * 归一化边：指向不存在节点的边直接丢弃，自环丢弃，同一方向重复边去重。
 * @param {unknown} edges
 * @param {Map<string,LayoutNode>} byId
 * @returns {LayoutEdge[]}
 */
function normalizeEdges(edges, byId) {
  /** @type {LayoutEdge[]} */
  const list = [];
  const seen = new Set();
  for (const raw of Array.isArray(edges) ? edges : []) {
    if (!raw || typeof raw !== 'object') continue;
    const source = nodeId(/** @type {any} */ (raw).source);
    const target = nodeId(/** @type {any} */ (raw).target);
    if (source === '' || target === '' || source === target) continue;
    if (!byId.has(source) || !byId.has(target)) continue;
    const key = `${source}\u0000${target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ source, target });
  }
  return list;
}

/**
 * 计算全部页面的 3D 坐标与各类型的枢纽页。
 *
 * 输出形状与之前一致：`{ positions: { id:[x,y,z] }, hubs: { type: id }, durationMs }`。
 * 确定性：同一输入（含 seed）重复调用，坐标逐位相同。
 *
 * @param {{ nodes?: unknown, edges?: unknown, previous?: unknown, mode?: 'incremental'|'full', seed?: number, cohesion?: number }} [options]
 * @returns {LayoutResult}
 */
export function computeLayout({ nodes, edges, previous = null, mode = 'incremental', seed, cohesion } = {}) {
  const startedAt = Date.now();
  const nodeList = normalizeNodes(nodes);
  const byId = new Map(nodeList.map((node) => [node.id, node]));
  const edgeList = normalizeEdges(edges, byId);

  const result = layoutPositions({
    nodes: nodeList,
    edges: edgeList,
    previous: /** @type {any} */ (previous),
    mode,
    ...(Number.isFinite(Number(cohesion)) ? { cohesion: Number(cohesion) } : {}),
    ...(Number.isFinite(Number(seed)) ? { seed: Number(seed) } : {})
  });

  // hubs：每种类型入度最高的页面（并列取 ID 字典序最小；未知类型不进 hubs）。
  /** @type {Record<string,string>} */
  const hubs = {};
  if (nodeList.length > 0) {
    const typeOrder = PAGE_TYPES.filter((type) => nodeList.some((node) => node.type === type));
    /** @type {Map<string,number>} */
    const inDegree = new Map(nodeList.map((node) => [node.id, 0]));
    for (const edge of edgeList) inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
    for (const type of typeOrder) {
      /** @type {{id:string, degree:number}|null} */
      let best = null;
      for (const node of nodeList) {
        if (node.type !== type) continue;
        const value = inDegree.get(node.id) ?? 0;
        if (best === null || value > best.degree || (value === best.degree && node.id < best.id)) {
          best = { id: node.id, degree: value };
        }
      }
      if (best) hubs[type] = best.id;
    }
  }

  return { positions: result.positions, hubs, durationMs: Date.now() - startedAt, layoutVersion: LAYOUT_VERSION };
}
