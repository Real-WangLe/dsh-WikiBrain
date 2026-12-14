// 前端小工具：DOM 构造、类型文案、格式化。无副作用，可被 demo-data 引用。

// 页面类型的界面文案：**与具体知识库无关的通用中文**（数据层类型仍是 OKF 的六个英文 id，
// 目录固定为 case/ concept/ entity/ procedure/ overview/ source/）。
// 这里不能写行业词：示例库与用户自建库的主题都可能变化，标签必须保持通用。
export const TYPE_LABELS = {
  Source: '资料',
  Entity: '实体',
  Concept: '概念',
  Procedure: '流程',
  Case: '案例',
  Overview: '总览',
};

export const LAMP_LABELS = {
  green: '已复核',
  yellow: '待复核 / 已过期',
  red: '有矛盾',
};

// 页面类型是星图的唯一分类维度（主题 / 领域已退役）。
// 类型色有三套（设计文档 PALETTE-REDESIGN-2026-12-12 §2：冰河 / 炉火 / 双极），
// 只在星图工具栏循环切换，**红 / 白留给状态灯**，不要拿来分类。
//
// 一套配色一个对象；顺序与 TYPE_ORDER 一致，改色只改这里，节点 / 图例 / 详情 / 搜索 / 问答
// 全部经 typeColor() 取色，不允许别处硬编码。用户还会在「调色盘」里改色，
// 那是**运行时覆盖**（见本文件下半部分），不动这里的基准值。
export const PALETTES = {
  // A「冰河」· Icefield —— 一条冷弧走完六类，靠明度分工：
  // 概念最亮（主色）→ 实体压深（次主色）→ 流程淡紫 → 总览灰到底；案例从「全图最亮」降为安静的冰蓝白。
  // 对 #060A10 对比度：案例 12.4 / 概念 10.5 / 资料 9.3 / 流程 8.4 / 实体 6.0 / 总览 4.7。
  a: {
    Case: '#A2D1FF',
    Concept: '#1BD0DC',
    Entity: '#4E8FE1',
    Procedure: '#B49FD5',
    Overview: '#797C7E',
    Source: '#83BF9B',
  },
  // B「炉火」· Ember —— 保留暖带布局（玫粉 350° / 朱 18° / 橙 45° / 金 88° / 橄榄 130° + 暖灰），
  // 整体降一档饱和度，层次交给明度（金最亮、橙居中、朱压到最深）。
  // 对比度：实体 10.9 / 案例 7.9 / 概念 7.8 / 资料 7.7 / 总览 4.8 / 流程 4.3。
  b: {
    Case: '#DA8CB1',
    Concept: '#EB895B',
    Entity: '#DDBD6E',
    Procedure: '#B8585E',
    Overview: '#847B77',
    Source: '#8BAB6B',
  },
  // C「双极」· Signal —— 只留两个色相族，族内用明度/彩度分档：
  // 青绿族（概念 / 流程 / 资料）承载知识结构，暖珊瑚族（案例 / 实体）承载事件与设备，总览中性灰。
  // 对比度：概念 13.5 / 案例 10.6 / 资料 7.6 / 流程 6.0 / 实体 5.8 / 总览 4.4。
  c: {
    Case: '#F0ADAA',
    Concept: '#5CE9EB',
    Entity: '#CD7443',
    Procedure: '#009BB4',
    Overview: '#74777A',
    Source: '#87A892',
  },
};

/**
 * 「有矛盾」的强调色（三套各自一个「唯一色」，见设计文档 §3「唯一色原则」）：
 * 冰河用正红（冷套里唯一的暖）；炉火用冷青（暖套里唯一的冷）；双极用亮一档的朱红
 * （`#FF3B30` 与铜色实体 ΔE 只有 14.9，太近）。
 */
export const CONFLICT_COLORS = { a: '#FF3B30', b: '#22D3EE', c: '#FF1744' };

/** 选中 / 高亮的描边色（图里的选中环 + 选中标签胶囊）：冷套用琥珀、暖套用冰白、混套用冰白。 */
export const ACCENT_COLORS = { a: '#FFC53D', b: '#E3F0FB', c: '#F2F8FF' };

/** 内置方案的显示名：用户拍板统一叫「配色 A/B/C」，不要再给方案起别的名字。 */
export const PALETTE_LABELS = { a: '配色 A', b: '配色 B', c: '配色 C' };

/** 内置方案 id（代码里带基准色的三套；其余是用户自建）。 */
export const BUILTIN_IDS = ['a', 'b', 'c'];

/** 默认方案。 */
export const DEFAULT_PALETTE = 'a';

/** 兼容旧引用（等同 BUILTIN_IDS）。 */
export const PALETTE_IDS = BUILTIN_IDS;

/** localStorage：v2 方案表（新键），以及两个要迁移后删掉的 v1 旧键。 */
export const SCHEMES_STORAGE_KEY = 'wiki-brain:palettes';
export const LEGACY_PALETTE_KEY = 'wiki-brain:palette';
export const LEGACY_OVERRIDE_KEY = 'wiki-brain:palette-overrides';

/** 自建方案上限（用户拍板：最多 6 套）。 */
export const CUSTOM_LIMIT = 6;

/** 自建方案 id 只能是 d~z 的小写字母（a/b/c 留给内置方案）。 */
const CUSTOM_ID_RE = /^[d-z]$/;

/** 未知类型的回落色（与后端 layout 的缺省色一致）。 */
export const TYPE_FALLBACK_COLOR = '#8FA3B8';

/** 图例、球冠、类型统计的固定顺序。 */
export const TYPE_ORDER = ['Case', 'Concept', 'Entity', 'Procedure', 'Overview', 'Source'];

/** 一套方案定义里的 8 个字段：6 个类型 + 矛盾 + 选中。 */
export const SCHEME_FIELDS = [...TYPE_ORDER, 'conflict', 'selection'];


// ───────────────── 方案表 v2：内置 A/B/C（可覆盖）+ 自建方案 + 草稿预览 ─────────────────
//
// localStorage['wiki-brain:palettes'] =
//   { version: 2, active: 'a',
//     builtins: { a: { color: { Case: '#A2D1FF' }, conflict: '#FF3B30', selection: '#FFC53D' } },
//     custom: [ { id: 'd', label: '配色 D', color: {…8 字段…}, conflict, selection } ] }
//
// · builtins 只存「与代码基准不同」的字段（§8.3 的旧规矩，迁移后沿用）；
// · custom 存整份 8 字段定义；
// · 生效值 = 内置基准合并 builtins[id] / 自建方案自身；再叠一层「草稿预览」（调色盘未保存的编辑）。
// · 旧键 'wiki-brain:palette'（选中的方案）与 'wiki-brain:palette-overrides'（旧覆盖）
//   在首次读取时迁移进本结构，然后删掉旧键。
// 坏数据 / 隐私模式一律不挡首屏（全部 try/catch）。

/**
 * hex 规范化：去 `#`、转大写，只接受 3 / 6 位 hex（3 位展开成 6 位）；
 * `rgb(...)`、颜色单词、空串等一律返回 null（调用方据此丢弃）。
 * @param {unknown} value
 * @returns {string|null} `#RRGGBB` 或 null
 */
export function normalizeHex(value) {
  const raw = String(value ?? '').trim().replace(/^#/, '').toUpperCase();
  if (!/^(?:[0-9A-F]{3}|[0-9A-F]{6})$/.test(raw)) return null;
  if (raw.length === 3) {
    return '#' + raw.split('').map((ch) => ch + ch).join('');
  }
  return '#' + raw;
}

function isBuiltinId(id) {
  return typeof id === 'string' && BUILTIN_IDS.includes(id);
}

/** 一套完整定义（自建方案用）：8 个字段全给齐才算数，缺一个就整条丢弃。 */
function sanitizeFullScheme(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const colorRaw = raw.color && typeof raw.color === 'object' ? raw.color : {};
  const color = {};
  for (const type of TYPE_ORDER) {
    const hex = normalizeHex(colorRaw[type]);
    if (!hex) return null;
    color[type] = hex;
  }
  const conflict = normalizeHex(raw.conflict);
  const selection = normalizeHex(raw.selection);
  if (!conflict || !selection) return null;
  return { color, conflict, selection };
}

/** 内置方案的覆盖：只保留与代码基准不同的字段；没有改动返回 null。 */
function sanitizeBuiltinOverride(raw, id) {
  if (!raw || typeof raw !== 'object') return null;
  const colorRaw = raw.color && typeof raw.color === 'object' ? raw.color : {};
  const result = {};
  let count = 0;
  for (const type of TYPE_ORDER) {
    const hex = normalizeHex(colorRaw[type]);
    if (!hex || hex === baseFieldColor(type, id)) continue;
    result.color = result.color || {};
    result.color[type] = hex;
    count += 1;
  }
  for (const field of ['conflict', 'selection']) {
    const hex = normalizeHex(raw[field]);
    if (!hex || hex === baseFieldColor(field, id)) continue;
    result[field] = hex;
    count += 1;
  }
  return count ? result : null;
}

/** 自建方案列表校验：id 合法且不撞车、8 字段齐全、最多 CUSTOM_LIMIT 套；label 统一「配色 X」。 */
function sanitizeCustomList(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set(BUILTIN_IDS);
  for (const item of raw) {
    if (out.length >= CUSTOM_LIMIT) break;
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'string' ? item.id.trim().toLowerCase() : '';
    if (!CUSTOM_ID_RE.test(id) || seen.has(id)) continue;
    const scheme = sanitizeFullScheme(item);
    if (!scheme) continue;
    seen.add(id);
    out.push({ id, label: `配色 ${id.toUpperCase()}`, ...scheme });
  }
  return out;
}

function emptyStore() {
  return { version: 2, active: DEFAULT_PALETTE, builtins: {}, custom: [] };
}

/** 校验整份 v2 方案表：内置只认 a/b/c、active 不存在就回落默认。 */
function sanitizeStore(raw) {
  if (!raw || typeof raw !== 'object') return emptyStore();
  const builtins = {};
  const rawBuiltins = raw.builtins && typeof raw.builtins === 'object' ? raw.builtins : {};
  for (const id of BUILTIN_IDS) {
    const cleaned = sanitizeBuiltinOverride(rawBuiltins[id], id);
    if (cleaned) builtins[id] = cleaned;
  }
  const custom = sanitizeCustomList(raw.custom);
  const known = new Set([...BUILTIN_IDS, ...custom.map((scheme) => scheme.id)]);
  const active = typeof raw.active === 'string' && known.has(raw.active) ? raw.active : DEFAULT_PALETTE;
  return { version: 2, active, builtins, custom };
}

/**
 * v1 迁移：`wiki-brain:palette`（选中的方案）+ `wiki-brain:palette-overrides`
 * （{overrides:{a:{color,conflict,selection}}}）→ v2 方案表。
 * @returns {null | {version:number, active:string, builtins:Record<string,any>, custom:any[]}}
 */
function migrateLegacyStore() {
  let touched = false;
  let active = DEFAULT_PALETTE;
  const builtins = {};
  try {
    const legacyActive = localStorage.getItem(LEGACY_PALETTE_KEY);
    if (legacyActive) {
      touched = true;
      if (isBuiltinId(legacyActive)) active = legacyActive;
    }
    const legacyRaw = localStorage.getItem(LEGACY_OVERRIDE_KEY);
    if (legacyRaw) {
      touched = true;
      let parsed = null;
      try {
        parsed = JSON.parse(legacyRaw);
      } catch {
        parsed = null;
      }
      const source =
        parsed && typeof parsed === 'object' && parsed.overrides && typeof parsed.overrides === 'object'
          ? parsed.overrides
          : parsed;
      for (const id of BUILTIN_IDS) {
        const cleaned = sanitizeBuiltinOverride(source && source[id], id);
        if (cleaned) builtins[id] = cleaned;
      }
    }
  } catch {
    // 旧数据坏了就当没有
  }
  return touched ? { version: 2, active, builtins, custom: [] } : null;
}

/** 内存表：模块级单例。读盘 / 迁移只发生在模块初始化时一次。 */
let store = emptyStore();

function persistStore() {
  try {
    localStorage.setItem(SCHEMES_STORAGE_KEY, JSON.stringify(store));
    // 迁移完就把 v1 的两个键删掉，避免两套数据打擂台
    localStorage.removeItem(LEGACY_PALETTE_KEY);
    localStorage.removeItem(LEGACY_OVERRIDE_KEY);
  } catch {
    // file:// / 隐私模式：存不下就只在内存里生效。
  }
}

(function bootstrapStore() {
  try {
    const raw = localStorage.getItem(SCHEMES_STORAGE_KEY);
    if (raw) {
      store = sanitizeStore(JSON.parse(raw));
      return;
    }
  } catch {
    // 坏 JSON：往下走迁移 / 默认
  }
  const migrated = migrateLegacyStore();
  store = migrated || emptyStore();
  if (migrated) persistStore(); // 迁移完立刻落新键、删旧键
})();

// ── 草稿预览：调色盘里没保存的编辑，只影响渲染，不落盘 ──
/** @type {{scheme:string, color:Record<string,string>, conflict:string, selection:string}|null} */
let preview = null;

/**
 * 设置草稿预览（调色盘每改一个色就调一次）。
 * @param {string} scheme 方案 id
 * @param {{color:Record<string,string>, conflict:string, selection:string}} draft
 * @returns {boolean} 是否生效（方案不存在 / 草稿不完整返回 false）
 */
export function setPreview(scheme, draft) {
  if (!hasScheme(scheme)) return false;
  const sanitized = sanitizeFullScheme(draft);
  if (!sanitized) return false;
  preview = { scheme, ...sanitized };
  return true;
}

/** 清掉草稿预览（保存 / 取消 / 关闭面板时用）。 */
export function clearPreview() {
  preview = null;
}

/** 当前带预览的方案 id（没有预览返回 null）。 */
export function previewScheme() {
  return preview ? preview.scheme : null;
}

/** 当前草稿（深拷贝；没有预览返回 null）。 */
export function previewDraft() {
  if (!preview) return null;
  return { color: { ...preview.color }, conflict: preview.conflict, selection: preview.selection };
}

// ── 方案表读写 ──

/** 当前生效方案 id。 */
export function activeScheme() {
  return store.active;
}

/**
 * 切换生效方案（写盘）。
 * @param {string} id
 * @returns {string} 生效后的 id（非法 id 不变）
 */
export function setActiveScheme(id) {
  if (!hasScheme(id)) return store.active;
  if (store.active !== id) {
    store.active = id;
    persistStore();
  }
  return store.active;
}

/** 方案是否已注册（内置 a/b/c 或自建）。 */
export function hasScheme(id) {
  return isBuiltinId(id) || store.custom.some((scheme) => scheme.id === id);
}

/** 是否是已知配色方案（外部输入落地前先过一遍；接受任意已注册的 a~z id）。 */
export function isPalette(scheme) {
  return typeof scheme === 'string' && scheme.length === 1 && hasScheme(scheme);
}

/** 是否是内置方案（内置才有「恢复默认」）。 */
export function isBuiltinScheme(id) {
  return isBuiltinId(id);
}

/** 方案显示名：内置「配色 A/B/C」，自建用存下来的「配色 D/E…」。 */
export function schemeLabel(id) {
  if (PALETTE_LABELS[id]) return PALETTE_LABELS[id];
  const custom = store.custom.find((scheme) => scheme.id === id);
  return custom ? custom.label : `配色 ${String(id || '?').toUpperCase()}`;
}

/** 方案列表（内置 A/B/C 在前，自建按创建顺序），每项带生效的 8 个颜色。 */
export function listSchemes() {
  return [...BUILTIN_IDS, ...store.custom.map((scheme) => scheme.id)].map((id) => {
    const palette = savedPalette(id);
    return {
      id,
      label: schemeLabel(id),
      builtin: isBuiltinId(id),
      color: palette.color,
      conflict: palette.conflict,
      selection: palette.selection,
    };
  });
}

/** 自建方案数量 / 是否还能再建。 */
export function customSchemeCount() {
  return store.custom.length;
}

export function canCreateCustomScheme() {
  return store.custom.length < CUSTOM_LIMIT;
}

/** 下一个可用的自建方案字母：从现有最大字母往后找，找不到再从 d 起补空位。 */
function nextCustomLetter() {
  const taken = new Set([...BUILTIN_IDS, ...store.custom.map((scheme) => scheme.id)]);
  let max = BUILTIN_IDS[BUILTIN_IDS.length - 1];
  for (const id of taken) if (id > max) max = id;
  for (let code = max.charCodeAt(0) + 1; code <= 'z'.charCodeAt(0); code += 1) {
    const id = String.fromCharCode(code);
    if (!taken.has(id)) return id;
  }
  for (let code = 'd'.charCodeAt(0); code <= 'z'.charCodeAt(0); code += 1) {
    const id = String.fromCharCode(code);
    if (!taken.has(id)) return id;
  }
  return null;
}

/**
 * 新建自建方案：以当前方案的生效配色为种子（改起来最省事），自动叫「配色 D/E…」。
 * @returns {string|null} 新方案 id；到达上限（CUSTOM_LIMIT）或没有可用字母返回 null
 */
export function createCustomScheme() {
  if (!canCreateCustomScheme()) return null;
  const id = nextCustomLetter();
  if (!id) return null;
  const seed = savedPalette(store.active);
  store.custom.push({
    id,
    label: `配色 ${id.toUpperCase()}`,
    color: { ...seed.color },
    conflict: seed.conflict,
    selection: seed.selection,
  });
  persistStore();
  return id;
}

/**
 * 删除自建方案（内置方案不能删）。删的是当前方案时回落到默认方案。
 * @returns {boolean}
 */
export function deleteCustomScheme(id) {
  const index = store.custom.findIndex((scheme) => scheme.id === id);
  if (index < 0) return false;
  store.custom.splice(index, 1);
  if (store.active === id) store.active = DEFAULT_PALETTE;
  persistStore();
  return true;
}

/**
 * 「恢复默认」：只对内置方案 —— 清掉它的覆盖，回到代码里的基准配色。
 * @returns {boolean} 是否真的清掉了东西
 */
export function resetBuiltinScheme(id) {
  if (!isBuiltinId(id) || !store.builtins[id]) return false;
  delete store.builtins[id];
  persistStore();
  return true;
}

/**
 * 「保存并替换方案」：把调色盘草稿写进方案表并落盘。
 * 内置方案只存与基准不同的字段（全等于基准时整条删掉）；自建方案整条替换。
 * @param {string} id
 * @param {{color:Record<string,string>, conflict:string, selection:string}} draft
 * @returns {boolean}
 */
export function saveScheme(id, draft) {
  const scheme = sanitizeFullScheme(draft);
  if (!scheme || !hasScheme(id)) return false;
  if (isBuiltinId(id)) {
    const cleaned = sanitizeBuiltinOverride(scheme, id);
    if (cleaned) store.builtins[id] = cleaned;
    else delete store.builtins[id];
  } else {
    const entry = store.custom.find((item) => item.id === id);
    if (!entry) return false;
    entry.color = { ...scheme.color };
    entry.conflict = scheme.conflict;
    entry.selection = scheme.selection;
    entry.label = `配色 ${id.toUpperCase()}`;
  }
  persistStore();
  return true;
}

/** 已保存值的颜色（不含草稿预览）：field 是类型 id 或 conflict / selection。 */
function savedFieldColor(field, scheme) {
  const id = hasScheme(scheme) ? scheme : DEFAULT_PALETTE;
  if (isBuiltinId(id)) {
    const entry = store.builtins[id];
    const overridden = entry ? (TYPE_ORDER.includes(field) ? entry.color?.[field] : entry[field]) : null;
    return overridden || baseFieldColor(field, id);
  }
  return baseFieldColor(field, id); // 自建方案的「基准」就是它自己的定义
}

/** 一套方案「已保存」的完整配色（不含草稿预览）。 */
export function savedPalette(scheme = store.active) {
  const id = hasScheme(scheme) ? scheme : DEFAULT_PALETTE;
  const color = {};
  for (const type of TYPE_ORDER) color[type] = savedFieldColor(type, id);
  return {
    id,
    name: schemeLabel(id),
    color,
    conflict: savedFieldColor('conflict', id),
    selection: savedFieldColor('selection', id),
  };
}

/**
 * 一套方案「生效」的完整配色 = 已保存值 + 草稿预览（调色盘里没保存的编辑）。
 * 也是「复制配色 JSON」的输出格式：`{ id, name, color:{…6}, conflict, selection }`。
 */
export function effectivePalette(scheme = store.active) {
  const saved = savedPalette(scheme);
  if (preview && preview.scheme === saved.id) {
    return {
      ...saved,
      color: { ...preview.color },
      conflict: preview.conflict,
      selection: preview.selection,
    };
  }
  return saved;
}

/** 草稿与「上次保存值」是否有差异（调色盘用来显示「有未保存修改」）。 */
export function isSchemeDirty(id, draft) {
  if (!draft || !hasScheme(id)) return false;
  const saved = savedPalette(id);
  if (draft.conflict !== saved.conflict || draft.selection !== saved.selection) return true;
  return TYPE_ORDER.some((type) => draft.color?.[type] !== saved.color[type]);
}

/** 基准值（代码里的默认值，不含用户改动）：field 是类型 id 或 conflict / selection。 */
export function baseFieldColor(field, scheme = DEFAULT_PALETTE) {
  const id = hasScheme(scheme) ? scheme : DEFAULT_PALETTE;
  if (isBuiltinId(id)) {
    if (TYPE_ORDER.includes(field)) return PALETTES[id][field] || TYPE_FALLBACK_COLOR;
    if (field === 'conflict') return CONFLICT_COLORS[id] || CONFLICT_COLORS[DEFAULT_PALETTE];
    if (field === 'selection') return ACCENT_COLORS[id] || ACCENT_COLORS[DEFAULT_PALETTE];
    return TYPE_FALLBACK_COLOR;
  }
  const custom = store.custom.find((item) => item.id === id);
  if (custom) {
    if (TYPE_ORDER.includes(field)) return custom.color[field] || TYPE_FALLBACK_COLOR;
    if (field === 'conflict') return custom.conflict;
    if (field === 'selection') return custom.selection;
  }
  return TYPE_FALLBACK_COLOR;
}

/** 生效值 = 草稿预览 > 已保存的覆盖 > 基准值。 */
export function effectiveFieldColor(field, scheme = DEFAULT_PALETTE) {
  const id = hasScheme(scheme) ? scheme : DEFAULT_PALETTE;
  if (preview && preview.scheme === id) {
    if (TYPE_ORDER.includes(field)) return preview.color[field] || TYPE_FALLBACK_COLOR;
    if (field === 'conflict') return preview.conflict;
    if (field === 'selection') return preview.selection;
  }
  return savedFieldColor(field, id);
}

/**
 * 类型 → 生效颜色（基准 + 已保存改动 + 草稿预览；未知类型回落灰蓝，不返回红/白）。
 * 节点 / 图例 / 详情 / 搜索 / 问答全部走这里，所以调色盘改一个色就全局生效。
 */
export function typeColor(type, scheme = DEFAULT_PALETTE) {
  return effectiveFieldColor(type, scheme);
}

/** 「有矛盾」的生效颜色。 */
export function conflictColor(scheme = DEFAULT_PALETTE) {
  return effectiveFieldColor('conflict', scheme);
}

/** 选中 / 高亮描边的生效颜色。 */
export function accentColor(scheme = DEFAULT_PALETTE) {
  return effectiveFieldColor('selection', scheme);
}

/**
 * 从图节点现算类型清单：`GET /graph` 不再返回 domains，类型集合只能从 nodes 推。
 * 按 TYPE_ORDER 排序，未知类型排在已知类型之后；每个条目带页数，供图例、统计与球冠分配共用。
 * @param {{type?: string}[]} nodes
 * @param {'a'|'b'} [scheme] 配色方案（默认方案一）
 * @returns {{id:string, name:string, color:string, count:number}[]}
 */
export function summarizeTypes(nodes, scheme = DEFAULT_PALETTE) {
  const counts = new Map();
  for (const node of nodes || []) {
    const type = node?.type;
    if (!type) continue;
    counts.set(type, (counts.get(type) || 0) + 1);
  }
  const known = TYPE_ORDER.filter((id) => counts.has(id));
  const extra = [...counts.keys()].filter((id) => !TYPE_ORDER.includes(id)).sort();
  return [...known, ...extra].map((id) => ({
    id,
    name: TYPE_LABELS[id] || id,
    color: typeColor(id, scheme),
    count: counts.get(id),
  }));
}

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function debounce(fn, ms) {
  let timer = 0;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

export function basename(path) {
  return String(path || '').split(/[\\/]/).pop() || '';
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

/** 把 ISO / 日期时间显示成 `2026-12-09 09:30`（无法解析时原样返回）。 */
export function formatAt(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

export function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function isImagePath(path) {
  return /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(String(path || ''));
}

export function typeLabel(type) {
  return TYPE_LABELS[type] || type || '';
}

export function lampOf(trust) {
  return trust?.lamp || 'yellow';
}
