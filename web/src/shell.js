// 应用外壳：顶部状态条、底部图例/视图控制、左侧导航面板、401 与错误整页、读屏节点列表。

import {
  el,
  TYPE_LABELS,
  TYPE_ORDER,
  summarizeTypes,
  typeColor,
  isPalette,
  DEFAULT_PALETTE,
  listSchemes,
  schemeLabel,
} from './util.js';

const STAT_DEFS = [
  ['pages', '页面'],
  ['edges', '连线'],
  ['types', '类型'],
  ['verified', '已复核', 'is-ok'],
  ['unverified', '待复核', 'is-warn'],
  ['stale', '已过期', 'is-warn'],
  ['conflicts', '矛盾', 'is-bad'],
];

/** 顶部「待复核」的口径说明（tooltip / aria-label）。 */
export const FOR_REVIEW_HINT = '待复核（未复核 + 已过期 + 复核失效，不含有矛盾的页面）';

/** 顶部「连线」的口径说明：统计的是关系总数，星图默认画的是降密主干。 */
export const EDGES_HINT =
  '知识库引用关系总数（双向各计一条）；星图默认只显示主干，点工具栏「全部关系」看全量';

const NAV_TITLES = { import: '资料', review: '待确认', settings: '设置' };

// ── 面板宽度（本地偏好，存 localStorage） ─────────────────────────────
// 右侧：AI 问答；侧面板：资料 / 待确认 / 设置打开后的左滑面板（拖它的右边框）。
// 折叠态（AI 收成 30px 窄条）与窄屏堆叠（≤980px）下不启用拖拽；AI 面板宽度上限
// 再受窗口 60% 与中间星图最小宽度约束，侧面板受星图区宽度约束。
const LAYOUT_STORAGE_KEY = 'wiki-brain:layout';
const RAIL_WIDTH = 56;
const AI_MIN = 320;
const AI_MAX = 720;
const AI_DEFAULT = 384;
const AI_DEFAULT_NARROW = 330;
const SIDE_MIN = 260;
const SIDE_DEFAULT = 372;
const SIDE_STORED_MAX = 4000;
const SIDE_MARGIN = 24;
const STAGE_MIN = 480;
const STACKED_MEDIA = '(max-width: 980px)';
const AI_NARROW_MEDIA = '(max-width: 1240px)';
const RESIZE_STEP = 8;

export function createShell({
  onNav,
  onLegend,
  onTool,
  onNodeFocus,
  onNodeActivate,
  onAlert,
  onRetry,
  onDemo,
  onScheme,
  onSchemeNew,
  onSchemeDelete,
  bus,
} = {}) {
  const els = {
    boot: document.getElementById('boot'),
    app: document.getElementById('app'),
    unauthorized: document.getElementById('unauthorized'),
    fatal: document.getElementById('fatal'),
    fatalMsg: document.getElementById('fatal-msg'),
    retry: document.getElementById('retry'),
    demoLink: document.getElementById('demo-link'),
    kbTitle: document.getElementById('kb-title'),
    hudStats: document.getElementById('hud-stats'),
    notices: document.getElementById('notices'),
    legend: document.getElementById('legend'),
    a11yList: document.getElementById('a11y-node-list'),
    graphStatus: document.getElementById('graph-status'),
    sidePanel: document.getElementById('side-panel'),
    sideTitle: document.getElementById('side-title'),
    sideClose: document.getElementById('side-close'),
    railBadge: document.getElementById('rail-badge'),
    alert: document.getElementById('dock-alert'),
    alertText: document.getElementById('alert-text'),
    stage: document.querySelector('.stage'),
    ai: document.getElementById('ask-panel'),
    resizeAi: document.getElementById('resize-ai'),
    resizeSide: document.getElementById('resize-side'),
    /** 配色方案上拉菜单（触发器是 els.tools.palette） */
    paletteMenu: document.getElementById('palette-menu'),
    paletteMenuList: document.getElementById('palette-menu-list'),
    paletteNew: document.querySelector('[data-palette-new]'),
    panels: {
      import: document.getElementById('panel-import'),
      review: document.getElementById('panel-review'),
      settings: document.getElementById('panel-settings'),
    },
    railButtons: [...document.querySelectorAll('.rail-btn')],
    tools: {
      rotate: document.querySelector('[data-act="rotate"]'),
      reset: document.querySelector('[data-act="reset"]'),
      labels: document.querySelector('[data-act="labels"]'),
      links: document.querySelector('[data-act="links"]'),
      palette: document.querySelector('[data-act="palette"]'),
      paletteLab: document.querySelector('[data-act="palette-lab"]'),
      dim3: document.querySelector('[data-dim="3"]'),
      dim2: document.querySelector('[data-dim="2"]'),
    },
  };

  let navName = 'graph';
  let graphNodes = [];
  let lastStatus = null;
  let graphByLamp = null;
  /** 当前配色方案 id（内置 a/b/c 或自建 d~z；图例圆点与工具栏按钮共用，由 main.js 通过 setPalette 同步） */
  let palette = DEFAULT_PALETTE;

  // ── 面板宽度拖拽 ──────────────────────────────────────────────────────
  /** 用户明确设置过的宽度；缺字段 = 跟随 CSS 默认值（窄屏 AI 330 / 正常 384，侧面板 372）。 */
  const layoutWidths = readLayoutWidths();
  /** @type {{ kind:'ai'|'side', pointerId:number|undefined, startX:number, startWidth:number, handle:HTMLElement }|null} */
  let resizing = null;

  function readLayoutWidths() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LAYOUT_STORAGE_KEY) || 'null');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      /** @type {{ ai?: number, side?: number }} */
      const out = {};
      for (const [key, min, max] of [
        ['ai', AI_MIN, AI_MAX],
        ['side', SIDE_MIN, SIDE_STORED_MAX],
      ]) {
        const value = Number(parsed[key]);
        if (Number.isFinite(value) && value > 0) out[key] = Math.min(max, Math.max(min, Math.round(value)));
      }
      return out;
    } catch {
      return {};
    }
  }

  function persistLayoutWidths() {
    try {
      const payload = {};
      if (layoutWidths.ai != null) payload.ai = layoutWidths.ai;
      if (layoutWidths.side != null) payload.side = layoutWidths.side;
      if (Object.keys(payload).length === 0) localStorage.removeItem(LAYOUT_STORAGE_KEY);
      else localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      /* 隐私模式下存不了，拖拽仍然生效。 */
    }
  }

  function mediaMatches(query) {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  }

  function viewportWidth() {
    return Math.max(320, Number(document.documentElement?.clientWidth || window.innerWidth) || 1280);
  }

  function defaultAiWidth() {
    return mediaMatches(AI_NARROW_MEDIA) ? AI_DEFAULT_NARROW : AI_DEFAULT;
  }

  function aiCollapsed() {
    return document.body.classList.contains('ai-collapsed');
  }

  function currentWidth(kind) {
    const node = kind === 'side' ? els.sidePanel : els.ai;
    const rect = node?.getBoundingClientRect?.();
    if (rect && rect.width > 0) return Math.round(rect.width);
    return kind === 'side' ? SIDE_DEFAULT : defaultAiWidth();
  }

  /** AI 面板在当前窗口下的最大宽度：不超过自身上限、窗口 60%，并给星图留出 STAGE_MIN。 */
  function maxAiWidth() {
    const vw = viewportWidth();
    const byViewport = Math.min(AI_MAX, Math.max(AI_MIN, Math.floor(vw * 0.6)));
    return Math.max(AI_MIN, Math.min(byViewport, vw - RAIL_WIDTH - STAGE_MIN));
  }

  /**
   * 当前窗口下最终生效的宽度：AI 夹到范围并给星图留出 STAGE_MIN；
   * 侧面板宽度受星图区宽度（减去右侧 24px 余量）约束。
   */
  function targetWidths() {
    let ai = layoutWidths.ai ?? defaultAiWidth();
    ai = Math.min(AI_MAX, Math.max(AI_MIN, Math.round(ai)));
    ai = Math.min(ai, maxAiWidth());
    const vw = viewportWidth();
    const stageWidth = mediaMatches(STACKED_MEDIA)
      ? vw
      : Math.max(0, vw - RAIL_WIDTH - (aiCollapsed() ? 30 : ai));
    const sideMax = Math.max(SIDE_MIN, Math.floor(stageWidth - SIDE_MARGIN));
    const side = Math.min(sideMax, Math.max(SIDE_MIN, Math.round(layoutWidths.side ?? SIDE_DEFAULT)));
    return { ai, side, sideMax };
  }

  function updateResizeAria(target) {
    if (els.resizeAi) {
      els.resizeAi.setAttribute('aria-valuemin', String(AI_MIN));
      els.resizeAi.setAttribute('aria-valuemax', String(AI_MAX));
      els.resizeAi.setAttribute('aria-valuenow', String(target.ai));
      els.resizeAi.setAttribute('aria-valuetext', `${target.ai} 像素`);
    }
    if (els.resizeSide) {
      els.resizeSide.setAttribute('aria-valuemin', String(SIDE_MIN));
      els.resizeSide.setAttribute('aria-valuemax', String(target.sideMax));
      els.resizeSide.setAttribute('aria-valuenow', String(target.side));
      els.resizeSide.setAttribute('aria-valuetext', `${target.side} 像素`);
    }
  }

  /** 应用存下来的宽度（只在用户设置过的面板上写 CSS 变量，其余继续跟随 CSS/媒体查询）。 */
  function applyLayoutWidths() {
    const target = targetWidths();
    const style = document.documentElement?.style;
    if (style) {
      if (layoutWidths.ai != null) style.setProperty('--ai-w', `${target.ai}px`);
      else style.removeProperty('--ai-w');
      if (layoutWidths.side != null) style.setProperty('--side-w', `${target.side}px`);
      else style.removeProperty('--side-w');
    }
    updateResizeAria(target);
  }

  /** 设置一栏宽度（即时生效，可选落盘）。 */
  function setLayoutWidth(kind, value, { persist = false } = {}) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return;
    if (kind === 'side') {
      const max = targetWidths().sideMax;
      layoutWidths.side = Math.min(max, Math.max(SIDE_MIN, Math.round(numeric)));
    } else {
      layoutWidths.ai = Math.min(maxAiWidth(), Math.max(AI_MIN, Math.round(numeric)));
    }
    applyLayoutWidths();
    if (persist) persistLayoutWidths();
  }

  function resetLayoutWidth(kind) {
    delete layoutWidths[kind];
    applyLayoutWidths();
    persistLayoutWidths();
  }

  function beginResize(kind, event) {
    if (event.button !== undefined && event.button !== 0) return;
    if (mediaMatches(STACKED_MEDIA)) return;
    if (kind === 'ai' && aiCollapsed()) return;
    if (kind === 'side' && (!els.sidePanel || els.sidePanel.hidden || !els.sidePanel.classList.contains('is-open'))) return;
    const handle = kind === 'side' ? els.resizeSide : els.resizeAi;
    if (!handle) return;
    resizing = {
      kind,
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: currentWidth(kind),
      handle,
    };
    document.body.classList.add('is-resizing');
    handle.classList.add('is-dragging');
    try {
      handle.setPointerCapture?.(event.pointerId);
    } catch {
      /* 某些输入设备不支持 pointer capture */
    }
    try {
      handle.focus?.({ preventScroll: true });
    } catch {
      /* 忽略焦点失败 */
    }
  }

  function moveResize(event) {
    if (!resizing) return;
    if (
      resizing.pointerId !== undefined &&
      event.pointerId !== undefined &&
      event.pointerId !== resizing.pointerId
    ) {
      return;
    }
    const delta = event.clientX - resizing.startX;
    const next = resizing.kind === 'side' ? resizing.startWidth + delta : resizing.startWidth - delta;
    setLayoutWidth(resizing.kind, next);
    if (event.cancelable) event.preventDefault();
  }

  function endResize(event) {
    if (!resizing) return;
    if (
      event &&
      resizing.pointerId !== undefined &&
      event.pointerId !== undefined &&
      event.pointerId !== resizing.pointerId
    ) {
      return;
    }
    const { handle, pointerId } = resizing;
    resizing = null;
    document.body.classList.remove('is-resizing');
    handle.classList.remove('is-dragging');
    try {
      handle.releasePointerCapture?.(pointerId);
    } catch {
      /* 已经释放 */
    }
    persistLayoutWidths();
  }

  function wireResizeHandle(kind, handle) {
    if (!handle) return;
    handle.addEventListener('pointerdown', (event) => beginResize(kind, event));
    handle.addEventListener('dblclick', (event) => {
      if (mediaMatches(STACKED_MEDIA)) return;
      event.preventDefault();
      resetLayoutWidth(kind);
    });
    handle.addEventListener('keydown', (event) => {
      if (mediaMatches(STACKED_MEDIA)) return;
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const current = currentWidth(kind);
      const min = kind === 'side' ? SIDE_MIN : AI_MIN;
      const max = kind === 'side' ? targetWidths().sideMax : maxAiWidth();
      let next;
      if (event.key === 'Home') next = min;
      else if (event.key === 'End') next = max;
      else if (kind === 'side') next = current + (event.key === 'ArrowRight' ? RESIZE_STEP : -RESIZE_STEP);
      else next = current + (event.key === 'ArrowLeft' ? RESIZE_STEP : -RESIZE_STEP);
      setLayoutWidth(kind, next, { persist: true });
    });
  }

  wireResizeHandle('ai', els.resizeAi);
  wireResizeHandle('side', els.resizeSide);
  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', moveResize);
    window.addEventListener('pointerup', endResize);
    window.addEventListener('pointercancel', endResize);
    window.addEventListener('blur', () => endResize());
    window.addEventListener('resize', () => applyLayoutWidths());
    if (typeof ResizeObserver === 'function' && els.stage) {
      new ResizeObserver(() => applyLayoutWidths()).observe(els.stage);
    }
  }
  applyLayoutWidths();

  function setPressed(button, pressed) {
    if (button) button.setAttribute('aria-pressed', String(Boolean(pressed)));
  }

  /**
   * 顶部「待复核」的数值：优先 `/status.counts.byLamp.yellow`（与图例同口径），
   * 没有就取 `graph.stats.byLamp.yellow`，都没有才回落到 `counts.unverified`。
   * 不能直接用 `counts.unverified`：真宿主的 stats.unverified 按 tier 统计，含红灯页。
   * @param {Record<string, any>} counts
   * @returns {number}
   */
  function forReviewCount(counts) {
    const fromCounts = counts?.byLamp?.yellow;
    if (Number.isFinite(fromCounts)) return fromCounts;
    const fromGraph = graphByLamp?.yellow;
    if (Number.isFinite(fromGraph)) return fromGraph;
    return counts?.unverified ?? 0;
  }

  /** 状态条上的「待复核」数字与口径说明。 */
  function paintForReviewCount() {
    const dd = els.hudStats.querySelector('dd[data-stat="unverified"]');
    if (!dd) return;
    const value = String(forReviewCount(lastStatus?.counts || {}));
    dd.textContent = value;
    dd.setAttribute('aria-label', `待复核 ${value}：${FOR_REVIEW_HINT}`);
    const stat = dd.closest('.stat');
    if (stat) stat.title = FOR_REVIEW_HINT;
  }

  /** 图里现算的类型清单（顺序 Case→Concept→Entity→Procedure→Overview→Source）。 */
  function typesOf() {
    return summarizeTypes(graphNodes, palette);
  }

  /**
   * 顶部「类型」的数值 = 图里不同类型个数。
   * `/status.counts` 已经不再带 domains/types，所以优先从图节点现算；图还没到时回落 counts.types。
   */
  function typeCount() {
    if (graphNodes.length) return typesOf().length;
    const fromCounts = lastStatus?.counts?.types;
    return Number.isFinite(fromCounts) ? fromCounts : 0;
  }

  /** 状态条上的「类型」数字（与图例同源，renderGraph 时再刷一次）。 */
  function paintTypeCount() {
    const dd = els.hudStats.querySelector('dd[data-stat="types"]');
    if (!dd) return;
    const value = String(typeCount());
    dd.textContent = value;
    dd.setAttribute('aria-label', `类型 ${value}：星图按页面类型分区上色`);
    const stat = dd.closest('.stat');
    if (stat) stat.title = '按页面类型上色；点底部图例可只看某一类';
  }

  function ready() {
    // 首次渲染时 #app 还是 hidden，图例 chip 量不到真实宽度；布局完成后再排一次。
    requestAnimationFrame(() => {
      balanceLegend();
      applyLayoutWidths();
    });
    els.boot.hidden = true;
    els.unauthorized.hidden = true;
    els.fatal.hidden = true;
    els.app.hidden = false;
  }

  function showUnauthorized() {
    els.boot.hidden = true;
    els.app.hidden = true;
    els.fatal.hidden = true;
    els.unauthorized.hidden = false;
    els.demoLink?.focus?.({ preventScroll: true });
  }

  function showFatal(error) {
    els.boot.hidden = true;
    els.app.hidden = true;
    els.unauthorized.hidden = true;
    els.fatalMsg.textContent = error?.message || String(error || '未知错误');
    els.fatal.hidden = false;
  }

  function renderStatus(status) {
    lastStatus = status || null;
    const counts = status?.counts || {};
    const kb = status?.kb || {};
    if (els.kbTitle) {
      els.kbTitle.textContent = `${kb.title || kb.name || '知识库'}${status?.demo ? ' · 演示数据' : ''}`;
    }
    els.hudStats.replaceChildren();
    for (const [key, label, className] of STAT_DEFS) {
      const stat = el('div', className ? `stat ${className}` : 'stat');
      const dt = el('dt', null, label);
      const value = String(key === 'unverified' ? forReviewCount(counts) : key === 'types' ? typeCount() : (counts[key] ?? 0));
      const dd = el('dd', null, value);
      dd.dataset.stat = key;
      if (key === 'edges') {
        dd.title = EDGES_HINT;
        dd.setAttribute('aria-label', `连线 ${value}：${EDGES_HINT}`);
      }
      stat.append(dt, dd);
      els.hudStats.append(stat);
    }
    // 「待复核」可能还要等 graph.stats.byLamp、「类型」要等图节点（见 renderGraph），这里统一再填一次口径。
    paintForReviewCount();
    paintTypeCount();
    renderNotices(status);
    renderBadge(counts);
  }

  /**
   * 左侧「待确认」角标 = 待复核（与顶部 / 图例同口径，不含红灯）+ 已过期 + 有矛盾。
   * 不能直接用 `counts.unverified`：真宿主按信任层级统计，会把有矛盾的页面也算进去，
   * 于是角标比顶部数字大 2，看起来又像两个口径。
   * @param {Record<string, any>} counts
   */
  function renderNeedAttention(counts) {
    return forReviewCount(counts) + (counts?.stale ?? 0) + (counts?.conflicts ?? 0);
  }

  function renderBadge(counts) {
    const number = renderNeedAttention(counts);
    els.railBadge.hidden = number <= 0;
    els.railBadge.textContent = String(number);
  }

  function renderNotices(status) {
    const counts = status?.counts || {};
    const messages = [];
    // 按主题去重：派生提示与 API 的 status.notices 常是同一件事的不同措辞，
    // 不能因为一长一短就重复出现在状态条里。
    const topicOf = (text) => {
      if (/轮询|监听/.test(text)) return 'watcher';
      if (/上限|规模/.test(text)) return 'scale';
      if (/手工修改|哈希/.test(text)) return 'hash';
      if (/模型|图像/.test(text)) return 'model';
      return text;
    };
    const add = (text, kind = 'warn') => {
      if (!text) return;
      const topic = topicOf(text);
      if (
        messages.some(
          (m) => m.topic === topic || m.text === text || m.text.includes(text) || text.includes(m.text),
        )
      ) {
        return;
      }
      messages.push({ text, kind, topic });
    };
    if (status?.scale?.warning) {
      add(`页面数 ${status.scale.pages} 超过建议上限 ${status.scale.limit}，星图与检索可能变慢`);
    }
    // 'off' 表示还没有可监听的库（干净安装 / 刚建库），不是“降级”，不该报警。
    if (status?.watcher && status.watcher.mode !== 'ok' && status.watcher.mode !== 'off') {
      add('目录监听已降级为轮询，文件变更最多延迟数秒');
    }
    if (counts.hashMismatch) {
      add(`${counts.hashMismatch} 页正文被手工修改，原复核已失效`);
    }
    for (const notice of status?.notices || []) add(notice);

    els.notices.replaceChildren();
    for (const message of messages) {
      const item = el('div', 'notice' + (message.kind === 'error' ? ' is-error' : ''));
      item.append(el('span', 'lamp ' + (message.kind === 'error' ? 'lamp-red' : 'lamp-yellow')));
      item.append(el('span', null, message.text));
      els.notices.append(item);
    }
    els.notices.hidden = messages.length === 0;
  }

  /**
   * 图例排版：类型 chip 按「行数尽量少、各行等长」排成网格。
   * 页面类型最多 6 种，常见宽度下一排放下；更窄的屏幕才折成 3+3。
   */
  function balanceLegend() {
    const legend = els.legend;
    const chips = [...legend.querySelectorAll('button[data-type]')];
    if (!chips.length) return;
    // 先按单行量一次自然宽度（grid 下 max-content 会撑破容器，量不准）
    legend.style.display = 'flex';
    legend.style.flexWrap = 'nowrap';
    legend.style.gridTemplateColumns = '';
    const widths = chips.map((chip) => Math.round(chip.getBoundingClientRect().width) || 72);
    const gap = 12;
    const parent = legend.parentElement?.clientWidth || legend.clientWidth || 800;
    const avail = Math.max(220, Math.min(parent * 0.56, 760));
    const rowWidth = (cols, rows) => {
      let needed = 0;
      for (let row = 0; row < rows; row += 1) {
        const slice = widths.slice(row * cols, row * cols + cols);
        if (!slice.length) continue;
        needed = Math.max(needed, slice.reduce((sum, w) => sum + w, 0) + (slice.length - 1) * gap);
      }
      return needed;
    };
    const total = widths.reduce((sum, w) => sum + w, 0) + (widths.length - 1) * gap;
    let rows = 1;
    let cols = chips.length;
    if (total > avail) {
      for (let candidateRows = 2; candidateRows <= Math.min(4, chips.length); candidateRows += 1) {
        const candidateCols = Math.ceil(chips.length / candidateRows);
        rows = candidateRows;
        cols = candidateCols;
        if (rowWidth(cols, candidateRows) <= avail) break;
      }
    }
    legend.style.display = 'grid';
    legend.style.gridAutoFlow = 'row';
    legend.style.gridTemplateColumns = `repeat(${cols}, max-content)`;
    legend.style.justifyContent = 'start';
    legend.style.width = 'max-content';
    legend.style.flex = '0 0 auto';
    legend.style.maxWidth = 'min(54%, 760px)';
    legend.dataset.layout = `${rows}x${cols}`;
  }

  function renderGraph(graph) {
    graphNodes = graph.nodes || [];
    graphByLamp = graph.stats?.byLamp || null;

    // 图例按类型 chip：只列「有页面的类型」，顺序固定，点击按类型隔离。
    els.legend.replaceChildren();
    for (const type of typesOf()) {
      const button = el('button');
      button.type = 'button';
      button.dataset.type = type.id;
      button.setAttribute('aria-pressed', 'false');
      button.title = `只看「${type.name}」类型，再点一次取消`;
      const dot = el('span', 'dot');
      dot.style.background = type.color;
      button.append(dot, document.createTextNode(type.name));
      button.addEventListener('click', () => onLegend?.(type.id));
      els.legend.append(button);
    }
    balanceLegend();

    renderA11yList(graph.nodes || []);
    renderAlert(graph);
    // graph 可能比 status 更早/更晚到：拿到 stats.byLamp 与节点后重填「待复核」「类型」与「待确认」角标。
    paintTypeCount();
    if (lastStatus) {
      paintForReviewCount();
      renderBadge(lastStatus?.counts || {});
    }
  }

  function renderA11yList(nodes) {
    els.a11yList.replaceChildren();
    nodes.forEach((node, index) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.id = 'a11y-node-' + index;
      button.dataset.nodeId = node.id;
      const lamp = node.lamp === 'green' ? '已复核' : node.lamp === 'red' ? '有矛盾' : node.label || '待复核';
      button.textContent = `${node.title}（${TYPE_LABELS[node.type] || node.type}，${lamp}）`;
      button.title = node.id;
      button.addEventListener('focus', () => onNodeFocus?.(node.id, 'a11y-list'));
      button.addEventListener('click', () => onNodeActivate?.(node.id, 'a11y-list'));
      li.append(button);
      els.a11yList.append(li);
    });
  }

  function setActiveNode(id) {
    const index = graphNodes.findIndex((node) => node.id === id);
    for (const button of els.a11yList.querySelectorAll('button')) {
      const active = button.dataset.nodeId === id;
      if (active) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    if (index >= 0) {
      const button = document.getElementById('a11y-node-' + index);
      const graph = document.getElementById('graph');
      if (button) graph.setAttribute('aria-activedescendant', button.id);
    }
  }

  function announce(text) {
    if (els.graphStatus) els.graphStatus.textContent = text;
  }

  /** 底部 toast：页面操作的结果 / API 错误（`error.message`）。 */
  function toastLayer() {
    let layer = document.getElementById('toast-layer');
    if (!layer) {
      layer = el('div', 'toast-layer');
      layer.id = 'toast-layer';
      layer.setAttribute('role', 'status');
      layer.setAttribute('aria-live', 'polite');
      (document.querySelector('.stage') || document.body).append(layer);
    }
    return layer;
  }

  function toast(message, kind = 'info') {
    if (!message) return;
    const layer = toastLayer();
    const item = el('div', `toast is-${kind}`);
    const lamp = kind === 'bad' ? 'lamp-red' : kind === 'ok' ? 'lamp-green' : 'lamp-yellow';
    item.append(el('span', `lamp ${lamp}`));
    item.append(el('span', 'toast-text', String(message)));
    layer.append(item);
    while (layer.children.length > 3) layer.firstElementChild?.remove();
    setTimeout(() => {
      item.classList.add('is-out');
      setTimeout(() => item.remove(), 260);
    }, 3600);
  }

  function renderAlert(graph) {
    const conflicts = (graph.nodes || []).filter((node) => node.lamp === 'red');
    if (!conflicts.length) {
      els.alert.hidden = true;
      return;
    }
    const topic = conflicts[0].reason || conflicts[0].title;
    els.alertText.textContent = `${conflicts.length} 处矛盾待确认 · ${topic}`;
    els.alert.hidden = false;
  }

  function setLegendState(isolated) {
    for (const button of els.legend.querySelectorAll('button[data-type]')) {
      const active = button.dataset.type === isolated;
      button.classList.toggle('is-on', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  /**
   * 配色方案同步：图例圆点换成当前方案（基准 + 已保存改动 + 草稿预览）的颜色，
   * 工具栏配色按钮的文案 / data-palette 同步；菜单开着时把当前行的高亮一起刷新。
   * 只改颜色、不重建按钮，避免打断正在进行的点击或焦点。
   * @param {string} scheme 方案 id（内置 a/b/c 或自建 d~z）
   * @returns {string} 生效后的方案 id
   */
  function setPalette(scheme) {
    palette = isPalette(scheme) ? scheme : DEFAULT_PALETTE;
    for (const button of els.legend.querySelectorAll('button[data-type]')) {
      const dot = button.querySelector('.dot');
      if (dot) dot.style.background = typeColor(button.dataset.type, palette);
    }
    paintPaletteTool();
    if (isPaletteMenuOpen()) renderPaletteMenu();
    return palette;
  }

  /**
   * 工具栏的配色按钮 = 方案菜单的触发器（点击由 main.js 交给 togglePaletteMenu）。
   * 按钮上永远显示**当前方案名**（「配色 A」「配色 D」…），不再用 aria-pressed 表达"选中哪个"
   * （那样只有 B/C 高亮、A 不高亮，是上一版的 bug）；菜单项用 aria-checked + .is-active 表示当前方案。
   */
  function paintPaletteTool() {
    const button = els.tools.palette;
    if (!button) return;
    const label = schemeLabel(palette);
    const hint = `切换配色方案（当前：${label}）`;
    button.removeAttribute('aria-pressed');
    button.dataset.palette = palette;
    button.title = hint;
    button.setAttribute('aria-label', hint);
    const text = button.querySelector('.tool-palette-label');
    if (text) text.textContent = label;
  }

  /** 调色盘浮层开关状态：按钮的 aria-expanded / is-on 跟着变（浮层本身由 palette-lab.js 管）。 */
  function setLabState(open) {
    const button = els.tools.paletteLab;
    if (!button) return;
    const expanded = Boolean(open);
    button.setAttribute('aria-expanded', String(expanded));
    button.classList.toggle('is-on', expanded);
  }

  // ── 配色方案上拉菜单 ──
  // 结构：顶部「＋ 新建配色方案」+ 每套方案一行（6 个类型小色块 + 名称 + 当前打勾；自建方案可删）。
  // 打开/关闭由 main.js 的 handleTool('palette') 调 togglePaletteMenu()；菜单项点击回调到 main。

  let paletteMenuOpen = false;
  let menuKeyHandler = null;
  let menuPointerHandler = null;

  /** 重画菜单内容（打开时、切方案后、新建/删除后都要刷新）。 */
  function renderPaletteMenu() {
    if (!els.paletteMenuList) return;
    els.paletteMenuList.replaceChildren();
    for (const scheme of listSchemes()) {
      const active = scheme.id === palette;
      const row = el('div', active ? 'menu-row is-active' : 'menu-row');
      row.dataset.scheme = scheme.id;

      const pick = el('button', 'menu-pick');
      pick.type = 'button';
      pick.dataset.schemePick = scheme.id;
      pick.setAttribute('role', 'menuitemradio');
      pick.setAttribute('aria-checked', String(active));
      pick.setAttribute('aria-label', `${scheme.label}${active ? '（当前配色）' : ''}`);
      pick.title = scheme.label;

      const swatches = el('span', 'menu-swatches');
      swatches.setAttribute('aria-hidden', 'true');
      for (const type of TYPE_ORDER) {
        const dot = el('i', 'menu-swatch');
        dot.style.background = scheme.color[type] || '#000000';
        swatches.append(dot);
      }
      pick.append(swatches, el('span', 'menu-name', scheme.label));
      if (active) {
        const check = el('span', 'menu-check', '✓');
        check.setAttribute('aria-hidden', 'true');
        pick.append(check);
      }
      pick.addEventListener('click', () => {
        closePaletteMenu();
        onScheme?.(scheme.id);
      });
      row.append(pick);

      if (!scheme.builtin) {
        const remove = el('button', 'menu-del', '×');
        remove.type = 'button';
        remove.dataset.schemeDelete = scheme.id;
        remove.setAttribute('aria-label', `删除${scheme.label}`);
        remove.title = `删除${scheme.label}`;
        remove.addEventListener('click', (event) => {
          event.stopPropagation();
          onSchemeDelete?.(scheme.id);
        });
        row.append(remove);
      }
      els.paletteMenuList.append(row);
    }
  }

  /** 把菜单摆到配色按钮正上方（右对齐、间距 8px，贴边时夹住不越界）。 */
  function positionPaletteMenu() {
    const menu = els.paletteMenu;
    const button = els.tools.palette;
    if (!menu || !button) return;
    const rect = button.getBoundingClientRect();
    const width = menu.offsetWidth || 232;
    const gap = 8;
    const left = Math.max(gap, Math.min(rect.left, window.innerWidth - width - gap));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.right = 'auto';
    menu.style.top = 'auto';
    menu.style.bottom = `${Math.round(Math.max(gap, window.innerHeight - rect.top + gap))}px`;
  }

  function onWindowResize() {
    if (paletteMenuOpen) positionPaletteMenu();
  }

  function setMenuState(open) {
    const expanded = Boolean(open);
    paletteMenuOpen = expanded;
    const button = els.tools.palette;
    if (button) {
      button.setAttribute('aria-expanded', String(expanded));
      button.classList.toggle('is-on', expanded);
    }
    if (els.paletteMenu) {
      if (expanded) {
        els.paletteMenu.hidden = false;
        positionPaletteMenu();
        requestAnimationFrame(() => {
          positionPaletteMenu();
          els.paletteMenu?.classList.add('is-open');
        });
      } else {
        els.paletteMenu.classList.remove('is-open');
        els.paletteMenu.hidden = true;
      }
    }
  }

  function isPaletteMenuOpen() {
    return paletteMenuOpen;
  }

  function closePaletteMenu() {
    if (!paletteMenuOpen) return;
    setMenuState(false);
    if (menuKeyHandler) document.removeEventListener('keydown', menuKeyHandler, true);
    if (menuPointerHandler) document.removeEventListener('pointerdown', menuPointerHandler, true);
    window.removeEventListener('resize', onWindowResize);
    menuKeyHandler = null;
    menuPointerHandler = null;
  }

  function openPaletteMenu() {
    if (paletteMenuOpen) return;
    renderPaletteMenu();
    setMenuState(true);
    menuKeyHandler = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closePaletteMenu();
      }
    };
    menuPointerHandler = (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (els.paletteMenu?.contains(target)) return;
      // 触发器按钮自己负责 toggle，别在这里先关一次
      if (target.closest('[data-act="palette"]')) return;
      closePaletteMenu();
    };
    document.addEventListener('keydown', menuKeyHandler, true);
    document.addEventListener('pointerdown', menuPointerHandler, true);
    window.addEventListener('resize', onWindowResize);
  }

  /**
   * 点击工具栏配色按钮：开关菜单。
   * @returns {boolean} 打开后是否为「打开」状态
   */
  function togglePaletteMenu() {
    if (paletteMenuOpen) closePaletteMenu();
    else openPaletteMenu();
    return paletteMenuOpen;
  }

  function setToolState({ rotate, labels, links, dim, palette: scheme, labOpen }) {
    if (rotate != null) setPressed(els.tools.rotate, rotate);
    if (labels != null) setPressed(els.tools.labels, labels);
    if (links != null) setPressed(els.tools.links, links);
    if (scheme != null) setPalette(scheme);
    if (labOpen != null) setLabState(labOpen);
    if (dim != null) {
      setPressed(els.tools.dim3, dim === 3);
      setPressed(els.tools.dim2, dim === 2);
      els.tools.rotate.disabled = dim === 2;
    }
  }

  function setNav(name) {
    navName = name;
    for (const button of els.railButtons) {
      const active = button.dataset.nav === name;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    const open = name !== 'graph';
    if (open) {
      els.sideTitle.textContent = NAV_TITLES[name] || '';
      for (const [key, panel] of Object.entries(els.panels)) panel.hidden = key !== name;
      els.sidePanel.hidden = false;
      requestAnimationFrame(() => els.sidePanel.classList.add('is-open'));
      els.sideClose.focus({ preventScroll: true });
    } else {
      els.sidePanel.classList.remove('is-open');
      setTimeout(() => {
        if (navName === 'graph') els.sidePanel.hidden = true;
      }, 170);
    }
    onNav?.(name, open);
    bus?.emit('nav', { name, open });
  }

  function isNavOpen() {
    return navName !== 'graph';
  }

  function closeNav() {
    if (navName !== 'graph') setNav('graph');
  }

  els.railButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const name = button.dataset.nav;
      if (name === navName && name !== 'graph') setNav('graph');
      else setNav(name);
    });
  });
  els.sideClose.addEventListener('click', () => setNav('graph'));
  els.tools.rotate.addEventListener('click', () => onTool?.('rotate'));
  els.tools.reset.addEventListener('click', () => onTool?.('reset'));
  els.tools.labels.addEventListener('click', () => onTool?.('labels'));
  els.tools.links.addEventListener('click', () => onTool?.('links'));
  els.tools.palette?.addEventListener('click', () => onTool?.('palette'));
  els.tools.paletteLab?.addEventListener('click', () => onTool?.('palette-lab'));
  els.paletteNew?.addEventListener('click', () => onSchemeNew?.());
  els.tools.dim3.addEventListener('click', () => onTool?.('dim', 3));
  els.tools.dim2.addEventListener('click', () => onTool?.('dim', 2));
  els.alert.addEventListener('click', () => onAlert?.());
  els.retry.addEventListener('click', () => onRetry?.());
  els.demoLink?.addEventListener('click', (event) => {
    if (onDemo) {
      event.preventDefault();
      onDemo();
    }
  });

  // 首屏就把按钮文案 / aria 按当前方案画对（main.js 之后会用真实方案再同步一次）。
  paintPaletteTool();
  setLabState(false);
  setMenuState(false);

  return {
    ready,
    showUnauthorized,
    showFatal,
    renderStatus,
    renderGraph,
    renderNotices,
    setLegendState,
    setToolState,
    setPalette,
    setLabState,
    /** 方案菜单：main.js 负责何时开关（与调色盘互斥），shell 负责 DOM 与渲染。 */
    openPaletteMenu,
    closePaletteMenu,
    togglePaletteMenu,
    renderPaletteMenu,
    get paletteMenuOpen() {
      return paletteMenuOpen;
    },
    setNav,
    closeNav,
    isNavOpen,
    setActiveNode,
    announce,
    toast,
    /** 类型 id → { id, name, color, count }（main.js 的 announce / 调试用）。 */
    typeOf: (id) => typesOf().find((type) => type.id === id),
    typesOf,
    get nav() {
      return navName;
    },
    /** 面板布局状态（e2e / 调试用；正常入口是拖拽把手与键盘）。 */
    get layout() {
      const target = targetWidths();
      return {
        ai: currentWidth('ai'),
        side: currentWidth('side'),
        target,
        stored: { ...layoutWidths },
        aiMin: AI_MIN,
        aiMax: AI_MAX,
        sideMin: SIDE_MIN,
        sideMax: target.sideMax,
        stageMin: STAGE_MIN,
        dragging: resizing ? resizing.kind : null,
        stacked: mediaMatches(STACKED_MEDIA),
        collapsed: document.body.classList.contains('ai-collapsed'),
      };
    },
    get nodes() {
      return graphNodes;
    },
    get palette() {
      return palette;
    },
    get elements() {
      return els;
    },
  };
}
