// 单个知识库的运行时：扫描、index 自愈、布局、图谱落盘、检索重建、状态。
// 契约：设计约定文档 §3.4、§5.10。
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { conflictTargets, linkTargets, renderIndex, scanBundle } from './bundle.js';
import { pathExists, readTextFile, resolveInRoot, writeFileAtomic } from './fsx.js';
import { analyzeGraphDensity } from './graph-density.js';
import { computeLayout } from './layout.js';
import { LAYOUT_VERSION, TYPE_COHESION } from './layout-core.js';
import { serializePage } from './wiki.js';

const GRAPH_REL = '.wiki-brain/graph.json';
const SCALE_LIMIT = 500;

/** 类型吸附系数的合法区间（滑杆 0–4，步长 0.5；后端只保证范围，不强制步长）。 */
export const COHESION_MIN = 0;
export const COHESION_MAX = 4;

const NOOP_LOGGER = { info() {}, warn() {}, error() {} };

/** 吸附系数归一化：合法（有限数字）就夹到 0–4，否则返回 null（调用方决定忽略还是报错）。 */
export function clampCohesion(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(COHESION_MAX, Math.max(COHESION_MIN, n));
}

/** @typedef {import('./wiki.js').Page} Page */
/** @typedef {import('./bundle.js').Bundle} Bundle */

/** @param {unknown} logger */
function normalizeLogger(logger) {
  if (!logger || typeof logger !== 'object') return NOOP_LOGGER;
  const noop = () => {};
  return {
    info: typeof logger.info === 'function' ? logger.info.bind(logger) : noop,
    warn: typeof logger.warn === 'function' ? logger.warn.bind(logger) : noop,
    error: typeof logger.error === 'function' ? logger.error.bind(logger) : noop
  };
}

/**
 * @param {string} code
 * @param {string} message
 * @returns {Error & { code:string }}
 */
function kbError(code, message) {
  const err = /** @type {Error & { code:string }} */ (new Error(message));
  err.code = code;
  return err;
}

/** @param {unknown} value @returns {Date} */
function resolveNow(value) {
  const raw = typeof value === 'function' ? value() : value;
  if (raw == null) return new Date();
  const date = raw instanceof Date ? raw : new Date(/** @type {any} */ (raw));
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

/**
 * RFC 3339 带本地时区偏移（如 `2026-12-09T12:00:00+08:00`）。
 * @param {Date} date
 * @returns {string}
 */
function formatTimestamp(date) {
  const pad = (value, width = 2) => String(value).padStart(width, '0');
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const absolute = Math.abs(offsetMinutes);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`
  );
}

/** @param {unknown} value @returns {boolean} */
function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * 由 Bundle + 布局结果组装 §3.4 的 Graph 对象。
 * @param {{ name:string, bundle:Bundle, layout:{ positions:Record<string,[number,number,number]>, hubs:Record<string,string> }, at:Date, cohesion?:number }} input
 */
function buildGraph({ name, bundle, layout, at, cohesion = TYPE_COHESION }) {
  const stats = bundle.stats ?? {};
  /** @type {Map<string,number>} */
  const inDegree = new Map(bundle.pages.map((page) => [page.id, 0]));
  /** @type {Map<string,number>} */
  const outDegree = new Map(bundle.pages.map((page) => [page.id, 0]));
  for (const edge of bundle.edges) {
    if (outDegree.has(edge.source)) outDegree.set(edge.source, (outDegree.get(edge.source) ?? 0) + 1);
    if (inDegree.has(edge.target)) inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  // 连线降密（方案见 lib/host/graph-density.js）：给每条边补 weight / backbone。
  // 原始边一条不少地保留在 edges 里；backbone 只表示「默认视图是否画这条」，前端仍可切到全量。
  const sourcesById = new Map(
    bundle.pages.map((page) => [page.id, (page.sources ?? []).map((source) => source.resource).filter(Boolean)]),
  );
  const mentionsById = new Map(
    bundle.pages.map((page) => {
      /** @type {Map<string, number>} */
      const counts = new Map();
      for (const link of page.links ?? []) {
        if (!link?.target) continue;
        counts.set(link.target, (counts.get(link.target) ?? 0) + 1);
      }
      return [page.id, counts];
    }),
  );
  const edges = analyzeGraphDensity(bundle.edges, { sourcesById, mentionsById }).edges;

  return {
    kb: name,
    title: bundle.index.title,
    generatedAt: formatTimestamp(at),
    layoutVersion: layout.layoutVersion,
    // 本次布局实际使用的类型吸附系数（0–4）：排查「坐标为什么这样」时先看这个。
    layoutCohesion: Number.isFinite(cohesion) ? cohesion : TYPE_COHESION,
    stats: {
      pages: stats.pages ?? bundle.pages.length,
      edges: stats.edges ?? bundle.edges.length,
      sources: stats.sources ?? 0,
      byLamp: {
        green: stats.byLamp?.green ?? 0,
        yellow: stats.byLamp?.yellow ?? 0,
        red: stats.byLamp?.red ?? 0
      },
      conflicts: stats.conflicts ?? 0,
      stale: stats.stale ?? 0,
      hashMismatch: stats.hashMismatch ?? 0,
      scaleLimit: stats.scaleLimit ?? SCALE_LIMIT,
      scaleWarning: stats.scaleWarning ?? bundle.pages.length > SCALE_LIMIT
    },
    hubs: layout.hubs,
    nodes: bundle.pages.map((page) => {
      const [x, y, z] = layout.positions[page.id] ?? [0, 0, 0];
      return {
        id: page.id,
        title: page.title,
        type: page.type,
        description: page.description,
        tags: [...page.tags],
        status: page.status,
        lamp: page.trust?.lamp ?? 'yellow',
        tier: page.trust?.tier ?? 'unverified',
        label: page.trust?.label ?? '',
        reason: page.trust?.reason ?? '',
        inDegree: inDegree.get(page.id) ?? 0,
        outDegree: outDegree.get(page.id) ?? 0,
        x,
        y,
        z
      };
    }),
    edges
  };
}

/**
 * 创建单个知识库的运行时。
 * @param {{ name?: string, root: string, search?: { rebuild(pages:any[], adjacency:unknown): void } | null, now?: Date|string|number|(() => Date), logger?: any, layoutMode?: 'incremental'|'full', cohesion?: unknown }} options
 */
export function createKb({
  name,
  root,
  search = null,
  now,
  logger,
  layoutMode = 'incremental',
  // 注意：不能直接叫 `cohesion` —— 下面导出的读取函数 `cohesion()` 会把它遮蔽掉
  // （参数列表用了析构，函数体里的函数声明会 shadow 参数，取到的是函数而不是数字）。
  cohesion: initialCohesion
} = /** @type {any} */ ({})) {
  if (typeof root !== 'string' || root.trim() === '') {
    throw kbError('CONFIG_INVALID', '知识库根路径为空');
  }
  const log = normalizeLogger(logger);
  const rootAbs = path.resolve(root);
  const kbName = typeof name === 'string' && name.trim() !== '' ? name : path.basename(rootAbs);
  const mode = layoutMode === 'full' ? 'full' : 'incremental';

  /** 当前生效的类型吸附系数（0–4；非法入参按默认 1.5）。 */
  let currentCohesion = clampCohesion(initialCohesion) ?? TYPE_COHESION;
  if (initialCohesion !== undefined && clampCohesion(initialCohesion) === null) {
    log.warn('吸附系数非法，按默认值处理', { root: rootAbs, value: String(initialCohesion) });
  }

  /** @type {Bundle|null} */
  let bundleSnapshot = null;
  /** @type {any} */
  let graphSnapshot = null;
  /** @type {string|null} */
  let lastIndexedAt = null;
  /** @type {string|null} */
  let lastError = null;

  /** `.wiki-brain/graph.json` 的绝对路径。 */
  function graphPath() {
    return resolveInRoot(rootAbs, GRAPH_REL);
  }

  /** 磁盘上的 index.md 与 renderIndex 不一致（或缺失）时原子重写。 */
  async function healIndex(bundle) {
    const rendered = renderIndex(bundle);
    const indexAbs = resolveInRoot(rootAbs, 'index.md');
    /** @type {string|null} */
    let existing = null;
    try {
      existing = await readTextFile(indexAbs);
    } catch {
      existing = null;
    }
    if (existing === rendered) return false;
    await writeFileAtomic(indexAbs, rendered);
    log.info('index.md 与页面清单不一致，已重写', { root: rootAbs });
    return true;
  }

  /**
   * 读 `.wiki-brain/graph.json` 里上一次的坐标；不存在 / 损坏 → null。
   * @returns {Promise<Record<string,[number,number,number]>|null>}
   */
  async function readPreviousPositions() {
    const abs = graphPath();
    try {
      if (!(await pathExists(abs))) return null;
      const parsed = JSON.parse(await readTextFile(abs));
      // 布局算法换过（或旧版 graph.json 没有版本标记）：旧坐标不能沿用，否则升级后仍显示旧布局。
      if (parsed?.layoutVersion !== LAYOUT_VERSION) {
        log.info('graph.json 的布局版本不符，按全量布局重排', {
          root: rootAbs,
          found: parsed?.layoutVersion ?? null,
          expected: LAYOUT_VERSION
        });
        return null;
      }
      const nodes = Array.isArray(parsed?.nodes) ? parsed.nodes : [];
      /** @type {Record<string,[number,number,number]>} */
      const previous = {};
      let count = 0;
      for (const node of nodes) {
        if (!node || typeof node.id !== 'string' || node.id === '') continue;
        if (!isFiniteNumber(node.x) || !isFiniteNumber(node.y) || !isFiniteNumber(node.z)) continue;
        previous[node.id] = [node.x, node.y, node.z];
        count += 1;
      }
      return count > 0 ? previous : null;
    } catch (err) {
      log.warn('上一次的图谱坐标不可用，按全量布局处理', {
        root: rootAbs,
        message: err?.message ?? String(err)
      });
      return null;
    }
  }

  /**
   * 扫描 → index 自愈 → 布局 → 写 graph.json → 重建检索 → 更新内存快照。
   * @param {{ layout?: 'incremental'|'full' }} [options]
   * @returns {Promise<any>} Graph
   */
  async function reindex({ layout } = {}) {
    const requested = layout === 'full' || layout === 'incremental' ? layout : mode;
    const at = resolveNow(now);
    const reindexStartedAt = performance.now();
    const timingsMs = { scan: 0, indexHeal: 0, previousRead: 0, layout: 0, graphBuild: 0, graphWrite: 0, searchRebuild: 0, total: 0 };
    const measure = async (stage, fn) => {
      const startedAt = performance.now();
      try {
        return await fn();
      } finally {
        timingsMs[stage] += performance.now() - startedAt;
      }
    };
    const measureSync = (stage, fn) => {
      const startedAt = performance.now();
      try {
        return fn();
      } finally {
        timingsMs[stage] += performance.now() - startedAt;
      }
    };
    try {
      if (!(await pathExists(rootAbs))) {
        throw kbError('KB_NOT_FOUND', `知识库不存在：${rootAbs}`);
      }
      const bundle = await measure('scan', () => scanBundle(rootAbs, { now: at }));
      const healed = await measure('indexHeal', () => healIndex(bundle));
      // 扫描时磁盘 index.md 可能还没重写（problems 里带 index-drift）；自愈后磁盘上
      // index.md 已等于 renderIndex(bundle)，内存快照里的这条问题必须一起去掉，
      // 否则 /lint 会对着已修复的库报假 error（约定 §5.10、§5.14）。
      if (Array.isArray(bundle.problems)) {
        const before = bundle.problems.length;
        bundle.problems = bundle.problems.filter((problem) => problem?.code !== 'index-drift');
        if (healed && bundle.problems.length !== before) {
          log.info('index.md 已重写，已从内存快照里清掉 index-drift', { root: rootAbs });
        }
      }

      const previous = await measure('previousRead', async () => (requested === 'full' ? null : readPreviousPositions()));
      const layoutResult = measureSync('layout', () => computeLayout({
        nodes: bundle.pages.map((page) => ({ id: page.id, type: page.type })),
        edges: bundle.edges,
        previous,
        mode: requested,
        // 增量与全量都带当前系数：它只影响「同类型页面抱团」的交换代价，
        // 不会把老页面钉死（坐标是否沿用仍由 previous / requested 决定）。
        cohesion: currentCohesion
      }));

      const graph = measureSync('graphBuild', () => buildGraph({ name: kbName, bundle, layout: layoutResult, at, cohesion: currentCohesion }));
      // graph.json 是派生数据，用原子写；内容就是 GET /graph 的响应。
      await measure('graphWrite', () => writeFileAtomic(graphPath(), `${JSON.stringify(graph, null, 2)}\n`));

      if (search && typeof search.rebuild === 'function') {
        measureSync('searchRebuild', () => search.rebuild(bundle.pages, linkTargets(bundle), conflictTargets(bundle)));
      }

      bundleSnapshot = bundle;
      graphSnapshot = graph;
      lastIndexedAt = formatTimestamp(at);
      lastError = null;
      timingsMs.total = performance.now() - reindexStartedAt;
      log.info({
        event: 'kb.reindex.performance',
        layout: requested,
        pages: bundle.pages.length,
        edges: bundle.edges.length,
        timingsMs: Object.fromEntries(Object.entries(timingsMs).map(([key, value]) => [key, Math.round(value * 10) / 10])),
      });
      return graph;
    } catch (err) {
      timingsMs.total = performance.now() - reindexStartedAt;
      lastError = err?.message ?? String(err);
      log.error('重建知识库失败', {
        root: rootAbs,
        message: lastError,
        event: 'kb.reindex.failed',
        layout: requested,
        timingsMs: Object.fromEntries(Object.entries(timingsMs).map(([key, value]) => [key, Math.round(value * 10) / 10])),
      });
      throw err;
    }
  }

  /** 首次扫描 + 重建（幂等）。 */
  async function load() {
    return await reindex();
  }

  /** 内存里的图谱快照（未 load 时为 null）。 */
  function graph() {
    return graphSnapshot;
  }

  /** 内存里的 Bundle 快照。 */
  function bundle() {
    return bundleSnapshot;
  }

  /**
   * 设置类型吸附系数（0–4，越界夹紧；非数字忽略并保持原值）。
   * 只改「下一次重排用哪个系数」，本身不触发重排 —— 调用方决定何时 `reindex({ layout:'full' })`。
   * @param {unknown} value
   * @returns {number} 设置后的当前值
   */
  function setCohesion(value) {
    const next = clampCohesion(value);
    if (next === null) {
      log.warn('吸附系数非法，忽略本次设置', { root: rootAbs, value: String(value) });
      return currentCohesion;
    }
    currentCohesion = next;
    return currentCohesion;
  }

  /** 当前类型吸附系数（默认 1.5）。 */
  function cohesion() {
    return currentCohesion;
  }

  /** @param {string} id @returns {Page|null} */
  function page(id) {
    if (!bundleSnapshot || typeof id !== 'string') return null;
    return bundleSnapshot.byId.get(id) ?? null;
  }

  /**
   * 原子写一页并同步内存快照；不重建索引、不算信任（调用方随后 reindex）。
   * @param {Page} nextPage
   * @returns {Promise<Page>}
   */
  async function writePage(nextPage) {
    const target = /** @type {any} */ (nextPage) ?? {};
    if (typeof target.path !== 'string' || target.path === '') {
      throw kbError('WIKI_BAD_PATH', '页面缺少相对路径 path');
    }
    const abs = resolveInRoot(rootAbs, target.path);
    await writeFileAtomic(abs, serializePage(target));

    if (bundleSnapshot && typeof target.id === 'string' && target.id !== '') {
      const index = bundleSnapshot.pages.findIndex((item) => item.id === target.id);
      if (index === -1) bundleSnapshot.pages.push(target);
      else bundleSnapshot.pages[index] = target;
      bundleSnapshot.pages.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      bundleSnapshot.byId.set(target.id, target);
    }
    return target;
  }

  /** 状态快照（counts 用 bundle.stats）。 */
  function status() {
    const stats = bundleSnapshot?.stats ?? null;
    const pages = stats?.pages ?? 0;
    return {
      name: kbName,
      root: rootAbs,
      title: bundleSnapshot?.index.title ?? kbName,
      counts: stats,
      scale: {
        pages,
        limit: stats?.scaleLimit ?? SCALE_LIMIT,
        warning: stats?.scaleWarning ?? pages > SCALE_LIMIT
      },
      lastIndexedAt,
      lastError
    };
  }

  // `root` 供 api.js 的 /asset、/raw、/page 的 sources 存在性检查使用（约定 §5.10
  // 的 Kb 没列这个字段，但 §5.18 的处理函数按 `kb.root` 取知识库根；仅为签名补充，
  // 不改变任何行为）。
  return {
    load,
    reindex,
    graph,
    bundle,
    page,
    writePage,
    status,
    graphPath,
    setCohesion,
    cohesion,
    root: rootAbs
  };
}
