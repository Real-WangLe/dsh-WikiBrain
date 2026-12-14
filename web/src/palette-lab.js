// 调色盘（配色微调浮层）：把当前方案的 8 个颜色（6 类型 + 矛盾 + 选中）摊开，
// 原生 `<input type="color">` 现场改。
//
// 语义（用户拍板）：**草稿 + 保存**。
//   · 拖动 = 改草稿 → 立刻预览（球 / 图例 / 矛盾 / 选中），但**不落盘**；
//   · 底部「保存并替换方案」才写进方案表（内置方案存进 builtins[id]，自建方案整条替换）；
//   · 内置方案额外有「恢复默认」（回到代码基准），自建方案没有；
//   · 「取消修改」把草稿回滚到上次保存值；
//   · 有未保存修改时关面板（Esc / 点外部 / ×）→ 回滚 + toast「已撤销未保存的修改」。
//
// 数据与校验在 util.js（唯一数据源）：草稿预览走 setPreview()，保存走 saveScheme()。
// 生效链路（节点颜色缓冲 / 矛盾环 / 选中环 / CSS 变量 / 图例）由 main.js 的 applyPalette(force) 负责。
//
// 注意：拖原生取色器时 `input` 每秒能触发十几次，所以 `sync()` **只改文字与 input.value，
// 绝不重建行 DOM**，否则拖动手柄会被换掉。

import {
  el,
  TYPE_LABELS,
  TYPE_ORDER,
  SCHEME_FIELDS,
  savedPalette,
  effectivePalette,
  baseFieldColor,
  schemeLabel,
  isBuiltinScheme,
  isSchemeDirty,
  saveScheme,
  resetBuiltinScheme,
  setPreview,
  clearPreview,
  normalizeHex,
} from './util.js';

/** 对比度阈值（设计文档 §8.6）：类型色/状态色对底色 ≥4.3 → 否则数字标黄（只提示，不拦截）。 */
const LOW_CONTRAST = 4.3;

/** 面板里所有颜色都按这个底色算对比度（= 星图背景，styles.css 的 --bg）。 */
const BASE_BG = '#060A10';

/** 8 行：6 个页面类型（顺序同图例）+ 矛盾 + 选中。 */
const ROW_DEFS = [
  ...TYPE_ORDER.map((field) => ({ field, name: TYPE_LABELS[field] || field, kind: 'type' })),
  { field: 'conflict', name: '矛盾', kind: 'status' },
  { field: 'selection', name: '选中', kind: 'status' },
];

// ───────────────────────── 颜色数学（§8.2 的 OKLCH / §8.6 的对比度） ─────────────────────────

function hexToRgb(hex) {
  const value = normalizeHex(hex) || '#000000';
  const raw = value.slice(1);
  return {
    r: parseInt(raw.slice(0, 2), 16),
    g: parseInt(raw.slice(2, 4), 16),
    b: parseInt(raw.slice(4, 6), 16),
  };
}

function toLinear(channel) {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/** 两个颜色之间的 WCAG 对比度（1~21）。 */
export function contrastRatio(a, b = BASE_BG) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const high = Math.max(la, lb);
  const low = Math.min(la, lb);
  return (high + 0.05) / (low + 0.05);
}

/**
 * sRGB → OKLCH（设计文档 §8.2 的第二行小字；纯展示用，色相会与设计稿差零点几度）。
 * @param {string} hex
 * @returns {{L:number, C:number, h:number}}
 */
export function oklch(hex) {
  const { r, g, b } = hexToRgb(hex);
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  let h = (Math.atan2(B, A) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { L, C, h };
}

/** `.844` 这种写法（设计稿的排版：去掉前导 0）。 */
function trimDecimal(value, digits = 3) {
  const text = value.toFixed(digits);
  return text.startsWith('0.') ? text.slice(1) : text;
}

/**
 * @param {Object} opts
 * @param {() => string} opts.getScheme 当前方案 id
 * @param {() => void} opts.onChange 草稿/保存/取消之后 → main.js 重新上色（只重算颜色）
 * @param {(open:boolean) => void} [opts.onOpenChange] 开关状态变化（工具栏按钮的 aria-expanded）
 * @param {(scheme:string) => void} [opts.onSchemeSaved] 保存 / 恢复默认后刷新方案菜单里的色块
 * @param {(text:string, kind?:string) => void} [opts.notify] 底部 toast
 */
export function createPaletteLab({ getScheme, onChange, onOpenChange, onSchemeSaved, notify } = {}) {
  const host = document.getElementById('palette-lab');
  if (!host) {
    // 页面没挂载点（例如旧 HTML）：给一个空实现，别让入口按钮崩掉。
    return {
      open() {},
      close() {},
      toggle() {},
      sync() {},
      get isOpen() {
        return false;
      },
      get element() {
        return null;
      },
    };
  }

  let open = false;
  let built = false;
  /** @type {Map<string, {row: HTMLElement, input: HTMLInputElement, hex: HTMLElement, contrast: HTMLElement, oklch: HTMLElement}>} */
  const rows = new Map();
  let schemeLabelEl = null;
  let statusEl = null;
  let saveBtn = null;
  let restoreBtn = null;
  let cancelBtn = null;
  let copyOut = null;
  /** 草稿：打开面板时从「已保存值」拷一份，编辑只改它（预览用），保存才落盘。 */
  let draft = null;
  /** 草稿属于哪个方案（切方案时据此重开草稿）。 */
  let draftScheme = null;

  const scheme = () => {
    const value = getScheme?.();
    return typeof value === 'string' && value ? value : 'a';
  };

  const cloneDraft = (palette) => ({
    color: { ...palette.color },
    conflict: palette.conflict,
    selection: palette.selection,
  });

  /** 草稿 → 面板（用于预览）；只有 8 个字段齐全才推。 */
  function pushPreview() {
    if (!draft || !draftScheme) return;
    if (setPreview(draftScheme, draft)) onChange?.();
  }

  function build() {
    if (built) return;
    built = true;
    host.replaceChildren();

    // ── 头部：标题 + 当前方案 + 关闭 ──
    const head = el('header', 'lab-head');
    const titleWrap = el('div', 'lab-title-wrap');
    titleWrap.append(el('h2', 'lab-title', '调色盘'));
    schemeLabelEl = el('span', 'lab-scheme');
    titleWrap.append(schemeLabelEl);
    head.append(titleWrap);
    const closeBtn = el('button', 'icon-btn lab-close', '×');
    closeBtn.type = 'button';
    closeBtn.dataset.labClose = 'true';
    closeBtn.setAttribute('aria-label', '关闭调色盘');
    closeBtn.addEventListener('click', () => closeLab());
    head.append(closeBtn);
    host.append(head);

    // ── 8 行颜色 ──
    const list = el('div', 'lab-rows');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', '当前配色的 8 个颜色');
    for (const def of ROW_DEFS) {
      const row = el('div', `lab-row is-${def.kind}`);
      row.dataset.field = def.field;

      const input = document.createElement('input');
      input.type = 'color';
      input.className = 'lab-input';
      input.dataset.field = def.field;
      input.setAttribute('aria-label', `${def.name} 的颜色`);
      input.addEventListener('input', () => {
        const value = normalizeHex(input.value);
        if (!value || !draft) return;
        // 只改草稿 → 预览（不落盘）→ 面板回读（只改文字，不重建行）
        if (TYPE_ORDER.includes(def.field)) draft.color[def.field] = value;
        else draft[def.field] = value;
        pushPreview();
        sync();
      });
      row.append(input);

      const name = el('span', 'lab-name', def.name);
      row.append(name);

      const hex = el('code', 'lab-hex');
      row.append(hex);

      const contrast = el('span', 'lab-contrast');
      contrast.title = `对底色 ${BASE_BG} 的 WCAG 对比度（≥${LOW_CONTRAST} 为佳，低了只提示不拦截）`;
      row.append(contrast);

      const meta = el('span', 'lab-oklch');
      row.append(meta);

      list.append(row);
      rows.set(def.field, { row, input, hex, contrast, oklch: meta });
    }
    host.append(list);

    // ── 底部：状态 + 保存 / 恢复默认 / 取消修改 / 复制 ──
    const foot = el('footer', 'lab-foot');
    statusEl = el('span', 'lab-status');
    foot.append(statusEl);

    const actions = el('div', 'lab-actions');
    saveBtn = el('button', 'btn btn-primary lab-save', '保存方案');
    saveBtn.type = 'button';
    saveBtn.dataset.labSave = 'true';
    saveBtn.title = '把当前草稿保存成这套方案（写盘生效）';
    saveBtn.addEventListener('click', () => save());
    actions.append(saveBtn);

    restoreBtn = el('button', 'btn lab-restore', '恢复默认');
    restoreBtn.type = 'button';
    restoreBtn.dataset.labRestore = 'true';
    restoreBtn.title = '把内置方案恢复到代码里的基准配色（自建方案没有这一项）';
    restoreBtn.addEventListener('click', () => restoreDefault());
    actions.append(restoreBtn);

    cancelBtn = el('button', 'btn lab-cancel', '取消修改');
    cancelBtn.type = 'button';
    cancelBtn.dataset.labCancel = 'true';
    cancelBtn.title = '丢弃未保存的修改，回到上次保存的配色';
    cancelBtn.addEventListener('click', () => cancel());
    actions.append(cancelBtn);

    const copyBtn = el('button', 'btn lab-copy', '复制配色 JSON');
    copyBtn.type = 'button';
    copyBtn.dataset.labCopy = 'true';
    copyBtn.title = '复制当前方案（含草稿）的完整配色 JSON，可直接贴回 util.js';
    copyBtn.addEventListener('click', () => copyJson());
    actions.append(copyBtn);
    foot.append(actions);
    host.append(foot);

    // 复制失败时的兜底：可全选的 textarea（§8.7 第三级降级）
    copyOut = el('textarea', 'lab-copy-out');
    copyOut.dataset.labCopyOut = 'true';
    copyOut.setAttribute('aria-label', '配色 JSON（可全选复制）');
    copyOut.hidden = true;
    copyOut.rows = 6;
    copyOut.spellcheck = false;
    copyOut.addEventListener('focus', () => copyOut.select());
    host.append(copyOut);

    // 面板里的点击不要冒泡到 document 的「点外部关闭」
    host.addEventListener('pointerdown', (event) => event.stopPropagation());
  }

  /**
   * 面板回读：只改文字与 input.value，绝不重建行（拖取色器时行被换掉会中断操作）。
   * 显示的是**草稿**（没保存的编辑也要显示出来），并标出「未保存」状态。
   */
  function sync() {
    if (!built) return;
    const current = scheme();
    const builtin = isBuiltinScheme(current);
    const label = schemeLabel(current);
    if (schemeLabelEl) schemeLabelEl.textContent = `${label}（方案 ${current.toUpperCase()}）`;
    host.dataset.scheme = current;
    host.dataset.builtin = String(builtin);

    const saved = savedPalette(current);
    const dirty = Boolean(draft) && isSchemeDirty(current, draft);
    host.dataset.dirty = String(dirty);

    for (const def of ROW_DEFS) {
      const entry = rows.get(def.field);
      if (!entry) continue;
      const color = draft ? (TYPE_ORDER.includes(def.field) ? draft.color[def.field] : draft[def.field]) : baseFieldColor(def.field, current);
      if (normalizeHex(entry.input.value) !== color) entry.input.value = color;
      entry.hex.textContent = color;
      const ratio = contrastRatio(color);
      entry.contrast.textContent = ratio.toFixed(1);
      entry.contrast.dataset.low = String(ratio < LOW_CONTRAST);
      entry.row.classList.toggle('is-low', ratio < LOW_CONTRAST);
      const { L, C, h } = oklch(color);
      entry.oklch.textContent = `L ${trimDecimal(L)} · C ${trimDecimal(C)} · h ${Math.round(h)}°`;
      const savedColor = TYPE_ORDER.includes(def.field) ? saved.color[def.field] : saved[def.field];
      const rowDirty = color !== savedColor;
      entry.row.classList.toggle('is-dirty', rowDirty);
      // 与代码基准不同 = 这套（内置）方案被改过；自建方案没有"基准"，恒为 false
      const overridden = builtin && savedColor !== baseFieldColor(def.field, current);
      entry.row.classList.toggle('is-overridden', overridden);
      entry.row.title = rowDirty ? '改了还没保存（「保存方案」才会落盘）' : overridden ? '已保存的改动（「恢复默认」可回到基准）' : '';
    }

    if (statusEl) {
      statusEl.textContent = dirty ? '有未保存修改' : '已保存';
      statusEl.classList.toggle('is-dirty', dirty);
      statusEl.dataset.dirty = String(dirty);
    }
    if (saveBtn) saveBtn.disabled = !dirty;
    if (cancelBtn) cancelBtn.disabled = !dirty;
    if (restoreBtn) {
      // 内置才有「恢复默认」；自建方案直接不显示这一项
      restoreBtn.hidden = !builtin;
      const hasSavedChange = builtin && SCHEME_FIELDS.some((field) => {
        const savedColor = TYPE_ORDER.includes(field) ? saved.color[field] : saved[field];
        return savedColor !== baseFieldColor(field, current);
      });
      restoreBtn.disabled = !hasSavedChange && !dirty;
    }
  }

  /** 复制：完整配色 JSON（含未保存草稿；不是 diff），三级降级 clipboard → execCommand → 面板 textarea。 */
  async function copyJson() {
    const payload = draft
      ? { ...effectivePalette(scheme()), color: { ...draft.color }, conflict: draft.conflict, selection: draft.selection }
      : effectivePalette(scheme());
    const text = JSON.stringify(payload, null, 2);
    const label = payload.name || schemeLabel(scheme());
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        if (copyOut) copyOut.hidden = true;
        notify?.(`已复制「${label}」的完整配色 JSON`, 'ok');
        return;
      }
    } catch {
      // file:// 或没有剪贴板权限：继续降级
    }
    try {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.setAttribute('readonly', 'true');
      helper.style.position = 'fixed';
      helper.style.top = '-1000px';
      helper.style.opacity = '0';
      document.body.append(helper);
      helper.select();
      const ok = document.execCommand?.('copy');
      helper.remove();
      if (ok) {
        if (copyOut) copyOut.hidden = true;
        notify?.(`已复制「${label}」的完整配色 JSON`, 'ok');
        return;
      }
    } catch {
      // 继续最后一级
    }
    if (copyOut) {
      copyOut.value = text;
      copyOut.hidden = false;
      copyOut.focus();
      copyOut.select();
    }
    notify?.('复制失败，已把 JSON 放在面板底部，可手动全选复制', 'bad');
  }

  /** 「保存并替换方案」：草稿 → 方案表（落盘）→ 重新上色 → 回读。 */
  function save() {
    const current = scheme();
    if (!draft || !isSchemeDirty(current, draft)) {
      notify?.('没有需要保存的修改', 'info');
      sync();
      return;
    }
    if (!saveScheme(current, draft)) {
      notify?.('保存失败：这套方案已经不存在了', 'bad');
      return;
    }
    clearPreview();
    draft = cloneDraft(savedPalette(current));
    onChange?.();
    sync();
    onSchemeSaved?.(current);
    notify?.(`已保存为${schemeLabel(current)}`, 'ok');
  }

  /**
   * 「恢复默认」：只对内置方案 —— 清掉它的已保存改动，回代码基准（落盘）。
   * 自建方案没有基准，按钮不显示。
   */
  function restoreDefault() {
    const current = scheme();
    if (!isBuiltinScheme(current)) return;
    const had = resetBuiltinScheme(current);
    clearPreview();
    draft = cloneDraft(savedPalette(current));
    onChange?.();
    sync();
    onSchemeSaved?.(current);
    notify?.(had ? `已恢复「${schemeLabel(current)}」的默认配色` : '这套方案已经是默认配色', had ? 'ok' : 'info');
  }

  /** 「取消修改」：草稿回滚到上次保存值（不写盘）。 */
  function cancel() {
    const current = scheme();
    if (!draft || !isSchemeDirty(current, draft)) {
      notify?.('没有需要取消的修改', 'info');
      sync();
      return;
    }
    clearPreview();
    draft = cloneDraft(savedPalette(current));
    onChange?.();
    sync();
    notify?.('已取消未保存的修改', 'ok');
  }

  function onKeydown(event) {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    closeLab();
  }

  function onPointerDown(event) {
    if (!open) return;
    if (host.contains(event.target)) return;
    // 点在工具栏那个开关按钮上时交给按钮自己 toggle，这里别先关一次
    if (event.target instanceof Element && event.target.closest('[data-act="palette-lab"]')) return;
    // 点「配色」按钮切方案时保持面板打开：一边切方案一边对照/微调才顺手。
    if (event.target instanceof Element && event.target.closest('[data-act="palette"]')) return;
    closeLab();
  }

  function openLab() {
    if (open) return;
    build();
    const current = scheme();
    draftScheme = current;
    draft = cloneDraft(savedPalette(current));
    clearPreview();
    sync();
    host.hidden = false;
    // 先展开再量高度，避免从 0 高度动画
    requestAnimationFrame(() => host.classList.add('is-open'));
    open = true;
    document.addEventListener('keydown', onKeydown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    onOpenChange?.(true);
  }

  /**
   * 关面板。有未保存修改时**先回滚**再关（避免"以为保存了"）。
   * @returns {boolean} 关掉时是否丢弃了未保存的修改
   */
  function closeLab() {
    if (!open) return false;
    const current = scheme();
    const dirty = Boolean(draft) && isSchemeDirty(current, draft);
    if (dirty) {
      clearPreview();
      draft = cloneDraft(savedPalette(current));
      onChange?.();
      notify?.('已撤销未保存的修改', 'info');
    }
    draft = null;
    draftScheme = null;
    open = false;
    host.classList.remove('is-open');
    host.hidden = true;
    host.dataset.dirty = 'false';
    document.removeEventListener('keydown', onKeydown, true);
    document.removeEventListener('pointerdown', onPointerDown, true);
    onOpenChange?.(false);
    return dirty;
  }

  function toggle() {
    if (open) closeLab();
    else openLab();
  }

  return {
    open: openLab,
    close: closeLab,
    toggle,
    sync,
    /**
     * 颜色 / 方案变了之后由 main.js 调（调色盘自己触发的那次也会进来）。
     * 面板关着也回读（只改 8 行文字，代价可忽略）；方案被换掉（菜单切方案）就重新开草稿。
     */
    refresh() {
      if (!built) return;
      if (open) {
        const current = scheme();
        if (draftScheme !== current) {
          draftScheme = current;
          draft = cloneDraft(savedPalette(current));
          clearPreview();
        }
      } else {
        draft = null;
        draftScheme = null;
      }
      sync();
    },
    get isOpen() {
      return open;
    },
    get element() {
      return host;
    },
    /** e2e / 调试：当前面板里显示的 8 个色值（草稿）。 */
    get values() {
      const out = {};
      for (const def of ROW_DEFS) {
        out[def.field] = draft
          ? TYPE_ORDER.includes(def.field)
            ? draft.color[def.field]
            : draft[def.field]
          : baseFieldColor(def.field, scheme());
      }
      return out;
    },
    /** e2e / 调试：草稿（未保存的编辑；没打开面板返回 null）。 */
    get draft() {
      return draft ? { color: { ...draft.color }, conflict: draft.conflict, selection: draft.selection } : null;
    },
    /** e2e / 调试：当前草稿是否有未保存修改。 */
    get dirty() {
      return Boolean(draft) && isSchemeDirty(scheme(), draft);
    },
    /** 草稿回滚到上次保存值（面板外也能用：取消修改）。 */
    rollback() {
      clearPreview();
      draft = cloneDraft(savedPalette(scheme()));
      onChange?.();
      sync();
    },
    /** e2e / 调试：复制出来的完整配色 JSON 文本（不写剪贴板，含草稿）。 */
    payloadJson() {
      const payload = draft
        ? { ...effectivePalette(scheme()), color: { ...draft.color }, conflict: draft.conflict, selection: draft.selection }
        : effectivePalette(scheme());
      return JSON.stringify(payload, null, 2);
    },
  };
}
