// wiki-brain 星图前端入口（B1 壳 + B2a 问答与页面操作 + B2b 资料/待确认/设置）。
//
// 负责：数据装配、星图、顶部状态条、底部图例/视图控制、导航面板、搜索、
// 只读详情、键盘可达性、401 引导；问答与页面操作由 B2a 接，
// 资料导入 / 待确认队列 / 设置（含回收站）由 B2b 接。

import cssText from '../styles.css';
import panelsCss from '../styles-panels.css';
import askCss from '../styles-ask.css';
import importCss from '../styles-import.css';
import reviewCss from '../styles-review.css';
import adminCss from '../styles-admin.css';
import paletteLabCss from '../styles-palette.css';
import { createApi, UnauthorizedError } from './api.js';
import { createGraphView } from './graph.js';
import { createDetail } from './detail.js';
import { createSearchBox } from './search.js';
import { createShell } from './shell.js';
import { createAskPanel, renderConflictComparison } from './ask.js';
import { createPageActions } from './page-actions.js';
import { createIngestPanel } from './ingest.js';
import { createReviewPanel } from './review.js';
import { createSettingsPanel } from './settings.js';
import { createOnboarding } from './onboarding.js';
import { createDocViewer } from './docview.js';
import { createPaletteLab } from './palette-lab.js';
import {
  el,
  prefersReducedMotion,
  summarizeTypes,
  typeColor,
  isPalette,
  conflictColor,
  PALETTE_IDS,
  CUSTOM_LIMIT,
  DEFAULT_PALETTE,
  effectivePalette,
  savedPalette,
  activeScheme,
  setActiveScheme,
  schemeLabel,
  listSchemes,
  createCustomScheme,
  deleteCustomScheme,
  canCreateCustomScheme,
  TYPE_LABELS,
} from './util.js';

const VERSION = '0.3.0-b2b';
const params = new URLSearchParams(location.search);
const demo = params.get('demo') === '1';
const kb = params.get('kb') || null;
const reducedMotion = prefersReducedMotion();

// 样式由构建时的 loader 内联成字符串，index.html 只引 app.js。
const styleEl = document.createElement('style');
styleEl.dataset.wikiBrain = 'styles';
styleEl.textContent = [cssText, panelsCss, askCss, importCss, reviewCss, adminCss, paletteLabCss].join('\n');
document.head.append(styleEl);

const api = createApi({ demo, kb });

// ───────────────────────── 浮层里的两个动作 ─────────────────────────
// 插件把星图放在 iframe 浮层里（lib/client.js）。「新窗口打开 / 关闭」放在左侧栏底部，
// 竖向排列；单独打开页面（直接访问 URL、?demo=1 离线页）时这两个按钮没有意义，保持隐藏。
const embedded = window.self !== window.top;
const railActions = document.getElementById('rail-actions');
const railPop = document.getElementById('rail-pop');
const railClose = document.getElementById('rail-close');
if (embedded && railActions && railPop && railClose) {
  railActions.hidden = false;
  railPop.addEventListener('click', () => {
    try {
      window.open(location.href, '_blank', 'noopener');
    } catch (error) {
      console.warn('[wiki-brain] 新窗口打开被拒绝：' + (error?.message || error));
    }
  });
  railClose.addEventListener('click', () => {
    // 浮层由插件（父页面）渲染，这里只发消息，由 lib/client.js 关闭。
    window.parent.postMessage({ source: 'wiki-brain', type: 'close' }, '*');
  });
}

// ───────────────────────── 事件总线 ─────────────────────────
function createBus() {
  const listeners = new Map();
  return {
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => listeners.get(event)?.delete(fn);
    },
    off(event, fn) {
      listeners.get(event)?.delete(fn);
    },
    emit(event, payload) {
      for (const fn of listeners.get(event) || []) {
        try {
          fn(payload);
        } catch (error) {
          // 订阅方（B2 面板）出错不应打断壳。
          console.warn('[wiki-brain] 订阅者出错：' + (error?.message || error));
        }
      }
      window.dispatchEvent(new CustomEvent('wiki-brain:' + event, { detail: payload }));
    },
  };
}
const bus = createBus();

const state = {
  version: VERSION,
  mode: demo ? 'demo' : 'api',
  demo,
  reducedMotion,
  status: null,
  graph: null,
  nodes: [],
  nodesById: new Map(),
  /** 类型 id → { id, name, color, count }（从图节点现算，图里没有 domains 字段）。 */
  types: new Map(),
  /** 当前配色方案 id（内置 a/b/c 或自建 d~z；持久化在 util.js 的方案表里）。 */
  palette: activeScheme(),
  selectedId: null,
  activeNodeId: null,
  lit: new Set(),
  isolated: null,
  labels: true,
  /** 是否显示全部关系（默认 false = 只画降密后的主干；与标签/2D/自转一样不持久化）。 */
  showAllLinks: false,
  dim: 3,
  rotate: !reducedMotion,
  unauthorized: false,
  error: null,
};

let graphView = null;
let detail = null;
let searchBox = null;
let paletteLab = null;
let booted = false;

// ───────────────────────── 外壳 ─────────────────────────
const shell = createShell({
  bus,
  onNav(name, open) {
    if (open) detail?.close({ silent: true });
  },
  onLegend: (typeId) => toggleIsolate(typeId),
  onTool: (tool, value) => handleTool(tool, value),
  onNodeFocus: (id) => selectPage(id, { source: 'a11y-list', openDetail: false, focus: true }),
  onNodeActivate: (id) => selectPage(id, { source: 'a11y-list', openDetail: true, focus: true }),
  onAlert: () => openConflictCard(),
  onRetry: () => boot(),
  // 配色方案菜单里的三个动作（切换 / 新建 / 删除自建）
  onScheme: (id) => selectScheme(id),
  onSchemeNew: () => createScheme(),
  onSchemeDelete: (id) => deleteScheme(id),
});

graphView = createGraphView({
  mount: document.getElementById('graph-mount'),
  labelLayer: document.getElementById('labels'),
  reducedMotion,
  onNodeClick: (node) => selectPage(node.id, { source: 'graph', openDetail: true, focus: true }),
  onBackgroundClick: () => {
    if (state.selectedId) selectPage(null, { source: 'background' });
  },
});

// ───────────────────────── 配色方案（A 冰河 / B 炉火 / C 双极） ─────────────────────────
//
// 类型色的唯一来源是 util.js（PALETTES 基准 + 调色盘的运行时覆盖，统一经 typeColor() 取色）。
// 切换 / 改色只重算颜色缓冲（graph.setPalette），不重建几何、不动相机；图例与已渲染的出处圆点就地换色。

/** state.types 是「类型 → 颜色」的运行时表（问答的出处圆点从这里取色），换方案后必须重算。 */
function refreshTypes() {
  state.types = new Map(summarizeTypes(state.nodes, state.palette).map((type) => [type.id, type]));
}

/**
 * 已经渲染出来的类型色圆点就地换色。
 * 目前只有问答的出处 chip 会带类型色（ask.js 在渲染时取一次色，不监听方案变化），
 * 图例由 shell.setPalette 负责，详情 / 搜索没有类型色圆点（只有状态灯，走 CSS）。
 */
function recolorTypeDots() {
  for (const chip of document.querySelectorAll('.cite[data-cite]')) {
    const dot = chip.querySelector('.dot');
    const node = state.nodesById.get(chip.dataset.cite);
    if (dot && node?.type) dot.style.background = typeColor(node.type, state.palette);
  }
}

/** `#RRGGBB` → `{r,g,b}`（0-255）。配色变量要拼 rgba() 用。 */
function hexToRgbTuple(hex) {
  const raw = String(hex || '').replace('#', '');
  if (raw.length !== 6) return { r: 0, g: 0, b: 0 };
  return {
    r: parseInt(raw.slice(0, 2), 16),
    g: parseInt(raw.slice(2, 4), 16),
    b: parseInt(raw.slice(4, 6), 16),
  };
}

/** 按权重把颜色混向白色（底部矛盾提示条的文字要比 --conflict 亮一档才读得清）。 */
function tintToward(hex, weight) {
  const { r, g, b } = hexToRgbTuple(hex);
  const mix = (channel) => Math.round(channel + (255 - channel) * weight);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

/**
 * 把「有矛盾」的生效色写进 CSS 变量（状态灯 / 矛盾卡片 / HUD 数字 / 底部提示条都读这些变量）。
 * 写成 body 的内联变量：优先级高于 styles.css 里 `body[data-palette="b|c"]` 那几组基准值，
 * 所以调色盘把 conflict 改成任意色，下面这些地方立刻跟上。
 * @param {'a'|'b'|'c'} scheme
 */
function applyPaletteCss(scheme) {
  const conflict = conflictColor(scheme);
  const { r, g, b } = hexToRgbTuple(conflict);
  const style = document.body.style;
  style.setProperty('--conflict', conflict);
  style.setProperty('--conflict-glow', `rgba(${r}, ${g}, ${b}, .55)`);
  style.setProperty('--conflict-line', `rgba(${r}, ${g}, ${b}, .45)`);
  style.setProperty('--conflict-soft', `rgba(${r}, ${g}, ${b}, .07)`);
  style.setProperty('--conflict-faint', `rgba(${r}, ${g}, ${b}, .25)`);
  style.setProperty('--conflict-text', tintToward(conflict, 0.72));
}

/**
 * 应用一套配色：图（颜色缓冲）→ 图例 → 类型表 → CSS 变量 → 问答出处圆点 → 持久化 → 调色盘回读。
 *
 * `force`：方案没变但**颜色值变了**（调色盘拖草稿、保存、恢复默认）时必须传，否则
 * graphView.setPalette 会按「scheme 相同」直接 early return，颜色不更新（设计文档 §8.8 的坑）。
 * @param {string} scheme 方案 id（内置 a/b/c 或自建 d~z）
 * @param {{ persist?: boolean, silent?: boolean, force?: boolean }} [options]
 *   persist：把 active 写进方案表（默认 true；草稿预览 / 首屏同步传 false）
 *   silent：不播报、不发事件（首屏同步 / 调色盘即时预览用）
 *   force：scheme 相同也重算颜色
 * @returns {string} 生效后的方案 id
 */
function applyPalette(scheme, { persist = true, silent = false, force = false } = {}) {
  const next = isPalette(scheme) ? scheme : DEFAULT_PALETTE;
  const changed = next !== state.palette;
  state.palette = next;
  if (persist) setActiveScheme(next);
  refreshTypes();
  graphView.setPalette(next, { force: force || changed });
  shell.setPalette(next);
  applyPaletteCss(next);
  recolorTypeDots();
  // CSS / e2e 的稳定钩子：<body data-palette="a|b|c|d…">
  document.body.dataset.palette = next;
  paletteLab?.refresh();
  if (changed && !silent) {
    shell.announce(`配色方案已切换到「${schemeLabel(next)}」`);
    bus.emit('palette', { scheme: next, colors: effectivePalette(next) });
  }
  return next;
}

// 首屏先按已存偏好把视图层对齐（图节点还没到，setPalette 只是记下方案，等 setData 时用它上色）。
shell.setPalette(state.palette);
graphView.setPalette(state.palette);
applyPaletteCss(state.palette);
document.body.dataset.palette = state.palette;

detail = createDetail({
  api,
  bus,
  isKnownPage: (id) => state.nodesById.has(id),
  onNavigate: (id) => selectPage(id, { source: 'detail-link', openDetail: true, focus: true }),
  onClose: () => {
    if (!state.selectedId) return;
    state.selectedId = null;
    state.activeNodeId = null;
    graphView.setSelected(null);
    shell.setActiveNode(null);
    shell.announce('已关闭详情');
    bus.emit('select', { id: null, source: 'detail-close' });
  },
});
detail.element.addEventListener('click', (event) => {
  if (event.target.closest('[data-close-detail]')) {
    // 由 detail 自己的委托处理关闭，这里不重复。
  }
});

// 已过期的灯比「待复核」再暗一档（#9AA7B4）：detail.js 只给灯色 + 文案，没有 stale 类名，
// 所以在一次渲染之后按信任文案补一个 .is-stale（review / ask 那边靠「已过期」文案区分）。
bus.on('page:rendered', ({ page } = {}) => {
  const stale = /已过期/.test(page?.trust?.label || '');
  for (const selector of ['#detail-body .trust-chip', '#detail-body .trust']) {
    document.querySelector(selector)?.classList.toggle('is-stale', stale);
  }
});

searchBox = createSearchBox({
  api,
  onPick: (hit) => {
    selectPage(hit.pageId, { source: 'search', openDetail: true, focus: true });
  },
});

// ───────────────────────── 调色盘（配色微调浮层） ─────────────────────────
// 入口是底部工具栏「配色」右边的按钮（data-act="palette-lab"）；浮层挂在 #palette-lab。
// 调色盘只负责「改覆盖 + 回读」，生效链路复用 applyPalette({ force: true })：
// 只重算颜色缓冲 / 材质 / CSS 变量，不重建几何、不动相机（设计文档 §8.4）。
paletteLab = createPaletteLab({
  getScheme: () => state.palette,
  // 草稿 / 保存 / 取消 / 恢复默认之后重新上色：只重算颜色，active 不变（persist: false）
  onChange: () => applyPalette(state.palette, { persist: false, silent: true, force: true }),
  onOpenChange: (open) => {
    shell.setLabState(open);
    if (open) shell.closePaletteMenu();
  },
  onSchemeSaved: () => shell.renderPaletteMenu(),
  notify: (text, kind) => shell.toast(text, kind),
});

// ───────────────────────── B2a：问答与页面操作 ─────────────────────────
const askPanel = createAskPanel({
  api,
  bus,
  demo,
  getTitle: (id) => state.nodesById.get(id)?.title || id,
  getNode: (id) => state.nodesById.get(id) || null,
  getTypeColor: (typeId) => state.types.get(typeId)?.color || null,
  highlight: (ids, options) => highlight(ids, options),
  clearHighlight: () => clearHighlight(),
  selectPage: (id, options) => selectPage(id, options),
  notify: (text, kind) => shell.toast(text, kind),
});

const pageActions = createPageActions({
  api,
  bus,
  notify: (text, kind) => shell.toast(text, kind),
});

// ───────────────────────── B2b：资料 / 待确认 / 设置 ─────────────────────────
const notifyToast = (text, kind) => shell.toast(text, kind);

// 资料 / 待确认共用「文档内容」面板（#doc-viewer，紧贴左侧栏右边）
const docViewer = createDocViewer({ mount: document.getElementById('doc-viewer') });

const ingestPanel = createIngestPanel({ api, bus, demo, docViewer, notify: notifyToast });

const reviewPanel = createReviewPanel({
  api,
  bus,
  demo,
  /** 待确认面板据此判断「缓存的检查结果是否已经过期」。 */
  getStatus: () => state.status,
  getTitle: (id) => state.nodesById.get(id)?.title || id,
  selectPage: (id, options) => selectPage(id, options),
  highlight: (ids, options) => highlight(ids, options),
  closeNav: () => shell.closeNav(),
  docViewer,
  notify: notifyToast,
});

const settingsPanel = createSettingsPanel({
  api,
  bus,
  demo,
  getStatus: () => state.status,
  notify: notifyToast,
});

// 导航面板打开时才取数，避免首屏多发请求。
bus.on('nav', ({ name, open }) => {
  // 离开资料 / 待确认 / 设置页时收起文档面板，避免它孤零零盖在星图上。
  if (!open) {
    docViewer.close();
    return;
  }
  if (name === 'import') ingestPanel.open();
  else if (name === 'review') reviewPanel.open();
  else if (name === 'settings') settingsPanel.open();
});

// ───────────────────────── 选中 / 取景 ─────────────────────────
const graphEl = document.getElementById('graph');

function selectedNode() {
  return state.selectedId ? state.nodesById.get(state.selectedId) : null;
}

function focusSelected() {
  if (!state.selectedId) return;
  const offsetPx = detail && (detail.isOpen() || detail.current()) ? detail.offsetPx() : 0;
  graphView.focusNode(state.selectedId, { offsetPx, animate: !reducedMotion });
}

function selectPage(id, { source = 'api', focus = false, openDetail = true } = {}) {
  if (!id) {
    const hadSelection = Boolean(state.selectedId);
    state.selectedId = null;
    state.activeNodeId = null;
    graphView.setSelected(null);
    shell.setActiveNode(null);
    shell.announce('');
    if (detail?.current()) detail.close();
    if (hadSelection) bus.emit('select', { id: null, source });
    return;
  }
  const node = state.nodesById.get(id);
  if (!node) return;
  state.selectedId = id;
  state.activeNodeId = id;
  graphView.setSelected(id);
  shell.setActiveNode(id);
  const index = state.nodes.findIndex((item) => item.id === id);
  shell.announce(`已选中：${node.title}（${index + 1}/${state.nodes.length}）。按 Enter 打开详情。`);
  bus.emit('select', { id, node, source });

  if (openDetail) {
    detail.open(id);
    requestAnimationFrame(focusSelected);
  } else {
    if (detail?.isOpen()) detail.close({ silent: true });
    if (focus) requestAnimationFrame(focusSelected);
  }
}

function highlight(ids, { fit = false } = {}) {
  const unique = [...new Set((ids || []).filter((id) => state.nodesById.has(id)))];
  state.lit = new Set(unique);
  graphView.setLit(unique);
  if (fit && unique.length) graphView.fitNodes(unique, 170);
  bus.emit('highlight', { ids: unique });
}

function clearHighlight() {
  state.lit = new Set();
  graphView.setLit([]);
  bus.emit('highlight', { ids: [] });
}

function focusNodes(ids) {
  graphView.fitNodes(ids || [], 170);
}

function highlightConflicts() {
  const conflicts = state.nodes.filter((node) => node.lamp === 'red');
  if (!conflicts.length) return;
  const ids = conflicts.map((node) => node.id);
  highlight(ids, { fit: true });
  shell.announce(`已点亮 ${ids.length} 个有矛盾的页面`);
}

// ───────────────────────── 写操作后的刷新 ─────────────────────────

/** 退役页在图上标灰：颜色由 graph.js 按 node.status 计算，这里只需要触发一次重算。 */
function tintDeprecatedNodes() {
  graphView?.refreshVisuals?.();
}

/**
 * 把一份 status + graph 快照应用到界面：更新 state、重绘状态条 / 图例 / 星图，
 * 保留选中、点亮与类型隔离，不重建外壳。
 * @param {any} status
 * @param {any} graph
 * @param {{ keepSelection?: boolean }} [options]
 *   keepSelection：选中的页面在新快照里已不存在时也保留选中（外部变更轮询用，不关详情抽屉）。
 */
function applySnapshot(status, graph, { keepSelection = false } = {}) {
  state.status = status;
  // 这一份快照就是画面上当前的图谱：轮询基准跟着它走（见 syncedWatcherAt）。
  syncedWatcherAt = String(status?.watcher?.lastEventAt || '');
  state.graph = graph;
  state.nodes = graph.nodes || [];
  state.nodesById = new Map(state.nodes.map((node) => [node.id, node]));
  refreshTypes();
  state.lit = new Set([...state.lit].filter((id) => state.nodesById.has(id)));

  if (state.selectedId && !state.nodesById.has(state.selectedId)) {
    if (!keepSelection) selectPage(null, { source: 'refresh' });
  } else if (state.selectedId) {
    state.activeNodeId = state.selectedId;
  } else if (!state.activeNodeId || !state.nodesById.has(state.activeNodeId)) {
    state.activeNodeId = state.nodes[0]?.id || null;
  }

  shell.renderStatus({ ...status, demo });
  shell.renderGraph(graph);
  graphView.setData(graph);
  graphView.setLit([...state.lit]);
  graphView.setIsolated(state.isolated);
  graphView.setSelected(state.selectedId);
  tintDeprecatedNodes();
  shell.setLegendState(state.isolated);
  shell.setActiveNode(state.activeNodeId);
  bus.emit('graph:ready', { graph, status });
}

/** 轻量刷新：重取 status + graph，保留选中 / 点亮 / 类型隔离，不重建整个壳。 */
async function refresh() {
  const [status, graph] = await Promise.all([api.status(), api.graph()]);
  applySnapshot(status, graph);
}

bus.on('request:refresh', async ({ id } = {}) => {
  try {
    await refresh();
  } catch (error) {
    shell.toast('刷新失败：' + (error?.message || '未知错误'), 'bad');
    return;
  }
  const target = id || detail.current()?.id;
  if (!target) return;
  if (!state.nodesById.has(target)) {
    selectPage(null, { source: 'refresh' });
    return;
  }
  detail.invalidate(target);
  if (detail.current()?.id === target) await detail.open(target, { force: true });
});

bus.on('page:deleted', async ({ id } = {}) => {
  if (state.selectedId === id) selectPage(null, { source: 'delete' });
  try {
    await refresh();
  } catch (error) {
    shell.toast('刷新失败：' + (error?.message || '未知错误'), 'bad');
  }
});

// ───────────────────────── 外部变更的轻量轮询 ─────────────────────────
//
// 目录监听在服务端：外部改了知识库文件，`/graph` 会变，但已打开的页面不会自己更新。
// 页面可见时每 4 秒取一次 `/status` + `/graph`（隐藏时不发请求），
// 发现 `graph.generatedAt` 或 `watcher.lastEventAt` 与本地快照不同就软刷新：
// 更新 state、重绘星图与状态条，详情抽屉按现有方式重载当前页，
// 不打断进行中的问答 / 导入，也不重建外壳。`?demo=1` 不轮询。

const POLL_INTERVAL_MS = 4000;

/** 轮询用 URL：与 api.js 一样带上 `?kb=`，但自己 fetch 以便用 AbortController。 */
function pollingUrl(path) {
  const base = api.base || '/api/wiki-brain';
  if (!kb) return base + path;
  return base + path + (path.includes('?') ? '&' : '?') + 'kb=' + encodeURIComponent(kb);
}

async function pollRequest(path, signal) {
  let res;
  try {
    res = await fetch(pollingUrl(path), {
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw Object.assign(new Error('网络请求失败：' + (error?.message || '未知错误')), { code: 'NETWORK' });
  }
  if (res.status === 401) {
    throw Object.assign(new Error('登录状态已失效，请刷新页面'), {
      name: 'UnauthorizedError',
      code: 'UNAUTHORIZED',
    });
  }
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    /* 非 JSON：按失败处理，下面统一判断 */
  }
  if (!res.ok || payload?.ok === false) {
    throw Object.assign(new Error(payload?.error?.message || `请求失败（HTTP ${res.status}）`), {
      code: payload?.error?.code || 'API_ERROR',
      status: res.status,
    });
  }
  return payload || {};
}

/**
 * 「这一页看起来变了没有」的指纹：标题 / 类型 / 状态 / 描述 / 标签 / 信任灯与文案。
 * 正文被外部改写时 hash 不符 → 信任文案变成「正文被手工修改」，所以也覆盖得到。
 * @param {any} pageOrNode
 * @returns {string}
 */
function detailSignature(pageOrNode) {
  const value = pageOrNode || {};
  const trust = value.trust || value;
  const tags = Array.isArray(value.tags) ? value.tags.join(',') : '';
  return [
    str(value.id),
    str(value.title),
    str(value.type),
    str(value.status),
    str(value.description),
    tags,
    str(trust.lamp),
    str(trust.tier),
    str(trust.label),
  ].join('|');
}

/** @param {unknown} value */
function str(value) {
  return value == null ? '' : String(value);
}

/**
 * 详情开着时用现有方式（缓存失效 + force 重取）刷新当前页，不关抽屉。
 *
 * 轮询每 4 秒就可能来一次，所以这里有三条克制：
 * 1. 页面内容没变（指纹一致）就不重载——否则每次外部无关变更都会重建抽屉 DOM，
 *    把用户正开着的历史 / diff 面板关掉、滚动条归零、悬停态丢失；
 * 2. 用户正开着历史 / diff 面板时不打断，等关掉后下一次轮询再同步；
 * 3. 真要重载时保住滚动位置。
 */
async function reloadOpenDetail() {
  const open = detail?.current?.();
  const id = open?.id;
  if (!id || !state.nodesById.has(id)) return;
  const node = state.nodesById.get(id);
  if (open.page && detailSignature(open.page) === detailSignature(node)) return;
  if (document.querySelector('#detail-body .history-panel, #detail-body .diff-body')) return;
  detail.invalidate(id);
  const scrollTop = detail.element?.scrollTop ?? 0;
  try {
    await detail.open(id, { force: true });
    if (detail.element) detail.element.scrollTop = scrollTop;
  } catch (error) {
    console.debug('[wiki-brain] 详情重载失败：' + (error?.message || error));
  }
}

let lastPollError = null;

const polling = {
  intervalMs: POLL_INTERVAL_MS,
  active: false,
  timer: 0,
  controller: null,
  inFlight: false,
  checks: 0,
  refreshes: 0,
  failures: 0,
  hiddenSkips: 0,
  lastCheckedAt: null,
  start(options) {
    return startPolling(options);
  },
  stop() {
    return stopPolling();
  },
  check() {
    return pollTick({ force: true });
  },
  get lastError() {
    return lastPollError;
  },
};

/**
 * 已经反映到星图上的 watcher 事件时间。
 *
 * 为什么单独记：轮询在「队列忙（正在重建）」时会先更新状态条但**不拉** /graph。
 * 如果这时把 `state.status` 的 watcher.lastEventAt 也一起换掉，等重建结束，
 * watcherChanged 就变回 false（标题变了但 counts 没变）→ 星图永远不刷新。
 * 所以这个基准只在真正同步过图谱之后才前进。
 */
let syncedWatcherAt = '';

function startPolling({ immediate = false } = {}) {
  if (demo || polling.active || state.unauthorized) return polling;
  polling.active = true;
  polling.timer = setInterval(() => {
    void pollTick();
  }, polling.intervalMs);
  if (immediate) void pollTick();
  return polling;
}

function stopPolling() {
  polling.active = false;
  if (polling.timer) clearInterval(polling.timer);
  polling.timer = 0;
  polling.controller?.abort();
  polling.controller = null;
  // inFlight 交给被 abort 的那次 tick 的 finally 清：这里先清的话，stop→start 紧邻时
  // 旧 tick 的 finally 会把新 tick 的在飞标记也清掉，出现两个并发请求。
  return polling;
}

/** 一次轮询：同一时刻只有一个在飞；失败静默（console.debug，不弹错）。 */
async function pollTick({ force = false } = {}) {
  if (!polling.active && !force) return false;
  if (demo || polling.inFlight || state.unauthorized) return false;
  if (typeof document === 'undefined' || document.visibilityState !== 'visible') {
    polling.hiddenSkips += 1;
    return false;
  }
  const controller = new AbortController();
  polling.controller = controller;
  polling.inFlight = true;
  polling.checks += 1;
  try {
    // 先只取 /status（小）：watcher 事件时间与计数都没变，就不必再拉 /graph
    // （真实库里 graph.json 近百 KB，每 4 秒无脑拉一遍纯属空转）。
    const status = await pollRequest('/status', controller.signal);
    polling.lastCheckedAt = new Date().toISOString();
    // 写入 / 重建进行中（队列忙）：只更新状态条，不动星图与详情。
    // 写操作自己会在完成后 emit('request:refresh')；这里跟着重绘会趁用户开着详情 / 历史面板时
    // 反复重建 DOM（滚动归零、面板被关），也会和一次 ingest 的进度动画打架。
    if (status?.queue?.busy === true) {
      state.status = status;
      shell.renderStatus({ ...status, demo });
      return false;
    }
    const watcherChanged = String(status?.watcher?.lastEventAt || '') !== syncedWatcherAt;
    const countsChanged = JSON.stringify(status?.counts || {}) !== JSON.stringify(state.status?.counts || {});
    if (!watcherChanged && !countsChanged) {
      state.status = status;
      return false;
    }
    const graph = await pollRequest('/graph', controller.signal);
    const graphChanged = String(graph?.generatedAt || '') !== String(state.graph?.generatedAt || '');
    // 这一轮已经按新的 watcher 事件拉过图谱了：基准前进，下一轮不再重复拉。
    syncedWatcherAt = String(status?.watcher?.lastEventAt || '');
    if (!graphChanged) {
      // 只有计数 / 监听状态变了：更新状态条，星图不用重画。
      state.status = status;
      shell.renderStatus({ ...status, demo });
      return false;
    }
    applySnapshot(status, graph, { keepSelection: true });
    polling.refreshes += 1;
    await reloadOpenDetail();
    return true;
    applySnapshot(status, graph, { keepSelection: true });
    polling.refreshes += 1;
    await reloadOpenDetail();
    return true;
  } catch (error) {
    if (error?.name === 'AbortError') return false;
    polling.failures += 1;
    lastPollError = error?.message || String(error);
    if (error?.code === 'UNAUTHORIZED' || error?.name === 'UnauthorizedError') {
      state.unauthorized = true;
      stopPolling();
      window.dispatchEvent(new CustomEvent('wiki-brain:unauthorized'));
      return false;
    }
    console.debug('[wiki-brain] 轮询失败（下次再试）：' + lastPollError);
    return false;
  } finally {
    polling.inFlight = false;
    if (polling.controller === controller) polling.controller = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (demo || !polling.active) return;
  if (document.visibilityState === 'visible') {
    // 回到前台立刻查一次，不用等下一个 4 秒。
    void pollTick({ force: true });
  }
});

// ───────────────────────── 矛盾对比卡片（底部红色提示条） ─────────────────────────

function closeConflictCard() {
  const card = document.getElementById('conflict-card');
  if (!card) return;
  card.hidden = true;
  card.replaceChildren();
}

async function openConflictCard() {
  const card = document.getElementById('conflict-card');
  if (!card) return;
  const reds = state.nodes.filter((node) => node.lamp === 'red');
  const conflicts = [];
  const seen = new Set();
  for (const node of reds) {
    let page = null;
    try {
      page = (await api.page(node.id)).page;
    } catch {
      continue;
    }
    for (const conflict of page?.conflicts || []) {
      const otherId = String(conflict.with || '')
        .replace(/^\/+/, '')
        .replace(/\.md$/, '');
      const key = [page.id, otherId, conflict.topic || ''].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      conflicts.push({
        topic: conflict.topic || '页面间存在矛盾',
        a: { id: page.id, title: page.title, quote: conflict.claim || '' },
        b: {
          id: otherId,
          title: state.nodesById.get(otherId)?.title || otherId,
          quote: conflict.theirs || '',
        },
      });
    }
  }
  if (!conflicts.length) {
    card.hidden = true;
    card.replaceChildren();
    shell.toast('当前没有矛盾', 'info');
    return;
  }
  const head = el('div', 'conflict-card-head');
  head.append(el('h3', null, `矛盾对比（${conflicts.length}）`));
  const close = el('button', 'icon-btn', '×');
  close.type = 'button';
  close.dataset.closeConflict = 'true';
  close.setAttribute('aria-label', '关闭矛盾对比卡片');
  close.addEventListener('click', closeConflictCard);
  head.append(close);
  card.replaceChildren(
    head,
    renderConflictComparison(conflicts, {
      onOpenPage: (id) => selectPage(id, { source: 'conflict-card', openDetail: true, focus: true }),
      onViewGraph: (ids) => {
        highlight(ids, { fit: true });
        shell.announce(`已点亮 ${ids.length} 个有矛盾的页面`);
      },
      onReview: (id) => selectPage(id, { source: 'conflict-review', openDetail: true, focus: true }),
    }),
  );
  card.hidden = false;
  shell.announce(`发现 ${conflicts.length} 处矛盾，已在对比卡片里列出`);
}

// ───────────────────────── 视图控制 ─────────────────────────
/**
 * 按页面类型隔离：点图例 chip 进入，再点同一个取消。
 * 状态里存的是**类型 id 字符串**（例如 'Case'），与 graphView.setIsolated 的入参一致。
 */
function toggleIsolate(typeId) {
  const next = state.isolated === typeId ? null : typeId;
  state.isolated = next;
  graphView.setIsolated(next);
  shell.setLegendState(next);
  if (next) {
    if (state.selectedId) selectPage(null, { source: 'isolate' });
    const ids = state.nodes.filter((node) => node.type === next).map((node) => node.id);
    // 隔离只压暗其它类型、镜头转到这一簇；**不拉近**，否则整球看不见（会像「只剩一簇」）。
    graphView.resetView();
    const name = shell.typeOf(next)?.name || TYPE_LABELS[next] || next;
    shell.announce(`只看「${name}」类型，共 ${ids.length} 页`);
  } else {
    graphView.resetView();
    shell.announce('已取消类型隔离');
  }
  bus.emit('isolate', { type: next });
}

/**
 * 切到某套配色方案（菜单点行 / e2e 用）：写方案表 → 重新上色 → 关菜单。
 * @param {string} id
 * @returns {string} 生效后的方案 id
 */
function selectScheme(id) {
  if (!isPalette(id)) return state.palette;
  shell.closePaletteMenu();
  return applyPalette(id);
}

/**
 * 新建自建方案：自动叫「配色 D/E…」，以当前方案为种子；到达上限（6 套）时提示。
 * 新建后立刻切过去并刷新菜单（菜单保持打开，方便看到新行）。
 */
function createScheme() {
  if (!canCreateCustomScheme()) {
    shell.toast(`最多 ${CUSTOM_LIMIT} 套自建配色，先删一套再建`, 'bad');
    return null;
  }
  const id = createCustomScheme();
  if (!id) {
    shell.toast('没有可用的方案标识了（d~z 用完了）', 'bad');
    return null;
  }
  applyPalette(id);
  shell.renderPaletteMenu();
  shell.toast(`已新建「${schemeLabel(id)}」，在调色盘里改完记得保存`, 'ok');
  return id;
}

/**
 * 删除自建方案（内置方案不能删）。删的若是当前方案，applyPalette 会把 active 切回默认。
 * @param {string} id
 */
function deleteScheme(id) {
  if (!deleteCustomScheme(id)) return false;
  if (state.palette === id) applyPalette(activeScheme());
  shell.renderPaletteMenu();
  shell.toast(`已删除「${schemeLabel(id) || `配色 ${String(id).toUpperCase()}`}」`, 'ok');
  return true;
}

function handleTool(tool, value) {
  if (tool === 'rotate') {
    state.rotate = !state.rotate;
    const actual = graphView.setRotate(state.rotate);
    state.rotate = actual;
    shell.setToolState({ rotate: actual });
  } else if (tool === 'labels') {
    state.labels = !state.labels;
    graphView.setLabels(state.labels);
    shell.setToolState({ labels: state.labels });
  } else if (tool === 'links') {
    state.showAllLinks = !state.showAllLinks;
    state.showAllLinks = graphView.setShowAll(state.showAllLinks);
    shell.setToolState({ links: state.showAllLinks });
    shell.announce(
      state.showAllLinks
        ? `已显示全部关系（${graphView.pairCount} 条无向线）`
        : `已切回主干关系（${graphView.backboneCount} 条）`,
    );
  } else if (tool === 'palette') {
    // 配色按钮 = 上拉方案菜单的触发器（与调色盘互斥：开菜单先关调色盘）。
    const opened = shell.togglePaletteMenu();
    if (opened) paletteLab.close();
  } else if (tool === 'palette-lab') {
    // 右侧的调色盘开关（浮层内部逻辑在 palette-lab.js；打开时 onOpenChange 会关掉方案菜单）。
    paletteLab.toggle();
  } else if (tool === 'dim') {
    const dim = Number(value) === 2 ? 2 : 3;
    if (dim === state.dim) return;
    state.dim = dim;
    graphView.setDim(dim);
    shell.setToolState({ dim, rotate: graphView.rotate });
    state.rotate = graphView.rotate;
    if (state.selectedId) setTimeout(focusSelected, dim === 2 ? 800 : 950);
    if (dim === 2) shell.announce('已切换到 2D 视图');
    else shell.announce('已切换到 3D 视图');
  } else if (tool === 'reset') {
    state.isolated = null;
    state.lit = new Set();
    state.selectedId = null;
    state.activeNodeId = null;
    state.labels = true;
    state.showAllLinks = false;
    graphView.setIsolated(null);
    graphView.setLit([]);
    graphView.setSelected(null);
    graphView.setLabels(true);
    graphView.setShowAll(false);
    shell.setLegendState(null);
    shell.setToolState({ labels: true, links: false });
    detail.close({ silent: true });
    shell.setActiveNode(null);
    graphView.resetView();
    shell.announce('视图已复位');
    bus.emit('reset');
  }
}

// ───────────────────────── 键盘 ─────────────────────────
function nodeIndex(id) {
  return state.nodes.findIndex((node) => node.id === id);
}

function moveActive(delta) {
  const nodes = state.nodes;
  if (!nodes.length) return;
  let index = nodeIndex(state.activeNodeId);
  if (index < 0) index = nodeIndex(state.selectedId);
  let next;
  if (index < 0) next = delta > 0 ? 0 : nodes.length - 1;
  else next = (index + delta + nodes.length) % nodes.length;
  selectPage(nodes[next].id, { source: 'keyboard', openDetail: false, focus: true });
}

graphEl.addEventListener('keydown', (event) => {
  if (event.target.closest && event.target.closest('#a11y-node-list')) return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const nodes = state.nodes;
  if (!nodes.length) return;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    event.preventDefault();
    moveActive(1);
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    event.preventDefault();
    moveActive(-1);
  } else if (event.key === 'Home') {
    event.preventDefault();
    selectPage(nodes[0].id, { source: 'keyboard', openDetail: false, focus: true });
  } else if (event.key === 'End') {
    event.preventDefault();
    selectPage(nodes[nodes.length - 1].id, { source: 'keyboard', openDetail: false, focus: true });
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const id = state.activeNodeId || state.selectedId || nodes[0].id;
    selectPage(id, { source: 'keyboard-enter', openDetail: true, focus: true });
  } else if (event.key === 'Escape') {
    if (state.selectedId) selectPage(null, { source: 'keyboard' });
  }
});

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented) return;
  if (event.key === 'Escape') {
    if (shell.isNavOpen()) {
      shell.closeNav();
      if (graphEl) graphEl.focus({ preventScroll: true });
      return;
    }
    const conflictCard = document.getElementById('conflict-card');
    if (conflictCard && !conflictCard.hidden) {
      closeConflictCard();
      return;
    }
    if (detail?.current() || state.selectedId) {
      selectPage(null, { source: 'escape' });
      const active = document.activeElement;
      if (active && active.closest('#detail-drawer')) graphEl.focus({ preventScroll: true });
    }
    return;
  }
  const target = event.target;
  const isTyping =
    target instanceof HTMLElement &&
    (target.closest('input, textarea, select, [contenteditable="true"]') !== null);
  if ((event.key === '/' && !isTyping) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
    event.preventDefault();
    searchBox.focus();
  }
});

// 401 可能出现在任何请求上：统一回到整页引导。
window.addEventListener('wiki-brain:unauthorized', () => {
  state.unauthorized = true;
  shell.showUnauthorized();
});
bus.on('page:error', ({ error }) => {
  if (error instanceof UnauthorizedError || error?.name === 'UnauthorizedError') {
    state.unauthorized = true;
    shell.showUnauthorized();
  }
});

// ───────────────────────── 载入 ─────────────────────────
// ── 原生拖拽兜底 ─────────────────────────────────────────────────────────────
// 浏览器一旦从文字/图片开始 HTML5 拖拽，画布会显示「禁止」光标、鼠标拖拽也不再旋转星图
//（用户反馈的「球偶尔拖不动」）。除输入类元素外，全站禁止原生 dragstart；
// 文本选择与 Ctrl+C 不受影响。
document.addEventListener(
  'dragstart',
  (event) => {
    const target = event.target;
    if (target instanceof Element && target.closest('input, textarea, [contenteditable="true"]')) return;
    event.preventDefault();
  },
  true,
);

async function boot() {
  document.getElementById('boot').hidden = false;
  document.getElementById('fatal').hidden = true;
  document.getElementById('unauthorized').hidden = true;
  try {
    const [status, graph] = await Promise.all([api.status(), api.graph()]);
    state.status = status;
    state.graph = graph;
    state.nodes = graph.nodes || [];
    state.nodesById = new Map(state.nodes.map((node) => [node.id, node]));
    refreshTypes();
    state.unauthorized = false;
    state.error = null;

    shell.renderStatus({ ...status, demo });
    shell.renderGraph(graph);
    graphView.setData(graph);
    shell.setToolState({ rotate: graphView.rotate, labels: true, links: state.showAllLinks, dim: 3, palette: state.palette });
    shell.ready();

    const first = state.nodes[0];
    if (first) {
      state.activeNodeId = first.id;
      shell.announce(`知识星图已就绪，共 ${state.nodes.length} 个页面。方向键选择，Enter 打开详情，Tab 进入页面列表。`);
    }
    booted = true;
    wikiBrain.ready = true;
    wikiBrain.counts = status.counts;
    bus.emit('graph:ready', { graph, status });
    bus.emit('ready', { status, graph });
    // 外部文件变更不会推送到页面：首屏就绪后启动轻量轮询（demo / 未登录不启动）。
    polling.start();
  } catch (error) {
    if (error instanceof UnauthorizedError || error?.name === 'UnauthorizedError') {
      state.unauthorized = true;
      shell.showUnauthorized();
      bus.emit('unauthorized', {});
    } else if (isNoKnowledgeBase(error)) {
      // 干净安装：root 下还没有知识库。这不是故障，进「开始使用」引导。
      state.error = error;
      showOnboarding();
      bus.emit('error', { error });
    } else {
      state.error = error;
      shell.showFatal(error);
      bus.emit('error', { error });
    }
  }
}

/** @param {any} error */
function isNoKnowledgeBase(error) {
  const code = error?.code || '';
  if (code === 'KB_NOT_FOUND') return true;
  return /KB_NOT_FOUND|知识库不存在|没有知识库/.test(error?.message || '');
}

let onboarding = null;

/** 显示「开始使用」（建库 / 载入示例库 / 重试）。成功后整页重载，拿到刚装配好的知识库。 */
function showOnboarding() {
  if (onboarding) return onboarding;
  for (const id of ['boot', 'unauthorized', 'fatal']) {
    const node = document.getElementById(id);
    if (node) node.hidden = true;
  }
  const app = document.getElementById('app');
  if (app) app.hidden = true;
  onboarding = createOnboarding({ api, demo, onDone: () => {} });
  document.body.append(onboarding.element);
  return onboarding;
}

// ───────────────────────── 对外接口（B2 / e2e） ─────────────────────────
const wikiBrain = {
  version: VERSION,
  mode: state.mode,
  ready: false,
  state,
  api,
  bus,
  shell,
  search: searchBox,
  get graph() {
    return graphView;
  },
  get detail() {
    return detail;
  },
  get nodes() {
    return state.nodes;
  },
  get counts() {
    return state.status?.counts || null;
  },
  get selectedId() {
    return state.selectedId;
  },
  selectPage,
  openPage(id) {
    return selectPage(id, { source: 'api', openDetail: true, focus: true });
  },
  closeDetail() {
    selectPage(null, { source: 'api' });
  },
  highlight,
  clearHighlight,
  focusNodes,
  focusNode(id, options) {
    return graphView.focusNode(id, options);
  },
  screenXY(id) {
    return graphView.screenXY(id);
  },
  toggleIsolate,
  setDim(dim) {
    handleTool('dim', dim);
  },
  resetView() {
    handleTool('reset');
  },
  openNav(name) {
    shell.setNav(name);
  },
  typeLabel(type) {
    return TYPE_LABELS[type] || type;
  },
  // 配色方案：e2e / 调试用（UI 入口是工具栏的上拉菜单 + 调色盘）。
  setPalette(scheme) {
    return selectScheme(scheme);
  },
  get palette() {
    return state.palette;
  },
  /** 当前方案显示名（「配色 A」「配色 D」…）。 */
  get paletteLabel() {
    return schemeLabel(state.palette);
  },
  /** 内置方案 id（代码里带基准色的三套）。 */
  paletteIds: PALETTE_IDS,
  /** 全部方案（内置在前、自建按创建顺序），每项带生效的 8 个颜色。 */
  get palettes() {
    return listSchemes();
  },
  /** 当前方案的类型色表（节点 / 图例 / 详情 / 搜索 / 问答用的是同一份）。 */
  get paletteColors() {
    return { ...effectivePalette(state.palette).color };
  },
  /** 当前方案的完整生效配色 `{id,name,color,conflict,selection}`（含未保存草稿，可直接贴回 util.js）。 */
  get effectivePalette() {
    return effectivePalette(state.palette);
  },
  /** 当前方案「已保存」的配色（不含调色盘草稿）。 */
  get savedPalette() {
    return savedPalette(state.palette);
  },
  /** 新建 / 删除自建方案（等价于点菜单里的「＋ 新建配色方案」/ 行右侧 ×）。 */
  createPaletteScheme() {
    return createScheme();
  },
  deletePaletteScheme(id) {
    return deleteScheme(id);
  },
  /** 方案菜单：e2e 可以直接开关（正常入口是工具栏配色按钮）。 */
  get paletteMenuOpen() {
    return shell.paletteMenuOpen;
  },
  openPaletteMenu() {
    paletteLab.close();
    shell.openPaletteMenu();
  },
  closePaletteMenu() {
    shell.closePaletteMenu();
  },
  /** 调色盘：e2e 可以直接开关 / 读值 / 读写草稿。 */
  get paletteLab() {
    return paletteLab;
  },
  openPaletteLab() {
    paletteLab.open();
  },
  closePaletteLab() {
    paletteLab.close();
  },
  typeColor(type) {
    return typeColor(type, state.palette);
  },
  // B2a
  ask(question) {
    return askPanel.ask(question);
  },
  get askPanel() {
    return askPanel;
  },
  get pageActions() {
    return pageActions;
  },
  // B2b
  get ingestPanel() {
    return ingestPanel;
  },
  get reviewPanel() {
    return reviewPanel;
  },
  get settingsPanel() {
    return settingsPanel;
  },
  refresh,
  // 外部变更轮询：e2e 与开发调试可以直接 start / stop / 手动 check。
  polling: {
    start: (options) => startPolling(options),
    stop: () => stopPolling(),
    check: () => pollTick({ force: true }),
    intervalMs: POLL_INTERVAL_MS,
    get active() {
      return polling.active;
    },
    get checks() {
      return polling.checks;
    },
    get refreshes() {
      return polling.refreshes;
    },
    get failures() {
      return polling.failures;
    },
    get hiddenSkips() {
      return polling.hiddenSkips;
    },
    get lastCheckedAt() {
      return polling.lastCheckedAt;
    },
    get lastError() {
      return lastPollError;
    },
  },
  // 图谱视图（调试/性能观测用：draw call、标签数、相机距离）
  get graphView() {
    return graphView;
  },
  get layout() {
    return shell.layout;
  },
  openConflictCard,
  closeConflictCard,
  highlightConflicts,
  toast(text, kind) {
    return shell.toast(text, kind);
  },
  boot,
};
window.wikiBrain = wikiBrain;

boot();
