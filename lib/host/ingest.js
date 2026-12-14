/**
 * ingest.js — 把一份 `raw/` 里的原始资料编译进知识库（约定 §5.13、设计文档 §5.1、§5.7）。
 *
 * 两阶段：
 *   阶段一「规划」：读全文 → `parse.chunkText` 分块 → 每块一次模型调用，产出
 *     `{ source, pages:[{op,id,type,title,description,links,conflicts}] }`。
 *   阶段二「写页」：每页一次模型调用（同页多次写串行、不同页 ≤ concurrency），
 *     产出 `{ frontmatter, body }`，工具盖章（type/title/sources/generated/
 *     contentHash/conflicts）后校验，写进 `.wiki-brain/staging/<runId>/`。
 * 提交：整个提交在 `queue.run` 的临界区里完成 —— 历史快照 → rename 页面 →
 *   reindex（index.md）→ log.md → manifest.json → 删 staging；任何一步失败按提交前
 *   记录的原字节回滚，知识库保持字节级不变。
 *
 * 幂等：`.wiki-brain/manifest.json` 里同一 `raw/` 文件的 sha256 不变则跳过。
 * 断点续跑：staging 里 `(pageId, planHash, sourceHash)` 一致的页面直接复用。
 *
 * 不依赖任何 `@deepseek-ai/*` 包；宿主对象全部注入。
 */
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { appendLog } from './logbook.js';
import {
  ensureDir,
  listFilesRecursive,
  pathExists,
  readTextFile,
  removeFileIfExists,
  resolveInRoot,
  toPosix,
  writeFileAtomic,
} from './fsx.js';
import {
  KNOWN_KEYS,
  LEGACY_KEYS,
  PAGE_TYPES,
  TYPE_DIRS,
  isValidPageId,
  pagePathFromId,
  parsePage,
  serializePage,
  validatePage,
  withContentHash,
  withConflicts,
} from './wiki.js';

/** 默认上限（可被 `createIngest({ limits })` 覆盖）。 */
export const INGEST_LIMITS = Object.freeze({
  maxChars: 60000,
  // null = 不向宿主传 maxTokens（跟随 DSH 模型配置），见 config.js 的同名项说明。
  maxTokens: null,
  timeoutMs: 300000,
  concurrency: 3,
});

const DEFAULT_LIMITS = INGEST_LIMITS;
const TEMPLATE_AGENTS_PATH = fileURLToPath(new URL('./templates/AGENTS.md', import.meta.url));
const STAGING_DIR = '.wiki-brain/staging';
const MANIFEST_REL = '.wiki-brain/manifest.json';
const EXCERPT_MAX_CHARS = 16000;
// 页面目录是每次规划都要塞进 prompt 的常驻成本，所以设预算而不是无限全量。
// 规模上限是 500 页（status.scale.limit），这里直接对齐：500 页 × 约 70 字 ≈ 3.5 万字，
// 对 1M 上下文模型可以接受；超预算时的裁剪按「页面类型均分」而不是按字典序砍尾巴。
const CATALOG_MAX_PAGES = 500;
const CATALOG_MAX_CHARS = 200000;
const WRITE_MODEL_LABEL = 'wiki-brain';

const NOOP_LOGGER = Object.freeze({ info() {}, warn() {}, error() {} });

/** @returns {any} */
function createRunMetrics() {
  return {
    startedAt: performance.now(),
    timingsMs: { sourceRead: 0, parse: 0, prepare: 0, transcription: 0, planning: 0, writing: 0, counterpart: 0, queueWait: 0, commit: 0, reindex: 0, total: 0 },
    modelCalls: { planning: 0, writing: 0 },
    modelAttempts: { planning: 0, writing: 0 },
    modelAttemptsUnknown: { planning: 0, writing: 0 },
    modelCallMs: { planning: 0, writing: 0 },
    imageTranscriptionCallbacks: 0,
    truncated: 0,
    model: null,
    pagesPlanned: 0,
    pagesWritten: 0,
    activeWritingCalls: 0,
    maxConcurrentWritingCalls: 0,
    configuredConcurrency: 0,
    activePhase: null,
  };
}

/** @param {any} metrics @param {string|null} phase */
function setMetricPhase(metrics, phase) {
  if (metrics.activePhase) {
    metrics.timingsMs[metrics.activePhase.phase] += performance.now() - metrics.activePhase.startedAt;
    metrics.activePhase = null;
  }
  if (phase) metrics.activePhase = { phase, startedAt: performance.now() };
}

/** @param {any} metrics @param {'planning'|'writing'} phase @param {any} outcome */
function recordModelAttempts(metrics, phase, outcome) {
  const attempts = outcome?.attempts;
  if (typeof attempts === 'number' && Number.isFinite(attempts)) {
    metrics.modelAttempts[phase] += Math.max(0, Math.trunc(attempts));
  } else {
    metrics.modelAttemptsUnknown[phase] += 1;
  }
}

/** @param {any} metrics @param {'planning'|'writing'} phase @param {() => Promise<any>} call */
async function timedModelCall(metrics, phase, call) {
  metrics.modelCalls[phase] += 1;
  if (phase === 'writing') {
    metrics.activeWritingCalls += 1;
    metrics.maxConcurrentWritingCalls = Math.max(metrics.maxConcurrentWritingCalls, metrics.activeWritingCalls);
  }
  const started = performance.now();
  try {
    const result = await call();
    recordModelAttempts(metrics, phase, result);
    return result;
  } catch (error) {
    recordModelAttempts(metrics, phase, error);
    throw error;
  } finally {
    metrics.modelCallMs[phase] += performance.now() - started;
    if (phase === 'writing') metrics.activeWritingCalls -= 1;
  }
}

/** @param {number} value */
function roundedMs(value) {
  return Math.round(value * 10) / 10;
}

/** @param {any} metrics */
function metricsSnapshot(metrics) {
  setMetricPhase(metrics, null);
  metrics.timingsMs.total = performance.now() - metrics.startedAt;
  return {
    timingsMs: Object.fromEntries(Object.entries(metrics.timingsMs).map(([key, value]) => [key, roundedMs(value)])),
    modelCalls: { ...metrics.modelCalls },
    modelAttempts: { ...metrics.modelAttempts },
    modelAttemptsUnknown: { ...metrics.modelAttemptsUnknown },
    modelCallMs: Object.fromEntries(Object.entries(metrics.modelCallMs).map(([key, value]) => [key, roundedMs(value)])),
    imageTranscriptionCallbacks: metrics.imageTranscriptionCallbacks,
    truncated: metrics.truncated,
    maxConcurrentWritingCalls: metrics.maxConcurrentWritingCalls,
    configuredConcurrency: metrics.configuredConcurrency,
    pagesPlanned: metrics.pagesPlanned,
    pagesWritten: metrics.pagesWritten,
    model: metrics.model,
  };
}

/**
 * 页面目录超预算时的选页：按页面类型均分名额（轮转取），而不是按字典序砍尾巴。
 * 同一份 token 预算下，六种类型都能被模型看到，避免「大库里只认识 case/*」。
 * @param {{id?:string,type?:string}[]} pages 已按 id 排序的页面
 * @param {number} max 最多取多少页
 * @returns {{id?:string,type?:string}[]}
 */
export function selectCatalogPages(pages, max) {
  const list = Array.isArray(pages) ? pages : [];
  const limit = Math.max(0, Math.trunc(Number(max) || 0));
  if (limit === 0) return [];
  if (list.length <= limit) return list;
  /** @type {Map<string, any[]>} */
  const groups = new Map();
  for (const page of list) {
    const key = typeof page?.type === 'string' && page.type ? page.type : 'Other';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(page);
  }
  /** @type {Map<string, number>} */
  const cursors = new Map();
  const keys = [...groups.keys()];
  for (const key of keys) cursors.set(key, 0);
  const picked = [];
  // 轮转取：每一轮每种类型各取一页，直到填满预算。
  while (picked.length < limit) {
    let advanced = false;
    for (const key of keys) {
      if (picked.length >= limit) break;
      const bucket = groups.get(key) || [];
      const index = cursors.get(key) || 0;
      if (index >= bucket.length) continue;
      picked.push(bucket[index]);
      cursors.set(key, index + 1);
      advanced = true;
    }
    if (!advanced) break;
  }
  // 保持整体稳定顺序（按 id），方便模型按目录定位。
  picked.sort((a, b) => {
    const left = String(a?.id ?? '');
    const right = String(b?.id ?? '');
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return picked;
}

/** 规划阶段的系统提示词（中文，导出）。 */
export const PLAN_SYSTEM_PROMPT = [
  '你是 wiki-brain 知识库的资料编译器。你的任务是通读一份原始资料，规划出「要新建哪些页面、要更新哪些页面、标记哪些矛盾」，交给工具落盘。',
  '硬性规则：',
  '1. 只输出一个 JSON 对象，不要输出解释、Markdown 围栏、注释或任何多余文字。',
  '2. JSON 形状严格为：',
  '{',
  '  "source": { "id": "<短名，脚注用>", "title": "<资料标题>", "resource": "/raw/<文件名>" },',
  '  "pages": [',
  '    {',
  '      "op": "create" | "update",',
  '      "id": "<类型目录>/<名字>",',
  '      "type": "Source" | "Entity" | "Concept" | "Procedure" | "Case" | "Overview",',
  '      "title": "<中文标题>",',
  '      "description": "<一句话描述，非空>",',
  '      "links": ["<概念 id>"],',
  '      "conflicts": [{ "with": "<对方页面路径>.md", "topic": "<争点>", "claim": "<本页主张>", "theirs": "<对方主张>" }]',
  '    }',
  '  ]',
  '}',
  '3. 概念 ID 是去掉 `.md` 的相对路径，恰好两段：`<类型目录>/<ASCII kebab-case 名字>`。类型目录与 type 必须一一对应：Source→source、Entity→entity、Concept→concept、Procedure→procedure、Case→case、Overview→overview。',
  '4. `op: "update"` 只能用于「知识库页面目录」里**已经存在**的 ID；新建页面一律 `op: "create"`。不要自己发明 ID 去更新。',
  '5. `links` 只能指向「知识库页面目录」里已有的 ID，或本次 `pages` 里新建的 ID；不要编造不存在的 ID。',
  '6. **不得编造原文没有的数值**、编号、型号、页码、日期、阈值。原文没给的就不要在 title/description 里补；宁可写"原文未给出"。',
  '7. 发现资料与已有页面的结论**不相容**（同一问题给出互斥结论）时，在相关页面的 `conflicts` 里写清 `topic` / `claim` / `theirs`，`with` 指向对方页面的相对路径（带 `.md`）。详略不同、版本新旧、表述差异不算冲突。',
  '8. 不为同一个概念新建重复页面：已有页面能承载的内容就用 `op: "update"`，不要 create 一个近义页。',
  '9. 只为这份资料真正支撑的内容规划页面；资料没讲的内容不要凭空造页。一次资料通常触及 3～8 个页面。',
].join('\n');

/** 写页阶段的系统提示词（中文，导出）。 */
export const WRITE_SYSTEM_PROMPT = [
  '你是 wiki-brain 知识库的页面写作者。根据「页面计划」和「原文相关片段」，写出一页中文 Markdown 知识页。',
  '只输出一个 JSON 对象，不要输出解释或 Markdown 围栏：',
  '{',
  '  "frontmatter": {',
  '    "type": "...", "title": "...", "description": "...", "tags": ["..."],',
  '    "status": "stable" | "draft",',
  '    "sources": [{ "id": "...", "resource": "/raw/<文件名>", "title": "..." }],',
  '    "x-wiki-brain-conflicts": [{ "with": "...", "topic": "...", "claim": "...", "theirs": "..." }]',
  '  },',
  '  "body": "# <title>\\n\\n……\\n\\n[^来源id]: 出处"',
  '}',
  '硬性规则：',
  '1. `type` / `title` 以「页面计划」为准，不要改名、不要换类型。',
  '2. `body` 用中文 Markdown，**以 `# <title>` 开头**，并按页面类型分小节：Source→`# 资料信息`/`# 覆盖范围`；Entity→`# 作用`/`# 保护与封锁`/`# 常见关联故障`；Concept→`# 现象`/`# 可能原因`/`# 排查入口`；Procedure→`# 适用条件`/`# 步骤`/`# 注意`；Case→`# 故障现象`/`# 处置过程`/`# 结论`/`# 待复核`；Overview→`# 排查主线`/`# 相关页面`。',
  '3. 计划里每一条 `links` 都要在正文里写成标准 Markdown 链接：`[对方标题](../<目录>/<id>.md)`。**禁用 `[[wikilink]]`**，不要写行内 HTML。',
  '4. 每条关键结论后面加脚注 `[^来源id]`，并在正文末尾逐条定义 `[^来源id]: 出处`；`来源id` 必须在 `sources[].id` 里，且每个引用都要有定义。',
  '5. **数值只能来自原文**：阈值、力矩、页码、型号、日期、编号都必须在原文片段里能找到；原文没给就写"原文未给出"，绝不编造。',
  '6. **不要写 `verified`、`generated`、`x-wiki-brain-content-hash`**：这些由工具负责。也不要写"参考资料"列表代替脚注。',
  '7. 更新已有页面时保留原有正确内容，只增补与修正，不要整页重写；原有未知 frontmatter 键不要删。',
  '8. `description` 与 `tags` 都不能为空；`status` 只取 `stable` 或 `draft`。',
].join('\n');

/**
 * @typedef {Object} PlannedPage
 * @property {string} id
 * @property {'create'|'update'} op
 * @property {string} type
 * @property {string} title
 * @property {string} description
 * @property {string[]} links
 * @property {{with:string, topic:string, claim:string, theirs:string}[]} conflicts
 */

/** @param {unknown} value */
function str(value) {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

/** @param {string} text */
function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 递归按键排序的 JSON（用于稳定的指纹）。 @param {unknown} value */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** @param {string} code @param {string} message @param {unknown} [details] */
function makeError(code, message, details) {
  const err = new Error(message);
  err.code = code;
  if (details !== undefined) err.details = details;
  return err;
}

/** RFC 3339 带本地时区偏移。 @param {Date} date */
function formatAt(date) {
  const pad = (n, width = 2) => String(n).padStart(width, '0');
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** 文件名 → ASCII kebab slug（中文名退化为稳定哈希）。 @param {string} name */
function slugFromName(name) {
  const base = str(name).replace(/\.[^.]+$/, '');
  const ascii = base
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (ascii !== '' && /^[a-z0-9]/.test(ascii)) return ascii.slice(0, 60);
  return `img-${sha256(str(name)).slice(0, 10)}`;
}

/** `case/wo-2026-0412.md` / `/case/wo-2026-0412.md` → `case/wo-2026-0412`。 @param {unknown} value */
function normalizePageRef(value) {
  const raw = toPosix(str(value)).trim();
  if (raw === '') return null;
  let rel = raw.replace(/^\.\//, '').replace(/^\/+/, '');
  if (rel.toLowerCase().endsWith('.md')) rel = rel.slice(0, -3);
  return isValidPageId(rel) ? rel : null;
}

/** 计划里的 `source.id` 必须是 ASCII kebab，且不超过这个长度（约定 §5.13）。 */
const SOURCE_ID_MAX_LENGTH = 40;
const SOURCE_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** `source.id` 是否可直接用。 @param {unknown} value */
function isValidSourceId(value) {
  const id = str(value).trim();
  return id !== '' && id.length <= SOURCE_ID_MAX_LENGTH && SOURCE_ID_RE.test(id);
}

/** `sources[].resource` 的去重键：去前导 `./`、前导 `/`（`/raw/a.md` 与 `raw/a.md` 视为同一个）。 @param {unknown} value */
function sourceResourceKey(value) {
  return toPosix(str(value)).trim().replace(/^\.\/+/, '').replace(/^\/+/, '');
}

/** `op` 的同义词：模型写 new / add / modify / upsert 时按 create / update 处理。 */
const OP_SYNONYMS = {
  create: 'create',
  new: 'create',
  add: 'create',
  insert: 'create',
  update: 'update',
  modify: 'update',
  edit: 'update',
  upsert: 'update',
  merge: 'update'
};

/** 来源 resource 是否合法：`/raw/…` 或已存在的 bundle 页面路径。 @param {unknown} resource @param {Set<string>} catalogIds */
function isKnownSourceResource(resource, catalogIds) {
  const value = str(resource).trim();
  if (!value.startsWith('/')) return false;
  const clean = value.slice(1);
  const segs = clean.split('/');
  if (segs.some((seg) => seg === '' || seg === '.' || seg === '..')) return false;
  if (segs[0] === 'raw') return segs.length >= 2;
  if (!/\.md$/i.test(clean)) return false;
  return catalogIds.has(clean.slice(0, -3));
}

/** 「raw/ 里没有这个文件」的错误文案里最多列出的文件名个数。 */
const RAW_LIST_LIMIT = 12;

/** 来源 resource 是否指向 `raw/`（只看前缀与形状，不核对存在性）。 @param {unknown} resource */
function isRawSourceResource(resource) {
  const value = str(resource).trim();
  return value.startsWith('/') && sourceResourceKey(value).startsWith('raw/');
}

/**
 * 来源 resource 是否指向 `raw/` 里真实存在的文件。
 * 只认本次 ingest 读到的清单里的文件（`raw/` 下的相对路径，含子目录；`GET /raw` 与 `resolveSource`
 * 也都支持子目录）；目录本身、符号链接一律按「不存在」。
 * 清单来自 `listFilesRecursive(rawDir)`（跳过符号链接、只收文件），这里再挡一次空段 / `.` / `..`，
 * 保证比较的键不会逃出 `raw/`。
 * @param {unknown} resource
 * @param {Set<string>} rawFiles
 */
function rawResourceExists(resource, rawFiles) {
  const key = sourceResourceKey(resource);
  if (!key.startsWith('raw/')) return false;
  const rel = key.slice('raw/'.length);
  if (rel === '') return false;
  if (rel.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) return false;
  return rawFiles.has(rel);
}

/**
 * 正文是否引用了这个脚注 id（`[^id]` 引用与 `[^id]:` 定义都算）。
 * @param {string} body @param {unknown} id
 */
function bodyCitesFootnote(body, id) {
  const value = str(id).trim();
  if (value === '') return false;
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\[\\^${escaped}\\]`).test(str(body));
}

/**
 * 模型补的 `/raw/…` 来源指向不存在的文件（且正文引用了它）时的错误文案：
 * 带上模型给的 resource、`raw/` 现有文件名（排序后最多 12 个）和「资料本身已是第一条来源」的提示。
 * @param {string} id @param {string} resource @param {string[]} rawFileNames
 */
function missingRawSourceMessage(id, resource, rawFileNames) {
  const names = Array.isArray(rawFileNames) ? rawFileNames : [];
  const shown = names.slice(0, RAW_LIST_LIMIT).join('、');
  const more = names.length > RAW_LIST_LIMIT ? `，等 ${names.length} 个` : '';
  return (
    `来源 ${id} 的 ${resource} 在 raw/ 里不存在。` +
    `raw/ 现有文件（按名称排序）：${shown || '（空）'}${more}。` +
    '本次导入的资料本身已作为 sources 第一条记录，无需重复添加。'
  );
}

/** @param {unknown} value @returns {Record<string, any>} */
function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? /** @type {any} */ (value) : {};
}

/**
 * 挑选与页面相关的原文片段：按空行切段，优先保留含页面标题、链接目标标题、
 * 来源 id 的段落；不够预算时用开头段落补齐。
 * @param {string} text
 * @param {PlannedPage & { id:string }} plan
 * @param {{ maxChars?: number, needles?: string[] }} [opts]
 */
/**
 * 截断重试时把原文片段减半：输出被输出上限卡住时，让模型少覆盖一点内容，
 * 更容易把整页收进预算里（而不是把同样的输入再要一次 JSON）。
 * @param {string} excerpts
 * @returns {string}
 */
function excerptHalf(excerpts) {
  const text = typeof excerpts === 'string' ? excerpts : '';
  if (text.length <= 2000) return text;
  // 按行切，尽量保留开头与结尾（开头有上下文、结尾通常是要补的部分）。
  const lines = text.split('\n');
  if (lines.length < 6) return text.slice(0, Math.floor(text.length / 2));
  const keep = Math.max(2, Math.floor(lines.length / 2));
  const head = lines.slice(0, Math.ceil(keep / 2));
  const tail = lines.slice(-Math.floor(keep / 2));
  return `${head.join('\n')}\n…（中间省略）…\n${tail.join('\n')}`;
}

function selectExcerpts(text, plan, { maxChars = EXCERPT_MAX_CHARS, needles = [] } = {}) {
  const src = str(text);
  if (src.length <= maxChars) return src;
  const paragraphs = src
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p !== '');
  const terms = [...new Set([plan.title, plan.id, ...needles].map((t) => str(t).trim()).filter(Boolean))];
  const matches = (paragraph) => terms.some((term) => paragraph.includes(term));
  const selected = [];
  /** @type {Set<number>} */
  const used = new Set();
  let budget = maxChars;
  for (let i = 0; i < paragraphs.length; i += 1) {
    const paragraph = paragraphs[i];
    if (!matches(paragraph) || paragraph.length + 2 > budget) continue;
    selected.push(i);
    used.add(i);
    budget -= paragraph.length + 2;
  }
  for (let i = 0; i < paragraphs.length && budget > 0; i += 1) {
    if (used.has(i)) continue;
    const paragraph = paragraphs[i];
    if (paragraph.length + 2 > budget) break;
    selected.push(i);
    used.add(i);
    budget -= paragraph.length + 2;
  }
  selected.sort((a, b) => a - b);
  return selected.map((i) => paragraphs[i]).join('\n\n');
}

/**
 * @param {{
 *   kb: any,
 *   parse: { parseFile: Function, chunkText: Function },
 *   llm: any,
 *   queue?: any,
 *   history?: any,
 *   reindex?: Function,
 *   transcribeImage?: Function,
 *   logger?: { info: Function, warn: Function, error: Function },
 *   now?: () => Date,
 *   limits?: Partial<typeof DEFAULT_LIMITS>,
 * }} deps
 */
export function createIngest({
  kb,
  parse,
  llm,
  queue,
  history,
  reindex,
  transcribeImage,
  logger,
  now,
  limits,
} = /** @type {any} */ ({})) {
  if (!kb) throw makeError('INGEST_ABORTED', 'createIngest 需要 kb');
  if (!parse || typeof parse.parseFile !== 'function' || typeof parse.chunkText !== 'function') {
    throw makeError('INGEST_ABORTED', 'createIngest 需要 parse 模块（parseFile / chunkText）');
  }
  if (!llm || typeof llm.call !== 'function') throw makeError('INGEST_ABORTED', 'createIngest 需要 llm');

  const log = logger ?? NOOP_LOGGER;
  const clock = typeof now === 'function' ? now : () => new Date();
  const cfg = { ...DEFAULT_LIMITS, ...(limits ?? {}) };
  const configuredConcurrency = Math.max(1, Math.trunc(Number(cfg.concurrency) || 1));
  /** @type {Map<string, { done:number, total:number, tokens:{input:number,output:number} }>} */
  const runs = new Map();
  let runSeq = 0
  /** @type {string|null} */
  let conventionsCache = null;

  /**
   * 知识库根目录：约定 §5.10 的 Kb 没有 `root` 字段，优先 `kb.root`（测试桩），
   * 其次 `kb.status().root`，最后从 `kb.graphPath()` 反推。
   * @returns {string}
   */
  const root = () => {
    const direct = str(kb.root).trim();
    if (direct !== '') return direct;
    if (typeof kb.status === 'function') {
      try {
        const fromStatus = str(kb.status?.()?.root).trim();
        if (fromStatus !== '') return fromStatus;
      } catch {
        /* 忽略：继续尝试其它途径 */
      }
    }
    if (typeof kb.graphPath === 'function') {
      try {
        const graphPath = str(kb.graphPath()).trim();
        if (graphPath !== '') return path.dirname(path.dirname(graphPath));
      } catch {
        /* 忽略 */
      }
    }
    throw makeError('KB_NOT_FOUND', '无法确定知识库根目录：kb 需提供 root 或 status().root');
  };

  /** @param {string} message */
  const invalidPath = (message) => makeError('INGEST_INVALID_PATH', message, { path: message });
  /** @param {string} message @param {unknown} [details] */
  const aborted = (message, details) => makeError('INGEST_ABORTED', message, details);

  async function readConventions(kbRoot) {
    if (conventionsCache !== null) return conventionsCache;
    const own = path.join(kbRoot, 'AGENTS.md');
    if (await pathExists(own)) {
      conventionsCache = await readTextFile(own);
      return conventionsCache;
    }
    try {
      conventionsCache = await fs.readFile(TEMPLATE_AGENTS_PATH, 'utf8');
    } catch {
      conventionsCache = '';
    }
    return conventionsCache;
  }

  /** 读 manifest；缺失或损坏当空处理。 */
  async function readManifest(kbRoot) {
    try {
      const text = await readTextFile(path.join(kbRoot, MANIFEST_REL));
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if (!parsed.files || typeof parsed.files !== 'object') parsed.files = {};
        return parsed;
      }
    } catch {
      /* 缺失 / 非 JSON：当空 manifest */
    }
    return { files: {} };
  }

  /** 当前 bundle 快照（页面目录）。 */
  function readCatalog() {
    const bundle = typeof kb.bundle === 'function' ? kb.bundle() : null;
    const pages = Array.isArray(bundle?.pages) ? bundle.pages : [];
    /** @type {Map<string, any>} */
    const byId = new Map();
    for (const page of pages) if (page && typeof page.id === 'string') byId.set(page.id, page);
    if (bundle?.byId instanceof Map) for (const [id, page] of bundle.byId) byId.set(id, page);
    return { pages, byId, ids: new Set(byId.keys()) };
  }

  /** @param {any} catalog */
  function buildCatalogText(catalog) {
    const lines = [];
    for (const page of selectCatalogPages(catalog.pages, CATALOG_MAX_PAGES)) {
      lines.push(`${str(page.id)}｜${str(page.type)}｜${str(page.title)}｜${str(page.description)}`);
    }
    let text = lines.join('\n');
    while (text.length > CATALOG_MAX_CHARS && lines.length > 1) {
      lines.pop();
      text = lines.join('\n');
    }
    return `## 知识库页面目录（id｜type｜title｜description）\n${text || '（暂无页面）'}`;
  }

  /** @param {string} rawPath */
  function resolveSource(kbRoot, rawPath) {
    const input = str(rawPath).trim();
    if (input === '') throw invalidPath('没有给出资料路径');
    let rel = input.replace(/\\/g, '/');
    while (rel.startsWith('./')) rel = rel.slice(2);
    rel = rel.replace(/^\/+/, '');
    if (rel === '') throw invalidPath(`资料路径为空：${input}`);
    if (!rel.includes('/')) rel = `raw/${rel}`;
    else if (!rel.startsWith('raw/')) throw invalidPath(`只接受 raw/ 内的资料：${input}`);
    /** @type {string} */
    let abs;
    try {
      abs = resolveInRoot(kbRoot, rel);
    } catch (err) {
      throw invalidPath(`资料路径越界：${input}（${err?.message ?? err}）`);
    }
    const rawDir = path.resolve(kbRoot, 'raw');
    const absResolved = path.resolve(abs);
    if (absResolved !== rawDir && !absResolved.startsWith(rawDir + path.sep)) {
      throw invalidPath(`资料路径不在 raw/ 内：${input}`);
    }
    return {
      abs: absResolved,
      rel: toPosix(path.relative(path.resolve(kbRoot), absResolved)),
      name: path.basename(absResolved),
    };
  }

  /** 把页面的绝对路径（相对 root）算出来。 */
  function absOf(kbRoot, rel) {
    return resolveInRoot(kbRoot, rel);
  }

  /**
   * 本次 ingest 的 `raw/` 文件清单：`raw/` 下的相对路径（POSIX 分隔、含子目录、已排序），
   * 文件名原样（不做 Unicode / 大小写规整）。每次 ingest 只读一次；
   * `raw/` 不存在（或读不了）按空清单处理，不抛错。
   * @param {string} kbRoot
   * @returns {Promise<{ names:string[], files:Set<string> }>}
   */
  async function readRawFileNames(kbRoot) {
    /** @type {string[]} */
    let names;
    try {
      names = await listFilesRecursive(path.join(kbRoot, 'raw'));
    } catch {
      return { names: [], files: new Set() };
    }
    names = names.filter((name) => name !== '');
    return { names, files: new Set(names) };
  }

  /**
   * 规划阶段：单个分块 → 校验后的 plan。
   * @param {any} ctx
   * @param {string} chunkText
   * @param {number} chunkIndex
   * @param {number} chunkCount
   * @param {AbortSignal|undefined} signal
   */
  async function planChunk(ctx, chunkText, chunkIndex, chunkCount, signal) {
    const { catalog, conventions, sourceName, tokens } = ctx;
    const baseSystem = [PLAN_SYSTEM_PROMPT, conventions, buildCatalogText(catalog)].filter(Boolean).join('\n\n');
    let feedback = '';
    /** @type {{code:string, id?:string, message:string}[]} */
    let lastErrors = [];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const userParts = [
        `资料文件名：${sourceName}`,
        chunkCount > 1
          ? `这是长资料的第 ${chunkIndex + 1}/${chunkCount} 段，只规划本段支撑的页面；同一页面可能在多段里出现，以第一段为准。`
          : '',
        `原文开始\n${chunkText}\n原文结束`,
        feedback ? `上次输出有以下问题，必须逐条修正后重新输出完整 JSON：\n${feedback}` : '',
      ].filter(Boolean);
      /** @type {any} */
      let result;
      try {
        result = await timedModelCall(ctx.metrics, 'planning', () => llm.call({
          system: baseSystem,
          messages: [{ role: 'user', content: userParts.join('\n\n') }],
          maxTokens: cfg.maxTokens,
          timeoutMs: cfg.timeoutMs,
          signal,
          json: true,
          maxContinuations: 3,
        }));
      } catch (err) {
        if (/** @type {any} */ (err)?.code === 'LLM_BAD_JSON') {
          const coded = /** @type {any} */ (err);
          if (coded.truncated === true) {
            ctx.metrics.truncated += 1 + (Number(coded.continuations) || 0);
          }
          const limit = Number.isFinite(coded.maxTokens) ? `（已输出 ${Number(coded.outputTokens) || '?'} / 上限 ${coded.maxTokens} token）` : '';
          lastErrors = [{
            code: coded.truncated === true ? 'truncated' : 'bad-json',
            message: coded.truncated === true
              ? `输出被模型输出上限截断${limit}，JSON 没有写完。请压缩规划：合并页面、缩短 description，确保 JSON 完整收尾。`
              : `输出不是合法 JSON：${str(coded.message)}`,
          }];
          feedback = formatErrors(lastErrors);
          continue;
        }
        throw err;
      }
      tokens.input += Number(result?.usage?.input) || 0;
      tokens.output += Number(result?.usage?.output) || 0;
      ctx.metrics.truncated += Number(result?.continuations) || 0;
      if (result?.truncated) log.warn(`ingest: 规划输出被截断（第 ${chunkIndex + 1} 段），按截断内容校验`);
      const validated = validatePlan(result?.json, ctx);
      if (validated.errors.length > 0) {
        lastErrors = validated.errors;
        feedback = formatErrors(lastErrors);
        log.warn(`ingest: 规划校验失败（第 ${attempt + 1} 次）：${lastErrors.length} 条`);
        continue;
      }
      for (const pageError of validated.pageErrors) ctx.planErrors.push(pageError);
      return validated.pages;
    }
    throw aborted('规划阶段失败：模型输出连续两次无法通过校验', lastErrors);
  }

  /** @param {{code:string,id?:string,message:string}[]} errors */
  function formatErrors(errors) {
    return errors.map((e, i) => `${i + 1}. ${e.id ? `[${e.id}] ` : ''}${e.code}：${e.message}`).join('\n');
  }

  /**
   * 计划里的 `source.id` 优先于文件名 slug（模型知道资料语义，slug 对中文名会退化成哈希）。
   * 不合法（非 ASCII kebab / 超长）→ 保持文件名 slug，记一条 warn，不触发重试。
   * @param {unknown} rawSource
   * @param {any} ctx
   */
  function applyPlannedSource(rawSource, ctx) {
    const candidate = str(asObject(rawSource).id).trim();
    if (candidate === '') return;
    if (isValidSourceId(candidate)) {
      ctx.sourceId = candidate;
      return;
    }
    if (ctx.sourceIdWarned) return;
    ctx.sourceIdWarned = true;
    log.warn(
      `ingest: 计划里的 source.id 不合法（要 ASCII kebab 且 ≤ ${SOURCE_ID_MAX_LENGTH} 字符）：${candidate}，改用文件名 slug ${ctx.sourceSlug}`
    );
  }

  /**
   * 同一段规划里重复出现的同一 ID：合并成一条（links/conflicts 并集、op 以 update 优先、
   * title/description 取第一个非空）。不再当作会让整份中止的校验错误。
   * @param {any} target
   * @param {any} incoming
   */
  function mergePlannedPage(target, incoming) {
    if (incoming.op === 'update') target.op = 'update';
    if (str(target.title).trim() === '' && str(incoming.title).trim() !== '') target.title = incoming.title;
    if (str(target.description).trim() === '' && str(incoming.description).trim() !== '') {
      target.description = incoming.description;
    }
    for (const link of incoming.links) if (!target.links.includes(link)) target.links.push(link);
    for (const conflict of incoming.conflicts) {
      const seen = target.conflicts.some(
        (item) => item.with === conflict.with && item.topic === conflict.topic
      );
      if (!seen) target.conflicts.push(conflict);
    }
  }

  /**
   * 校验规划 JSON。结构性问题（id/type/目录/链接/op）→ 触发重试；
   * 与已有页面类型不一致 → 该页拒绝并进 errors，不影响其余页。
   * @param {any} json
   * @param {any} ctx
   */
  function validatePlan(json, ctx) {
    const { catalog } = ctx;
    /** @type {{code:string, id?:string, message:string}[]} */
    const errors = [];
    /** @type {{code:string, id?:string, message:string}[]} */
    const pageErrors = [];
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      errors.push({ code: 'bad-shape', message: '顶层必须是 JSON 对象' });
      return { pages: [], errors, pageErrors };
    }
    if (!Array.isArray(json.pages)) {
      errors.push({ code: 'bad-shape', message: '缺少 pages 数组' });
      return { pages: [], errors, pageErrors };
    }
    applyPlannedSource(json.source, ctx);
    /** @type {PlannedPage[]} */
    const pages = [];
    /** @type {Map<string, PlannedPage>} */
    const plannedById = new Map();
    for (const raw of json.pages) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        errors.push({ code: 'bad-page', message: 'pages[] 里有一项不是对象' });
        continue;
      }
      // 先做宽容规整（模型常带 .md 后缀、前导 /、大小写不一致或用同义词），再校验。
      const idRaw = str(raw.id).trim();
      const id = normalizePageRef(idRaw) ?? idRaw;
      const typeRaw = str(raw.type).trim();
      const type = PAGE_TYPES.find((candidate) => candidate.toLowerCase() === typeRaw.toLowerCase()) ?? typeRaw;
      const opRaw = str(raw.op).trim().toLowerCase();
      const op = OP_SYNONYMS[opRaw] ?? opRaw;
      const existing = catalog.byId.get(id);
      // 更新已有页面时，模型可以不重抄 title/description（回落已有值，不算错）。
      const updating = Boolean(existing) && op === 'update';
      /** @type {string[]} */
      const pageProblems = [];
      if (!isValidPageId(id)) pageProblems.push(`id 非法（要 <类型目录>/<ascii-kebab>，例如 case/wo-2026-0703）：${idRaw || '(空)'}`);
      if (!PAGE_TYPES.includes(type)) pageProblems.push(`type 非法（只能是 ${PAGE_TYPES.join(' / ')}）：${typeRaw || '(空)'}`);
      const dir = id.includes('/') ? id.split('/')[0] : '';
      if (PAGE_TYPES.includes(type) && dir !== TYPE_DIRS[type]) {
        pageProblems.push(`id 的目录段 ${dir || '(空)'} 与 type ${type} 不一致（应为 ${TYPE_DIRS[type]}/）`);
      }
      if (op !== 'create' && op !== 'update') pageProblems.push(`op 非法（只能是 create 或 update）：${str(raw.op) || '(空)'}`);
      let title = str(raw.title).trim();
      let description = str(raw.description).trim();
      if (title === '') {
        if (updating && str(existing.title).trim() !== '') {
          title = str(existing.title).trim();
          pageErrors.push({ code: 'title-fallback', id, message: '计划没给 title，沿用已有页面的标题' });
        } else pageProblems.push('title 为空');
      }
      if (description === '') {
        if (updating && str(existing.description).trim() !== '') {
          description = str(existing.description).trim();
          pageErrors.push({ code: 'description-fallback', id, message: '计划没给 description，沿用已有页面的描述' });
        } else pageProblems.push('description 为空');
      }
      if (raw.links !== undefined && !Array.isArray(raw.links)) pageProblems.push('links 必须是数组');
      /** @type {string[]} */
      const links = [];
      for (const link of Array.isArray(raw.links) ? raw.links : []) {
        const normalized = normalizePageRef(link);
        if (!normalized) {
          pageProblems.push(`links 里有非法 ID（要 <类型目录>/<ascii-kebab>）：${str(link)}`);
          continue;
        }
        links.push(normalized);
      }
      /** @type {{with:string, topic:string, claim:string, theirs:string}[]} */
      const conflicts = [];
      if (raw.conflicts !== undefined && !Array.isArray(raw.conflicts)) {
        pageProblems.push('conflicts 必须是数组');
      }
      for (const rawConflict of Array.isArray(raw.conflicts) ? raw.conflicts : []) {
        const conflict = asObject(rawConflict);
        const target = normalizePageRef(conflict.with);
        if (!target) {
          pageProblems.push(`conflicts[].with 不是合法页面路径：${str(conflict.with)}`);
          continue;
        }
        if (str(conflict.topic).trim() === '') {
          pageProblems.push(`conflicts[].topic 为空（对方 ${target}）`);
          continue;
        }
        conflicts.push({
          with: target,
          topic: str(conflict.topic).trim(),
          claim: str(conflict.claim).trim(),
          theirs: str(conflict.theirs).trim(),
        });
      }
      if (pageProblems.length > 0) {
        for (const message of pageProblems) errors.push({ code: 'bad-page', id: id || undefined, message });
        continue;
      }
      if (existing && str(existing.type) !== type) {
        pageErrors.push({
          code: 'type-mismatch',
          id,
          message: `计划类型 ${type} 与已有页面类型 ${str(existing.type)} 不一致，已拒绝该页`,
        });
        continue;
      }
      /** @type {PlannedPage} */
      const planned = {
        id,
        op: existing ? 'update' : op === 'update' ? 'create' : op,
        type,
        title,
        description,
        links: [...new Set(links)],
        conflicts,
      };
      const prior = plannedById.get(id);
      if (prior) {
        mergePlannedPage(prior, planned);
        pageErrors.push({ code: 'duplicate-merged', id, message: '同一段规划里重复出现同一 ID，已合并为一条' });
        continue;
      }
      if (!existing && op === 'update') {
        pageErrors.push({
          code: 'update-missing-target',
          id,
          message: '计划更新一个不存在的页面，已按新建处理',
        });
      }
      plannedById.set(id, planned);
      pages.push(planned);
    }
    return { pages, errors, pageErrors };
  }

  /**
   * 合并分块规划：同一 ID 合并成一条；links/conflicts 并集；op 取第一次。
   * @param {Map<string, any>} merged
   * @param {PlannedPage[]} pages
   * @param {number} chunkIndex
   */
  function mergePlan(merged, pages, chunkIndex) {
    for (const page of pages) {
      const existing = merged.get(page.id);
      if (!existing) {
        merged.set(page.id, { ...page, occurrences: 1, chunkIndices: [chunkIndex] });
        continue;
      }
      if (!existing.chunkIndices.includes(chunkIndex)) {
        existing.occurrences += 1;
        existing.chunkIndices.push(chunkIndex);
      }
      for (const link of page.links) if (!existing.links.includes(link)) existing.links.push(link);
      for (const conflict of page.conflicts) {
        const seen = existing.conflicts.some(
          (item) => item.with === conflict.with && item.topic === conflict.topic
        );
        if (!seen) existing.conflicts.push(conflict);
      }
    }
  }

  /**
   * 合并后收尾：过滤悬空 links、补「两边都写」的反向冲突、整理 plan 输出。
   * @param {Map<string, any>} merged
   * @param {any} catalog
   * @param {string} at
   */
  function finalizePlan(merged, catalog, at) {
    const planIds = new Set(merged.keys());
    const allowedLinks = new Set([...catalog.ids, ...planIds]);
    for (const page of merged.values()) {
      const kept = page.links.filter((link) => allowedLinks.has(link));
      if (kept.length !== page.links.length) {
        log.warn(`ingest: ${page.id} 的 links 有 ${page.links.length - kept.length} 条指向不存在的页面，已丢弃`);
      }
      page.links = kept;
    }
    // 冲突两边都写：对方也在本批 → 直接补一条反向的；对方不在本批 → 之后作为附带写入。
    for (const page of merged.values()) {
      for (const conflict of page.conflicts) {
        const targetId = conflict.with;
        if (!planIds.has(targetId) || targetId === page.id) continue;
        const target = merged.get(targetId);
        const exists = target.conflicts.some((item) => item.with === page.id && item.topic === conflict.topic);
        if (!exists) {
          target.conflicts.push({
            with: page.id,
            topic: conflict.topic,
            claim: conflict.theirs,
            theirs: conflict.claim,
          });
        }
      }
    }
    const publicPage = (page) => ({
      id: page.id,
      op: page.op,
      type: page.type,
      title: page.title,
      description: page.description,
      links: [...page.links],
      conflicts: page.conflicts.map((c) => ({ ...c, with: `${c.with}.md`, detected_at: at })),
    });
    const create = [];
    const update = [];
    for (const page of merged.values()) (page.op === 'create' ? create : update).push(publicPage(page));
    /** @type {{a:string,b:string,topic:string}[]} */
    const conflicts = [];
    const seen = new Set();
    for (const page of merged.values()) {
      for (const conflict of page.conflicts) {
        const key = [page.id, conflict.with].sort().join('|') + '|' + conflict.topic;
        if (seen.has(key)) continue;
        seen.add(key);
        conflicts.push({ a: page.id, b: conflict.with, topic: conflict.topic });
      }
    }
    return { create, update, conflicts };
  }

  /** 生成当前知识库页面的完整文件文本（用于 update 的输入）。 */
  async function readPageText(kbRoot, page) {
    try {
      return await readTextFile(absOf(kbRoot, page.path));
    } catch {
      return serializePage(page);
    }
  }

  /**
   * 写页阶段：单页的一次模型调用 + 盖章 + 校验（失败重试一次）。
   * @param {any} ctx
   * @param {any} planPage
   * @param {{ occurrence:number, chunkText:string, priorText:string|null, existingText:string|null, existingPage:any }} state
   * @param {AbortSignal|undefined} signal
   */
  async function writeOnePage(ctx, planPage, state, signal) {
    const { catalog, conventions, sourceId, sourceRel, sourceName, at, tokens, modelLabel, rawFileNames, rawFiles, planErrors } = ctx;
    // 防御：计划页的字段形状由规划阶段保证；万一被外部/旧状态弄脏，也不要让写页崩在 .map 上。
    const planLinks = Array.isArray(planPage.links) ? planPage.links : [];
    const planConflicts = Array.isArray(planPage.conflicts) ? planPage.conflicts : [];
    const needles = planLinks.map((link) => str(catalog.byId.get(link)?.title)).filter(Boolean);
    let excerpts = selectExcerpts(state.chunkText, planPage, { maxChars: EXCERPT_MAX_CHARS, needles });
    const baseSystem = [WRITE_SYSTEM_PROMPT, conventions].filter(Boolean).join('\n\n');
    const planBlock = `页面计划：\n${JSON.stringify(
      {
        id: planPage.id,
        type: planPage.type,
        title: planPage.title,
        description: planPage.description,
        links: planLinks,
        conflicts: planConflicts,
      },
      null,
      2
    )}`;
    const contextBlock = state.priorText
      ? `本页先前写好的内容（同一份资料前一段的结果，在此基础上增补，不要整页重写）：\n${state.priorText}`
      : state.existingText
        ? `本页已有内容（更新时保留正确内容，只增补与修正）：\n${state.existingText}`
        : '';
    let feedback = '';
    /** @type {{code:string,message:string}[]} */
    let lastErrors = [];
    // 告诉模型资料本身那条来源的规范 id：工具会把它写成 sources 第一条，模型的脚注必须用这个 id。
    // 不告诉的话模型会自己另起一个 id，工具按 resource 去重后脚注就悬空了（见 buildPage 的 unifyFootnoteId）。
    const sourceBlock = `资料本身的来源（工具会把它写成 sources 的第一条；给这份资料写脚注时用这个 id，不要另起 id）：\n${JSON.stringify(
      { id: sourceId, resource: `/${sourceRel}`, title: sourceName },
    )}`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const user = [
        planBlock,
        sourceBlock,
        contextBlock,
        `原文相关片段：\n${excerpts}`,
        state.occurrence > 0
          ? `注意：这是同一页面第 ${state.occurrence + 1} 次写入（长资料分段），以后一段内容为准。`
          : '',
        feedback ? `上次输出有以下问题，必须逐条修正：\n${feedback}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
      /** @type {any} */
      let result;
      try {
        result = await timedModelCall(ctx.metrics, 'writing', () => llm.call({
          system: baseSystem,
          messages: [{ role: 'user', content: user }],
          maxTokens: cfg.maxTokens,
          timeoutMs: cfg.timeoutMs,
          signal,
          json: true,
          maxContinuations: 3,
        }));
      } catch (err) {
        if (/** @type {any} */ (err)?.code === 'LLM_BAD_JSON') {
          const coded = /** @type {any} */ (err);
          if (coded.truncated === true) {
            // 写页撞上输出上限：点名「截断」并要求压缩，同时把原文片段减半，
            // 让模型少覆盖一点、把整页收进预算（比把同样的输入再要一次 JSON 有效）。
            ctx.metrics.truncated += 1 + (Number(coded.continuations) || 0);
            const limit = Number.isFinite(coded.maxTokens)
              ? `（已输出 ${Number(coded.outputTokens) || '?'} / 上限 ${coded.maxTokens} token）`
              : '';
            lastErrors = [{
              code: 'truncated',
              message: `输出被模型输出上限截断${limit}，JSON 没有写完。请压缩正文：合并重复小节、删掉套话与举例，保留必需的小节结构与脚注，并确保 JSON 完整收尾。`,
            }];
            excerpts = excerptHalf(excerpts);
          } else {
            lastErrors = [{ code: 'bad-json', message: `输出不是合法 JSON：${str(coded.message)}` }];
          }
          feedback = formatErrors(lastErrors);
          continue;
        }
        throw err;
      }
      tokens.input += Number(result?.usage?.input) || 0;
      tokens.output += Number(result?.usage?.output) || 0;
      ctx.metrics.truncated += Number(result?.continuations) || 0;
      const built = buildPage({
        modelOutput: result?.json,
        planPage,
        existingPage: state.existingPage,
        sourceId,
        sourceRel,
        sourceName,
        at,
        modelLabel,
        catalogIds: catalog.ids,
        knownLinks: new Set([...planLinks, ...catalog.ids]),
        rawFileNames,
        rawFiles,
        planErrors,
      });
      if (built.ok) return built;
      lastErrors = built.errors;
      feedback = formatErrors(lastErrors);
      log.warn(`ingest: ${planPage.id} 写页校验失败（第 ${attempt + 1} 次）：${formatErrors(lastErrors)}`);
    }
    throw aborted(`写页失败：${planPage.id} 连续两次未通过校验`, { id: planPage.id, errors: lastErrors });
  }

  /**
   * 合并模型输出 + 工具盖章，得到可落盘的 Page。
   * @param {any} opts
   */
  function buildPage({
    modelOutput,
    planPage,
    existingPage,
    sourceId,
    sourceRel,
    sourceName,
    at,
    modelLabel,
    catalogIds,
    knownLinks,
    rawFileNames,
    rawFiles,
    planErrors,
  }) {
    /** @type {{code:string, message:string}[]} */
    const errors = [];
    /** 被丢弃的模型来源（非致命）：校验通过、页面确实要写时才进 `errors` / `planErrors`。 */
    /** @type {{code:string, id:string, message:string}[]} */
    const droppedSources = [];
    const json = asObject(modelOutput);
    const modelFm = asObject(json.frontmatter);
    const safePlanLinks = Array.isArray(planPage.links) ? planPage.links : [];
    const safePlanConflicts = Array.isArray(planPage.conflicts) ? planPage.conflicts : [];
    let body = typeof json.body === 'string' ? json.body : '';
    if (body.trim() === '') errors.push({ code: 'empty-body', message: 'body 为空' });
    if (Object.keys(modelFm).length === 0) errors.push({ code: 'bad-shape', message: '缺少 frontmatter 对象' });

    // 已知键白名单；工具不许模型写的键一律丢弃。
    const fm = {};
    for (const key of ['tags', 'status', 'stale_after', 'sources', 'x-wiki-brain-conflicts']) {
      if (Object.prototype.hasOwnProperty.call(modelFm, key)) fm[key] = modelFm[key];
    }
    for (const forbidden of ['verified', 'generated', 'x-wiki-brain-content-hash']) {
      if (Object.prototype.hasOwnProperty.call(modelFm, forbidden)) {
        log.warn(`ingest: ${planPage.id} 的模型输出包含工具专属字段 ${forbidden}，已忽略`);
      }
    }

    fm.type = planPage.type;
    fm.title = planPage.title;
    fm.description = str(modelFm.description).trim() || planPage.description;
    const tags = Array.isArray(modelFm.tags) ? modelFm.tags.map((t) => str(t).trim()).filter(Boolean) : [];
    if (tags.length === 0) {
      const fallback = Array.isArray(existingPage?.tags) ? existingPage.tags.filter(Boolean) : [];
      if (fallback.length > 0) fm.tags = fallback;
      else errors.push({ code: 'missing-tags', message: 'tags 不能为空' });
    } else fm.tags = tags;
    if (str(fm.description).trim() === '') errors.push({ code: 'missing-description', message: 'description 不能为空' });

    const status = str(modelFm.status).trim();
    fm.status = status || str(existingPage?.status) || 'stable';
    if (!['stable', 'draft', 'deprecated'].includes(fm.status)) fm.status = 'stable';

    if (existingPage?.staleAfter) fm.stale_after = existingPage.staleAfter;
    if (modelFm.stale_after) fm.stale_after = modelFm.stale_after;

    // sources：资料本身排第一；模型补充与原有来源都按 resource 去重（同 resource 只留一条，
    // 优先保留工具生成的资料本身那条，数据形状见约定 §3.1）。
    /** @type {{id:string, resource:string, title:string}[]} */
    const sources = [{ id: sourceId, resource: `/${sourceRel}`, title: sourceName }];
    const sourceTaken = (id, resource) =>
      sources.some((item) => item.id === id || sourceResourceKey(item.resource) === sourceResourceKey(resource));
    /**
     * 去重丢掉了一条来源，但正文脚注还在引用它的 id → 把脚注统一到保留下来的那条的 id。
     * 不这样做的话页面必然报 `unknown-source-id`，重试一次仍失败就整份 ingest 中止（零写入）；
     * 这类「同一份资料两个 id」是模型很常见的写法，所以按非致命处理，记一条 `source-id-merged`。
     * @param {string} droppedId @param {string} keptId
     */
    const unifyFootnoteId = (droppedId, keptId) => {
      if (droppedId === keptId || !bodyCitesFootnote(body, droppedId)) return false;
      const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      body = body.replace(new RegExp(`\\[\\^${escape(droppedId)}\\]`, 'g'), `[^${keptId}]`);
      // 两条定义合并成一条：保留第一条，删掉后出现的重复定义行。
      const definition = new RegExp(`^\\[\\^${escape(keptId)}\\]:.*(?:\\n|$)`, 'gm');
      let seen = false;
      body = body.replace(definition, (line) => {
        if (seen) return '';
        seen = true;
        return line;
      });
      droppedSources.push({
        code: 'source-id-merged',
        id: planPage.id,
        message: `来源 ${droppedId} 与 ${keptId} 指向同一份资料，正文脚注已统一为 ${keptId}`,
      });
      log.warn(`ingest: ${planPage.id} 的来源 ${droppedId} 与 ${keptId} 同指一份资料，脚注已统一为 ${keptId}`);
      return true;
    };
    /** 去重命中时把被丢掉的 id 归到保留下来的那条上（正文引用了才需要）。 @param {string} id @param {string} resource */
    const mergeIntoKept = (id, resource) => {
      const kept = sources.find(
        (item) => item.id === id || sourceResourceKey(item.resource) === sourceResourceKey(resource),
      );
      if (kept) unifyFootnoteId(id, kept.id);
    };
    for (const rawSource of Array.isArray(modelFm.sources) ? modelFm.sources : []) {
      const source = asObject(rawSource);
      const id = str(source.id).trim();
      const resource = str(source.resource).trim();
      if (id === '' || resource === '') {
        errors.push({ code: 'bad-source', message: 'sources[] 项缺少 id 或 resource' });
        continue;
      }
      if (!isKnownSourceResource(resource, catalogIds)) {
        errors.push({
          code: 'bad-source-resource',
          message: `来源 ${id} 的 resource 必须是 /raw/… 或已存在的页面路径：${resource}`,
        });
        continue;
      }
      // 模型补的 `/raw/…` 必须指向 raw/ 里真实存在的文件（清单本次 ingest 只读一次）。
      // 不存在：正文引用了它 → 该页校验错误（走现有「反馈给模型重试一次」）；
      //         正文没引用 → 丢弃这条来源，记一条非致命 pageErrors，页面照常写。
      if (isRawSourceResource(resource) && !rawResourceExists(resource, rawFiles)) {
        if (bodyCitesFootnote(body, id)) {
          errors.push({
            code: 'bad-source-resource',
            message: missingRawSourceMessage(id, resource, rawFileNames),
          });
        } else {
          droppedSources.push({
            code: 'source-dropped',
            id: planPage.id,
            message: `来源 ${id} 的 ${resource} 在 raw/ 里不存在，正文也没有引用它，已丢弃`,
          });
          log.warn(`ingest: ${planPage.id} 的来源 ${resource} 在 raw/ 里不存在且正文未引用，已丢弃`);
        }
        continue;
      }
      if (sourceTaken(id, resource)) {
        mergeIntoKept(id, resource);
        continue;
      }
      sources.push({ id, resource, title: str(source.title).trim() || id });
    }
    // 更新时保留原有来源（脚注可能还引用它们），按 id / resource 去重。
    for (const existingSource of Array.isArray(existingPage?.sources) ? existingPage.sources : []) {
      const id = str(existingSource.id).trim();
      const resource = str(existingSource.resource).trim();
      if (id === '' || resource === '') continue;
      if (sourceTaken(id, resource)) {
        mergeIntoKept(id, resource);
        continue;
      }
      sources.push({ id, resource, title: str(existingSource.title).trim() || id });
    }
    fm.sources = sources;

    // generated：保留历史 + 追加本次（模型不能写）。
    const previousGenerated = Array.isArray(existingPage?.generated) ? existingPage.generated : [];
    fm.generated = [...previousGenerated, { by: `agent:${WRITE_MODEL_LABEL}/${modelLabel}`, at }];

    // 冲突：计划里的 + （更新时）原有冲突，按 with+topic 去重。
    /** @type {{with:string, topic:string, claim:string, theirs:string, detected_at:string}[]} */
    const conflicts = [];
    const conflictKey = (c) => `${normalizePageRef(c.with) ?? str(c.with)}|${str(c.topic)}`;
    for (const existingConflict of Array.isArray(existingPage?.conflicts) ? existingPage.conflicts : []) {
      const target = normalizePageRef(existingConflict.with);
      if (!target) continue;
      conflicts.push({
        with: `${target}.md`,
        topic: str(existingConflict.topic),
        claim: str(existingConflict.claim),
        theirs: str(existingConflict.theirs),
        detected_at: str(existingConflict.detected_at) || at,
      });
    }
    for (const conflict of safePlanConflicts) {
      const entry = {
        with: `${conflict.with}.md`,
        topic: conflict.topic,
        claim: conflict.claim,
        theirs: conflict.theirs,
        detected_at: at,
      };
      const key = conflictKey(entry);
      const index = conflicts.findIndex((item) => conflictKey(item) === key);
      if (index >= 0) conflicts[index] = entry;
      else conflicts.push(entry);
    }
    if (conflicts.length > 0) fm['x-wiki-brain-conflicts'] = conflicts;
    else delete fm['x-wiki-brain-conflicts'];

    // 更新已有页面：`verified`（保持原形状）与未知 frontmatter 键原样带回（约定 §3.2 / §5.13）。
    // 模型仍然写不了 verified / generated / 内容哈希 —— 这里带的是原页面已有的记录。
    if (existingPage) {
      const existingFm = asObject(existingPage.frontmatter);
      for (const key of Object.keys(existingFm)) {
        // 退役键（主题/领域）不随更新带回来：上一层写页时已丢弃，这里再挡一次。
        if (KNOWN_KEYS.includes(key) || LEGACY_KEYS.has(key)) continue;
        fm[key] = existingFm[key];
      }
      if (Object.prototype.hasOwnProperty.call(existingFm, 'verified')) {
        // 本次 generated.at 晚于复核 at → computeTrust 判「复核已失效」，不在 ingest 里删记录。
        fm.verified = existingFm.verified;
      }
    }

    let page;
    try {
      const text = `---\n${YAML.stringify(fm, { lineWidth: 0 })}---\n\n${body}`;
      page = parsePage(text, { path: pagePathFromId(planPage.id) });
    } catch (err) {
      errors.push({ code: 'bad-frontmatter', message: `frontmatter 序列化/解析失败：${err?.message ?? err}` });
      return { ok: false, errors };
    }
    page = withContentHash(page);

    // 额外校验（约定 §5.13）：正文链接、脚注定义、description/tags。
    const linkProblems = [];
    for (const link of page.links) {
      if (link.target && !knownLinks.has(link.target)) linkProblems.push(link.target);
    }
    for (const target of linkProblems) {
      errors.push({ code: 'bad-link', message: `正文链接指向计划外的页面：${target}` });
    }
    const footnoteIds = new Set(Object.keys(page.footnotes));
    for (const match of page.body.matchAll(/\[\^([^\]\n]+)\](?!:)/g)) footnoteIds.add(match[1]);
    const sourceIds = new Set(page.sources.map((source) => str(source.id)).filter(Boolean));
    for (const id of footnoteIds) {
      if (!sourceIds.has(id)) {
        errors.push({ code: 'unknown-source-id', message: `脚注 [^${id}] 不在 sources[].id 里` });
      } else if (!Object.prototype.hasOwnProperty.call(page.footnotes, id)) {
        errors.push({ code: 'missing-footnote-def', message: `脚注 [^${id}] 使用了但没有在文末定义` });
      }
    }
    if (page.tags.length === 0) errors.push({ code: 'missing-tags', message: 'tags 不能为空' });
    if (page.description.trim() === '') errors.push({ code: 'missing-description', message: 'description 不能为空' });
    const validation = validatePage(page);
    for (const error of validation.errors) {
      if (!errors.some((item) => item.code === error.code && item.message === error.message)) errors.push(error);
    }
    if (errors.length > 0) return { ok: false, errors };
    // 页面确实要写了，才把「丢弃的死来源」记进本次 ingest 的非致命 errors（失败重试时不留陈旧记录）。
    for (const dropped of droppedSources) {
      if (!planErrors.some((item) => item.code === dropped.code && item.id === dropped.id && item.message === dropped.message)) {
        planErrors.push(dropped);
      }
    }
    return { ok: true, page, text: serializePage(page) };
  }

  /** 图片占位页（无转写时）。 */
  function buildImagePlaceholderPage(kbRoot, source, at, catalog, sourceId) {
    const slug = slugFromName(source.name);
    const id = `source/${slug}`;
    const existing = catalog.byId.get(id);
    const fm = {
      type: 'Source',
      title: source.name,
      description: `图片资料占位页：${source.name}（待补描述）`,
      tags: ['图片'],
      status: 'draft',
      generated: [...(Array.isArray(existing?.generated) ? existing.generated : []), { by: 'agent:wiki-brain/ingest', at }],
      sources: [{ id: sourceId, resource: `/${source.rel}`, title: source.name }],
    };
    const body = `# ${source.name}\n\n（图片，待补描述）\n`;
    const page = withContentHash(parsePage(`---\n${YAML.stringify(fm, { lineWidth: 0 })}---\n\n${body}`, {
      path: pagePathFromId(id),
    }));
    return { id, page, text: serializePage(page), op: existing ? 'update' : 'create' };
  }

  /** 写 staging 状态文件（断点续跑用）。 */
  async function writeStagingState(stagingDir, state) {
    await ensureDir(stagingDir);
    await writeFileAtomic(path.join(stagingDir, '_state.json'), `${JSON.stringify(state, null, 2)}\n`);
  }

  function stagingFileName(pageId, occurrence) {
    return `${pageId.replace(/\//g, '__')}.${occurrence}.md`;
  }

  /**
   * 提交（临界区）：历史 → 页面 → reindex → log → manifest → 删 staging；
   * 任何一步失败按提交前记录的原字节回滚。
   * @param {any} ctx
   * @param {{ entries:{id:string, op:string, path:string, text:string, stagedFile?:string|null,
   *           intermediates?:string[]}[], stagingDir:string, sourceRel:string, sourceName:string,
   *           sourceHash:string, runId:string, conflictCount:number }} input
   */
  async function commit(ctx, input) {
    const enqueuedAt = performance.now();
    let commitStartedAt = null;
    const kbRoot = root();
    const at = formatAt(clock());
    const runTask = typeof queue?.run === 'function' ? (fn) => queue.run(fn, { label: 'ingest' }) : (fn) => fn();
    const task = runTask(async () => {
      commitStartedAt = performance.now();
      ctx.metrics.timingsMs.queueWait += commitStartedAt - enqueuedAt;
      /** 同路径去重（后者为准）。 */
      /** @type {Map<string, any>} */
      const byPath = new Map();
      for (const entry of input.entries) byPath.set(entry.path, entry);
      const entries = [...byPath.values()];

      /** @type {Map<string, string|null>} */
      const backups = new Map();
      const recordBackup = async (abs) => {
        if (backups.has(abs)) return;
        try {
          backups.set(abs, await fs.readFile(abs, 'utf8'));
        } catch (err) {
          if (/** @type {any} */ (err)?.code === 'ENOENT') backups.set(abs, null);
          else throw err;
        }
      };
      const indexPath = path.join(kbRoot, 'index.md');
      const logPath = path.join(kbRoot, 'log.md');
      const manifestPath = path.join(kbRoot, MANIFEST_REL);
      await recordBackup(indexPath);
      await recordBackup(logPath);
      await recordBackup(manifestPath);
      for (const entry of entries) await recordBackup(absOf(kbRoot, entry.path));

      /** @type {Record<string,string>} */
      const historyAt = {};
      try {
        // ① 历史快照（被更新的已有页面）。
        for (const entry of entries) {
          if (entry.op !== 'update' || typeof history?.snapshot !== 'function') continue;
          try {
            const snapshot = await history.snapshot(entry.id);
            if (snapshot?.at) historyAt[entry.id] = snapshot.at;
          } catch (err) {
            if (/** @type {any} */ (err)?.code !== 'WIKI_NOT_FOUND') throw err;
            // 计划后被外部删掉：按新建处理，快照跳过。
            entry.op = 'create';
          }
        }
        // ①b 长资料同一页多段写：中间版本也进历史（设计文档 §5.1「前者的版本进历史」）。
        for (const entry of entries) {
          if (!Array.isArray(entry.intermediates) || entry.intermediates.length === 0) continue;
          if (typeof history?.snapshot !== 'function') break;
          for (const intermediate of entry.intermediates) {
            await writeFileAtomic(absOf(kbRoot, entry.path), intermediate);
            try {
              await history.snapshot(entry.id);
            } catch (err) {
              if (/** @type {any} */ (err)?.code !== 'WIKI_NOT_FOUND') throw err;
            }
          }
        }
        const createCount = entries.filter((entry) => entry.op === 'create').length;
        const updateCount = entries.length - createCount;
        // ② 页面落盘：staging rename → 正式路径。
        for (const entry of entries) {
          const abs = absOf(kbRoot, entry.path);
          await ensureDir(path.dirname(abs));
          if (entry.stagedFile && (await pathExists(entry.stagedFile))) {
            try {
              await fs.rename(entry.stagedFile, abs);
              continue;
            } catch (err) {
              if (/** @type {any} */ (err)?.code !== 'EXDEV') throw err;
            }
          }
          await writeFileAtomic(abs, entry.text);
        }
        // ③ 重建索引与图谱（自愈重写 index.md）。
        if (typeof reindex === 'function') {
          const reindexStartedAt = performance.now();
          try {
            await reindex({ layout: 'incremental' });
          } finally {
            ctx.metrics.timingsMs.reindex += performance.now() - reindexStartedAt;
          }
        }
        // ④ 追加日志。
        await appendLog(kbRoot, {
          at,
          kind: 'Ingest',
          text: `${input.sourceName}：新增 ${createCount} 页，更新 ${updateCount} 页，标记 ${input.conflictCount} 处矛盾。`,
        });
        // ⑤ 写 manifest。
        const manifest = await readManifest(kbRoot);
        manifest.files[input.sourceRel] = {
          hash: input.sourceHash,
          ingestedAt: at,
          runId: input.runId,
          pages: entries.map((entry) => entry.id),
        };
        await writeFileAtomic(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
        // ⑥ 删本次 staging。
        await fs.rm(input.stagingDir, { recursive: true, force: true });
      } catch (err) {
        // 失败回滚：逐个恢复提交前的原字节（原本不存在的删掉）。
        for (const [abs, original] of backups) {
          try {
            if (original === null) await removeFileIfExists(abs);
            else await writeFileAtomic(abs, original);
          } catch (rollbackError) {
            log.error(`ingest: 回滚失败 ${abs}：${/** @type {any} */ (rollbackError)?.message ?? rollbackError}`);
          }
        }
        throw err;
      }
      return { at, historyAt };
    });
    try {
      return await task;
    } finally {
      if (commitStartedAt !== null) ctx.metrics.timingsMs.commit += performance.now() - commitStartedAt;
      else ctx.metrics.timingsMs.queueWait += performance.now() - enqueuedAt;
    }
  }

  /**
   * @param {string} rawPath
   * @param {{ dryRun?: boolean, signal?: AbortSignal }} [options]
   */
  async function runInternal(rawPath, { dryRun = false, signal } = {}, metrics = createRunMetrics()) {
    metrics.configuredConcurrency = configuredConcurrency;
    const sourceReadStartedAt = performance.now();
    const kbRoot = root();
    let source;
    let sourceHash;
    let runId;
    let manifest;
    let prior;
    try {
      source = resolveSource(kbRoot, rawPath);
      let stat;
      try {
        stat = await fs.stat(source.abs);
      } catch (err) {
        if (/** @type {any} */ (err)?.code === 'ENOENT') throw makeError('WIKI_NOT_FOUND', `资料不存在：${source.rel}`);
        throw err;
      }
      if (!stat.isFile()) throw makeError('WIKI_NOT_FOUND', `资料不是文件：${source.rel}`);

      const bytes = await fs.readFile(source.abs);
      sourceHash = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
      runId = `run-${sourceHash.slice(7, 19)}`;
      manifest = await readManifest(kbRoot);
      prior = manifest.files[source.rel];
    } finally {
      metrics.timingsMs.sourceRead += performance.now() - sourceReadStartedAt;
    }
    if (prior && prior.hash === sourceHash) {
      return {
        runId,
        path: source.rel,
        skipped: true,
        reason: 'hash-unchanged',
        plan: { create: [], update: [], conflicts: [] },
        written: [],
        errors: [],
        tokens: { input: 0, output: 0 },
        resumed: false,
        warnings: [],
        performance: metricsSnapshot(metrics),
      };
    }
    const parseStartedAt = performance.now();
    let parsed;
    try {
      parsed = await parse.parseFile(source.abs); // PARSE_* 原样抛出
    } finally {
      metrics.timingsMs.parse += performance.now() - parseStartedAt;
    }
    const warnings = Array.isArray(parsed?.warnings) ? [...parsed.warnings] : [];

    const prepareStartedAt = performance.now();
    let catalog;
    let rawFileNames;
    let rawFiles;
    let conventions;
    let at;
    let sourceId;
    let modelLabel;
    let tokens;
    let planErrors;
    let stagingDir;
    try {
      catalog = readCatalog();
      // raw/ 文件清单：本次 ingest 只读一次（不做 Unicode / 大小写规整），传给 buildPage 核对模型补的来源。
      ({ names: rawFileNames, files: rawFiles } = await readRawFileNames(kbRoot));
      conventions = await readConventions(kbRoot);
      at = formatAt(clock());
      sourceId = slugFromName(source.name);
      const selection = typeof llm.selection === 'function' ? llm.selection() : null;
      const model = str(selection?.model);
      modelLabel = model.split('/').pop() || 'unknown';
      metrics.model = selection ? { provider: str(selection.provider), model } : null;
      tokens = { input: 0, output: 0 };
      planErrors = [];
      stagingDir = path.join(kbRoot, STAGING_DIR, runId);
    } finally {
      metrics.timingsMs.prepare += performance.now() - prepareStartedAt;
    }

    /** @type {{runId:string,path:string,skipped:boolean,reason?:string,plan:any,written:any[],errors:any[],tokens:any,resumed:boolean,warnings:string[]}} */
    const result = {
      runId,
      path: source.rel,
      skipped: false,
      plan: { create: [], update: [], conflicts: [] },
      written: [],
      errors: planErrors,
      tokens,
      resumed: false,
      warnings,
    };

    const ctx = {
      catalog,
      conventions,
      sourceId,
      // 文件名 slug：计划里的 source.id 不合法时的回落值（警告文案里引用）。
      sourceSlug: sourceId,
      sourceRel: source.rel,
      sourceName: source.name,
      at,
      tokens,
      modelLabel,
      planErrors,
      rawFileNames,
      rawFiles,
      metrics,
    };

    // ---------------------------------------------------------------- 图片占位页
    let text = typeof parsed?.text === 'string' ? parsed.text : '';
    let imagePlaceholder = false;
    if (parsed?.kind === 'image') {
      let transcribed = null;
      if (typeof transcribeImage === 'function') {
        const transcriptionStartedAt = performance.now();
        metrics.imageTranscriptionCallbacks += 1;
        try {
          transcribed = await transcribeImage(source.abs);
        } catch (err) {
          log.warn(`ingest: 图片转写失败 ${source.rel}：${/** @type {any} */ (err)?.message ?? err}`);
          transcribed = null;
        } finally {
          metrics.timingsMs.transcription += performance.now() - transcriptionStartedAt;
        }
      }
      if (typeof transcribed === 'string' && transcribed.trim() !== '') {
        text = transcribed;
        warnings.push('图片已转写，待人工核对');
      } else imagePlaceholder = true;
    }

    if (imagePlaceholder) {
      const placeholder = buildImagePlaceholderPage(kbRoot, source, at, catalog, sourceId);
      const placeholderPlan = {
        id: placeholder.id,
        op: placeholder.op,
        type: 'Source',
        title: source.name,
        description: `图片资料占位页：${source.name}（待补描述）`,
        links: [],
        conflicts: [],
      };
      result.plan = {
        create: placeholder.op === 'create' ? [placeholderPlan] : [],
        update: placeholder.op === 'update' ? [placeholderPlan] : [],
        conflicts: [],
      };
      metrics.pagesPlanned = 1;
      if (dryRun) return result;
      const committed = await commit(ctx, {
        entries: [
          {
            id: placeholder.id,
            op: placeholder.op,
            path: pagePathFromId(placeholder.id),
            text: placeholder.text,
            stagedFile: null,
          },
        ],
        stagingDir,
        sourceRel: source.rel,
        sourceName: source.name,
        sourceHash,
        runId,
        conflictCount: 0,
      });
      result.written.push({
        id: placeholder.id,
        op: placeholder.op,
        ...(committed.historyAt[placeholder.id] ? { historyAt: committed.historyAt[placeholder.id] } : {}),
      });
      metrics.pagesWritten = result.written.length;
      return result;
    }

    // ---------------------------------------------------------------- 阶段一：规划
    setMetricPhase(metrics, 'planning');
    const chunks = parse.chunkText(text, { maxChars: cfg.maxChars });
    if (!Array.isArray(chunks) || chunks.length === 0) {
      throw makeError('PARSE_EMPTY', `资料没有可用的正文：${source.rel}`);
    }
    /** @type {Map<string, any>} */
    const merged = new Map();
    for (let index = 0; index < chunks.length; index += 1) {
      const pages = await planChunk(ctx, chunks[index], index, chunks.length, signal);
      mergePlan(merged, pages, index);
    }
    result.plan = finalizePlan(merged, catalog, at);
    metrics.pagesPlanned += merged.size;
    setMetricPhase(metrics, null);
    if (dryRun) return result;

    const plannedPages = [...merged.values()];
    runs.set(runId, { done: 0, total: plannedPages.length, tokens, seq: ++runSeq, pageId: null });

    // ---------------------------------------------------------------- 阶段二：写页
    setMetricPhase(metrics, 'writing');
    /** @type {any} */
    let resumeState = null;
    if (await pathExists(stagingDir)) {
      try {
        const state = JSON.parse(await readTextFile(path.join(stagingDir, '_state.json')));
        if (state?.sourceHash === sourceHash) resumeState = state;
      } catch {
        resumeState = null;
      }
    }
    const statePages = /** @type {Record<string, {planHash:string, occurrences:number}>} */ ({
      ...(resumeState?.pages ?? {}),
    });
    await writeStagingState(stagingDir, {
      runId,
      sourceHash,
      at,
      pages: statePages,
    });

    /** @type {Map<string, string>} */
    const finalText = new Map();
    /** @type {Map<string, string[]>} */
    const intermediates = new Map();
    let abortedError = null;
    let resumed = false;
    const size = Math.max(1, Math.min(cfg.concurrency, plannedPages.length));
    let cursor = 0;
    const workers = Array.from({ length: size }, async () => {
      while (!abortedError) {
        const index = cursor;
        cursor += 1;
        if (index >= plannedPages.length) return;
        const planPage = plannedPages[index];
        try {
          const existingPage = catalog.byId.get(planPage.id) ?? null;
          const existingText = existingPage ? await readPageText(kbRoot, existingPage) : null;
          const planHash = sha256(
            canonicalJson({
              id: planPage.id,
              op: planPage.op,
              type: planPage.type,
              title: planPage.title,
              description: planPage.description,
              links: Array.isArray(planPage.links) ? planPage.links : [],
              conflicts: Array.isArray(planPage.conflicts) ? planPage.conflicts : [],
              occurrences: planPage.occurrences,
            })
          );
          statePages[planPage.id] = { planHash, occurrences: planPage.occurrences };
          await writeStagingState(stagingDir, { runId, sourceHash, at, pages: statePages });
          const reused = resumeState?.pages?.[planPage.id]?.planHash === planHash;
          const occurrences =
            Number.isInteger(planPage.occurrences) && planPage.occurrences > 0 ? planPage.occurrences : 1;
          const chunkIndices = Array.isArray(planPage.chunkIndices) ? planPage.chunkIndices : [];
          /** @type {string[]} */
          const texts = [];
          for (let occurrence = 0; occurrence < occurrences; occurrence += 1) {
            const stagedFile = path.join(stagingDir, stagingFileName(planPage.id, occurrence));
            if (reused && (await pathExists(stagedFile))) {
              texts.push(await readTextFile(stagedFile));
              resumed = true;
              continue;
            }
            const chunkIndex = chunkIndices[occurrence] ?? 0;
            let built;
            try {
              built = await writeOnePage(
                ctx,
                planPage,
                {
                  occurrence,
                  chunkText: chunks[chunkIndex] ?? text,
                  priorText: occurrence > 0 ? texts[occurrence - 1] ?? null : null,
                  existingText: occurrence === 0 ? existingText : null,
                  existingPage,
                },
                signal
              );
            } catch (err) {
              const coded = /** @type {any} */ (err);
              if (typeof coded?.code === 'string' && coded.code !== '') throw err;
              // 未知异常（典型是 TypeError）：包成带页面 ID 与原始堆栈的错误，错误条/日志里能直接定位。
              const wrapped = makeError(
                'INGEST_PAGE_ERROR',
                `写页异常（${planPage.id}）：${coded?.message ?? err}`,
                { id: planPage.id, stack: typeof coded?.stack === 'string' ? coded.stack : '' }
              );
              throw wrapped;
            }
            await ensureDir(stagingDir);
            await writeFileAtomic(stagedFile, built.text);
            texts.push(built.text);
            const status = runs.get(runId);
            if (status) status.tokens = { ...tokens };
          }
          finalText.set(planPage.id, texts[texts.length - 1]);
          if (texts.length > 1) {
            /** @type {Map<string, string[]>} */ (intermediates).set(planPage.id, texts.slice(0, -1));
          }
          const status = runs.get(runId);
          if (status) {
            status.done += 1;
            status.pageId = planPage.id;
            status.tokens = { ...tokens };
          }
        } catch (err) {
          if (!abortedError) abortedError = err;
          return;
        }
      }
    });
    await Promise.all(workers);
    setMetricPhase(metrics, null);
    result.resumed = resumed;
    if (abortedError) throw abortedError;

    // ---------------------------------------------------------------- 附带写入（冲突对方页面）
    const counterpartStartedAt = performance.now();
    /** @type {{id:string, op:string, path:string, text:string, stagedFile:null}[]} */
    const counterpartEntries = [];
    try {
      /** @type {Map<string, {page:any, conflicts:any[]}>} */
      const counterpartMap = new Map();
      for (const planPage of plannedPages) {
        for (const conflict of Array.isArray(planPage.conflicts) ? planPage.conflicts : []) {
          const targetId = conflict.with;
          if (merged.has(targetId)) continue;
          const targetPage = catalog.byId.get(targetId);
          if (!targetPage) {
            log.warn(`ingest: 冲突对方页面不存在，跳过反面写入：${targetId}`);
            continue;
          }
          if (!counterpartMap.has(targetId)) counterpartMap.set(targetId, { page: targetPage, conflicts: [] });
          counterpartMap.get(targetId).conflicts.push({
            with: `/${pagePathFromId(planPage.id)}`,
            topic: conflict.topic,
            claim: conflict.theirs,
            theirs: conflict.claim,
            detected_at: at,
          });
        }
      }
      for (const [targetId, item] of counterpartMap) {
        const existingText = await readPageText(kbRoot, item.page);
        let page;
        try {
          page = parsePage(existingText, { path: pagePathFromId(targetId) });
        } catch (err) {
          throw aborted(`冲突对方页面无法解析：${targetId}`, [{ code: 'bad-page', id: targetId, message: str(/** @type {any} */ (err)?.message) }]);
        }
        /** @type {any[]} */
        const mergedConflicts = [];
        const seen = new Set();
        const push = (conflict) => {
          const key = `${normalizePageRef(conflict.with) ?? str(conflict.with)}|${str(conflict.topic)}`;
          if (seen.has(key)) return;
          seen.add(key);
          mergedConflicts.push(conflict);
        };
        for (const conflict of item.page.conflicts ?? []) {
          push({
            with: str(conflict.with),
            topic: str(conflict.topic),
            claim: str(conflict.claim),
            theirs: str(conflict.theirs),
            detected_at: str(conflict.detected_at) || at,
          });
        }
        for (const conflict of item.conflicts) push(conflict);
        const updated = withConflicts(page, mergedConflicts);
        counterpartEntries.push({
          id: targetId,
          op: 'update',
          path: pagePathFromId(targetId),
          text: serializePage(updated),
          stagedFile: null,
        });
      }
    } finally {
      metrics.timingsMs.counterpart += performance.now() - counterpartStartedAt;
    }

    // ---------------------------------------------------------------- 提交
    /** @type {{id:string, op:string, path:string, text:string, stagedFile:string|null, intermediates?:string[]}[]} */
    const entries = [];
    for (const planPage of plannedPages) {
      const textForPage = finalText.get(planPage.id);
      if (textForPage === undefined) continue;
      entries.push({
        id: planPage.id,
        op: planPage.op,
        path: pagePathFromId(planPage.id),
        text: textForPage,
        stagedFile: path.join(stagingDir, stagingFileName(planPage.id, planPage.occurrences - 1)),
        intermediates: intermediates.get(planPage.id) ?? [],
      });
    }
    entries.push(...counterpartEntries);
    const committed = await commit(ctx, {
      entries,
      stagingDir,
      sourceRel: source.rel,
      sourceName: source.name,
      sourceHash,
      runId,
      conflictCount: result.plan.conflicts.length,
    });
    for (const entry of entries) {
      result.written.push({
        id: entry.id,
        op: entry.op,
        ...(committed.historyAt[entry.id] ? { historyAt: committed.historyAt[entry.id] } : {}),
      });
    }
    result.tokens = tokens;
    metrics.pagesWritten = result.written.length;
    return result;
  }

  async function run(rawPath, options = {}) {
    const metrics = createRunMetrics();
    try {
      const result = await runInternal(rawPath, options, metrics);
      const summary = metricsSnapshot(metrics);
      result.performance = summary;
      if (typeof log.info === 'function') log.info({ event: 'ingest.performance', path: result.path, ...summary });
      return result;
    } catch (error) {
      const summary = metricsSnapshot(metrics);
      if (typeof log.info === 'function') log.info({ event: 'ingest.performance', path: str(rawPath), failed: true, ...summary });
      throw error;
    }
  }

  /**
   * 查一次 run 的进度。`runId` 省略时返回最近一次启动的 run（API 的 SSE 进度轮询用）。
   * @param {string} [runId]
   * @returns {{ runId:string, done:number, total:number, pageId:string|null, tokens:{input:number, output:number} } | null}
   */
  function status(runId) {
    const key = str(runId).trim();
    if (key === '') {
      let latest = null;
      for (const [id, entry] of runs) {
        if (latest === null || entry.seq > latest.entry.seq) latest = { id, entry };
      }
      if (latest === null) return null;
      return { runId: latest.id, done: latest.entry.done, total: latest.entry.total, pageId: latest.entry.pageId ?? null, tokens: { ...latest.entry.tokens } };
    }
    const entry = runs.get(key);
    if (!entry) return null;
    return { runId: key, done: entry.done, total: entry.total, pageId: entry.pageId ?? null, tokens: { ...entry.tokens } };
  }

  /** 删掉 `.wiki-brain/staging/` 下所有 run 目录，返回删除数量。 */
  async function cleanupStaging() {
    const dir = path.join(root(), STAGING_DIR);
    /** @type {any[]} */
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return 0;
    }
    let count = 0;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      await fs.rm(path.join(dir, entry.name), { recursive: true, force: true });
      count += 1;
    }
    return count;
  }

  return { run, status, cleanupStaging, PLAN_SYSTEM_PROMPT, WRITE_SYSTEM_PROMPT };
}

export default createIngest;
