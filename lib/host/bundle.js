// 扫描 OKF bundle：页面集合、边、统计、根 index.md 重算。
// 契约：设计约定文档 §3.3、§5.3。
import { createHash } from 'node:crypto';
import path, { posix } from 'node:path';
import { stat } from 'node:fs/promises';
import YAML from 'yaml';
import {
  listFilesRecursive,
  pathExists,
  readTextFile,
  resolveInRoot,
  toPosix
} from './fsx.js';
import {
  PAGE_TYPES,
  computeTrust,
  normalizeBody,
  parsePage,
  pageIdFromPath
} from './wiki.js';

/** @typedef {import('./wiki.js').Page} Page */

/**
 * @typedef {Object} Bundle
 * @property {string} root
 * @property {{ okf_version?:string, title:string, description:string }} index
 * @property {Page[]} pages
 * @property {Map<string,Page>} byId
 * @property {{source:string, target:string, kind:'link'|'source'}[]} edges
 * @property {Object} stats
 * @property {{code:string, id?:string, message:string}[]} problems
 */

const LINK_IGNORE = ['.wiki-brain', '.git', 'node_modules'];

/** @param {unknown} value */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @returns {string} */
function str(value) {
  return value == null ? '' : String(value);
}

/** @param {unknown} value @returns {Date} */
function toDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? new Date() : value;
  if (typeof value === 'number') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? new Date() : d;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? new Date() : d;
  }
  return new Date();
}

/** @param {unknown} value @returns {Date|null} */
function toDateOrNull(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** @param {unknown} now @returns {Date} */
function resolveNow(now) {
  const value = typeof now === 'function' ? now() : now;
  return value == null ? new Date() : toDate(value);
}

/** @param {string} message @param {string} code */
function errorWith(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * 路径是否算 concept 页（只看路径，§4）。
 * @param {string} rel
 * @returns {boolean}
 */
export function isConceptPath(rel) {
  if (typeof rel !== 'string' || rel === '') return false;
  const p = toPosix(rel).replace(/^\.\/+/, '');
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return false;
  if (!/\.md$/i.test(p)) return false;
  const segs = p.split('/');
  if (segs.some((seg) => seg === '' || seg.startsWith('.'))) return false;
  if (segs[0] === 'raw') return false;
  const base = segs[segs.length - 1];
  // index / log / AGENTS / README 是 bundle 的说明文件，不是知识页。
  if (base === 'index.md' || base === 'log.md' || base === 'AGENTS.md') return false;
  if (base.toLowerCase() === 'readme.md') return false;
  return true;
}

/** 取文件文本的正文部分（去掉 frontmatter）。 */
function bodyOfFile(text) {
  const match = /^---[ \t]*\n[\s\S]*?\n---[ \t]*\n?/.exec(text);
  return match ? text.slice(match[0].length) : text;
}

/**
 * 去掉 `.md`、开头的 `/`，得到资源指向的页面 ID（不是页面则 null）。
 * @param {string} resource
 * @param {string} [fromPath] 引用方页面路径（用于解析相对资源）
 */
function sourceResourcePageId(resource, fromPath = '') {
  const raw = toPosix(str(resource)).replace(/^\.\/+/, '');
  if (raw === '') return null;
  let id;
  if (raw.startsWith('/')) {
    id = raw.slice(1);
  } else {
    const dir = posix.dirname(toPosix(fromPath) || '.');
    id = posix.normalize(posix.join(dir, raw));
  }
  if (!/\.md$/i.test(id)) return null;
  const pageId = pageIdFromPath(id);
  if (pageId === '' || pageId.startsWith('../') || pageId === '..' || pageId.startsWith('/')) return null;
  return pageId;
}

/**
 * 扫描一个 bundle。
 * @param {string} root
 * @param {{ now?: Date|string|number|(() => Date) }} [opts]
 * @returns {Promise<Bundle>}
 */
export async function scanBundle(root, { now } = {}) {
  if (typeof root !== 'string' || root.trim() === '') {
    throw errorWith('WIKI_BAD_PATH', '知识库根路径为空');
  }
  const rootAbs = path.resolve(root);
  if (!(await pathExists(rootAbs))) {
    throw errorWith('KB_NOT_FOUND', `知识库不存在：${rootAbs}`);
  }
  const at = resolveNow(now);
  /** @type {{code:string, id?:string, message:string}[]} */
  const problems = [];

  const indexAbs = resolveInRoot(rootAbs, 'index.md');
  const indexExists = await pathExists(indexAbs);
  /** @type {Page|null} */
  let indexPage = null;
  if (indexExists) {
    try {
      indexPage = parsePage(await readTextFile(indexAbs), { path: 'index.md' });
    } catch (err) {
      problems.push({
        code: 'invalid-index',
        id: 'index.md',
        message: `index.md 解析失败：${err?.message ?? err}`
      });
      indexPage = null;
    }
  } else {
    problems.push({ code: 'index-missing', id: 'index.md', message: '缺少根 index.md' });
  }

  // 旧库 index.md 里可能还留着 x-wiki-brain-domains 主题词表：静默忽略（主题体系已退役），
  // 不报 problem、不阻断扫描；kb.reindex() 重写 index.md 时自然丢弃。
  const indexFm = indexPage?.frontmatter ?? {};

  /** @type {{okf_version?:string, title:string, description:string}} */
  const index = {
    okf_version:
      typeof indexFm.okf_version === 'string' && indexFm.okf_version !== ''
        ? indexFm.okf_version
        : '0.3',
    title:
      typeof indexFm.title === 'string' && indexFm.title.trim() !== ''
        ? indexFm.title
        : path.basename(rootAbs),
    description: typeof indexFm.description === 'string' ? indexFm.description : ''
  };

  const files = await listFilesRecursive(rootAbs, { ignore: LINK_IGNORE });
  /** @type {Page[]} */
  const pages = [];
  for (const rel of files) {
    if (!isConceptPath(rel)) continue;
    let abs;
    try {
      abs = resolveInRoot(rootAbs, rel);
    } catch (err) {
      problems.push({ code: err?.code ?? 'WIKI_BAD_PATH', id: pageIdFromPath(rel), message: str(err?.message) });
      continue;
    }
    let page;
    try {
      page = parsePage(await readTextFile(abs), { path: rel });
    } catch (err) {
      problems.push({
        code: 'invalid-page',
        id: pageIdFromPath(rel),
        message: `页面解析失败：${err?.message ?? err}`
      });
      continue;
    }
    page.trust = computeTrust(page, { now: at });
    pages.push(page);
  }
  pages.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const byId = new Map(pages.map((page) => [page.id, page]));
  /** @type {{source:string, target:string, kind:'link'|'source'}[]} */
  const edges = [];
  const seenEdges = new Set();
  const addEdge = (source, target, kind) => {
    if (!source || !target || source === target) return;
    if (!byId.has(source) || !byId.has(target)) return;
    const key = `${source}\u0000${target}\u0000${kind}`;
    if (seenEdges.has(key)) return;
    seenEdges.add(key);
    edges.push({ source, target, kind });
  };
  for (const page of pages) {
    for (const link of page.links) {
      if (link.target) addEdge(page.id, link.target, 'link');
    }
    for (const source of page.sources) {
      const target = sourceResourcePageId(source.resource, page.path);
      if (target) addEdge(page.id, target, 'source');
    }
  }

  let rawFileCount = 0;
  try {
    rawFileCount = (await listFilesRecursive(resolveInRoot(rootAbs, 'raw'), { ignore: LINK_IGNORE })).length;
  } catch {
    rawFileCount = 0;
  }

  /** @type {Bundle} */
  const bundle = {
    root: rootAbs,
    index,
    pages,
    byId,
    edges,
    stats: {},
    problems
  };
  bundle.stats = computeStats(bundle, { now: at, rawFileCount });

  if (indexPage) {
    const renderedBody = normalizeBody(bodyOfFile(renderIndex(bundle)));
    if (normalizeBody(indexPage.body) !== renderedBody) {
      problems.push({
        code: 'index-drift',
        id: 'index.md',
        message: 'index.md 正文与页面清单不一致，需要重算 index.md'
      });
    }
  }

  return bundle;
}

/** @param {Bundle} bundle @param {{ now: Date, rawFileCount: number }} opts */
function computeStats(bundle, { now, rawFileCount }) {
  const byType = {};
  for (const type of PAGE_TYPES) byType[type] = 0;
  const byLamp = { green: 0, yellow: 0, red: 0 };
  let stale = 0;
  let hashMismatch = 0;
  let verified = 0;
  let unverified = 0;
  for (const page of bundle.pages) {
    if (Object.prototype.hasOwnProperty.call(byType, page.type)) byType[page.type] += 1;
    const lamp = page.trust?.lamp;
    if (lamp === 'green' || lamp === 'yellow' || lamp === 'red') byLamp[lamp] += 1;
    const staleDate = toDateOrNull(page.staleAfter);
    if (staleDate && now.getTime() >= staleDate.getTime()) stale += 1;
    if (!page.hashMatches) hashMismatch += 1;
    if (page.trust?.tier === 'human-reviewed') verified += 1;
    else unverified += 1;
  }
  const pages = bundle.pages.length;
  return {
    pages,
    edges: bundle.edges.length,
    sources: rawFileCount,
    byType,
    byLamp,
    conflicts: findConflicts(bundle).length,
    stale,
    hashMismatch,
    verified,
    unverified,
    scaleLimit: 500,
    scaleWarning: pages > 500
  };
}

/** @param {string} text */
function markdownText(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

/** @param {string} text */
function markdownLabel(text) {
  return markdownText(text).replace(/[[\]]/g, '\\$&');
}

/**
 * 确定性重算根 index.md 全文。
 * @param {Bundle} bundle
 * @returns {string}
 */
export function renderIndex(bundle) {
  const index = bundle?.index ?? {};
  const title = str(index.title).trim() === '' ? '知识库' : str(index.title);
  const description = str(index.description);
  /** @type {Record<string, any>} */
  const fm = {
    okf_version: index.okf_version ?? '0.3',
    title,
    description
  };

  /** @type {string[]} */
  const lines = [`# ${markdownLabel(title)}`];
  if (description.trim() !== '') lines.push('', markdownText(description));
  const pages = Array.isArray(bundle?.pages) ? bundle.pages : [];
  for (const type of PAGE_TYPES) {
    const section = pages
      .filter((page) => page.type === type)
      .sort(
        (a, b) =>
          str(a.title).localeCompare(str(b.title), 'zh-Hans-CN') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      );
    if (section.length === 0) continue;
    lines.push('', `## ${type}`, '');
    for (const page of section) {
      const label = markdownLabel(page.title !== '' ? page.title : page.id);
      const note = markdownText(page.description);
      lines.push(note === '' ? `- [${label}](${page.path})` : `- [${label}](${page.path}) — ${note}`);
    }
  }
  const body = `${lines.join('\n')}\n`;
  return `---\n${YAML.stringify(fm, { lineWidth: 0 })}---\n\n${body}`;
}

/**
 * 所有 concept 文件 + raw 文件的 (path,size,mtimeMs) 排序后哈希。
 * @param {string} root
 * @returns {Promise<string>}
 */
export async function bundleFingerprint(root) {
  if (typeof root !== 'string' || root.trim() === '') {
    throw errorWith('WIKI_BAD_PATH', '知识库根路径为空');
  }
  const rootAbs = path.resolve(root);
  if (!(await pathExists(rootAbs))) {
    throw errorWith('KB_NOT_FOUND', `知识库不存在：${rootAbs}`);
  }
  const files = await listFilesRecursive(rootAbs, { ignore: LINK_IGNORE });
  const selected = files
    .filter((rel) => isConceptPath(rel) || rel === 'raw' || rel.startsWith('raw/'))
    .sort();
  /** @type {string[]} */
  const parts = [];
  for (const rel of selected) {
    const info = await stat(resolveInRoot(rootAbs, rel));
    parts.push(`${rel}\u0000${info.size}\u0000${Math.floor(info.mtimeMs)}`);
  }
  return `sha256:${createHash('sha256').update(parts.join('\n'), 'utf8').digest('hex')}`;
}

/**
 * 无向合并的邻接表（供检索一跳扩展）。
 * @param {Bundle} bundle
 * @returns {Map<string, Set<string>>}
 */
export function linkTargets(bundle) {
  /** @type {Map<string, Set<string>>} */
  const adjacency = new Map();
  for (const page of bundle?.pages ?? []) adjacency.set(page.id, new Set());
  for (const edge of bundle?.edges ?? []) {
    if (edge.source === edge.target) continue;
    adjacency.get(edge.source)?.add(edge.target);
    adjacency.get(edge.target)?.add(edge.source);
  }
  return adjacency;
}

/**
 * @param {Bundle} bundle
 * @param {Page} page
 * @param {string} withRaw
 * @returns {string|null}
 */
function conflictTargetId(bundle, page, withRaw) {
  const raw = toPosix(str(withRaw)).replace(/^\.\/+/, '');
  if (raw === '') return null;
  let id;
  if (raw.startsWith('/')) id = raw.slice(1);
  else id = posix.normalize(posix.join(posix.dirname(toPosix(page.path) || '.'), raw));
  if (!/\.md$/i.test(id)) return null;
  const pageId = pageIdFromPath(id);
  if (pageId === '' || pageId.startsWith('../') || pageId === '..') return null;
  return bundle.byId.has(pageId) ? pageId : null;
}

/**
 * 冲突邻接表（供检索的「冲突边扩展」）：pageId → 与之矛盾的页面集合。
 * @param {Bundle} bundle
 * @returns {Map<string, Set<string>>}
 */
export function conflictTargets(bundle) {
  /** @type {Map<string, Set<string>>} */
  const map = new Map();
  for (const conflict of findConflicts(bundle)) {
    if (!map.has(conflict.a)) map.set(conflict.a, new Set());
    if (!map.has(conflict.b)) map.set(conflict.b, new Set());
    map.get(conflict.a).add(conflict.b);
    map.get(conflict.b).add(conflict.a);
  }
  return map;
}

/**
 * 冲突对（按无序 (a,b) 去重）。
 * @param {Bundle} bundle
 * @returns {{a:string, b:string, topic:string, claim:string, theirs:string, detected_at?:string}[]}
 */
export function findConflicts(bundle) {
  /** @type {{a:string, b:string, topic:string, claim:string, theirs:string, detected_at?:string}[]} */
  const out = [];
  const seen = new Set();
  const pages = [...(bundle?.pages ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const page of pages) {
    for (const conflict of page.conflicts ?? []) {
      const other = conflictTargetId(bundle, page, conflict.with);
      if (!other || other === page.id) continue;
      const key = [page.id, other].sort().join('\u0000');
      if (seen.has(key)) continue;
      seen.add(key);
      /** @type {{a:string, b:string, topic:string, claim:string, theirs:string, detected_at?:string}} */
      const item = {
        a: page.id,
        b: other,
        topic: str(conflict.topic),
        claim: str(conflict.claim),
        theirs: str(conflict.theirs)
      };
      if (conflict.detected_at) item.detected_at = str(conflict.detected_at);
      out.push(item);
    }
  }
  return out;
}
