// 知识页的解析、序列化、链接/脚注、内容哈希与信任判定。
// 契约：设计约定文档 §3.1、§3.2、§4、§5.2。
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import YAML from 'yaml';
import { toPosix } from './fsx.js';

/**
 * @typedef {Object} Page
 * @property {string} id            概念 ID = 去掉 .md 的相对路径
 * @property {string} path          相对路径
 * @property {string} type          'Source'|'Entity'|'Concept'|'Procedure'|'Case'|'Overview'（或空串）
 * @property {string} title
 * @property {string} description
 * @property {string[]} tags
 * @property {string|null} status
 * @property {string|null} staleAfter
 * @property {Object} frontmatter   完整 YAML 对象（含未知键）
 * @property {string} body          规范化后的正文（不含 frontmatter）
 * @property {{text:string, href:string, target:string|null}[]} links
 * @property {Record<string,string>} footnotes
 * @property {{id:string, resource:string, title?:string, last_modified?:string}[]} sources
 * @property {{by:string, at:string}[]} generated
 * @property {{by:string, at:string}[]} verified
 * @property {{with:string, topic:string, claim:string, theirs:string, detected_at?:string}[]} conflicts
 * @property {string|null} contentHash
 * @property {boolean} hashMatches
 * @property {Trust} [trust]        bundle.js 扫描后附加
 */

/**
 * @typedef {Object} Trust
 * @property {'human-reviewed'|'machine-confirmed'|'unverified'} tier
 * @property {'green'|'yellow'|'red'} lamp
 * @property {string} label
 * @property {string} reason
 */

/** 页面类型，顺序即 index.md 的分节顺序。 */
export const PAGE_TYPES = ['Source', 'Entity', 'Concept', 'Procedure', 'Case', 'Overview'];

/** 类型 → 目录。 */
export const TYPE_DIRS = {
  Source: 'source',
  Entity: 'entity',
  Concept: 'concept',
  Procedure: 'procedure',
  Case: 'case',
  Overview: 'overview'
};

/** frontmatter 已知键（序列化时按此顺序在前）。 */
export const KNOWN_KEYS = [
  'type',
  'title',
  'description',
  'tags',
  'status',
  'generated',
  'verified',
  'stale_after',
  'x-wiki-brain-content-hash',
  'sources',
  'x-wiki-brain-conflicts'
];

const TYPE_DIR_SET = new Set(Object.values(TYPE_DIRS));
/**
 * 已退役的 frontmatter 键（主题/领域体系退役）。旧库里的这些键：
 * 解析时原样留在 `page.frontmatter` 里（不报错、不阻塞扫描），序列化时**静默丢弃**。
 * @type {Set<string>}
 */
export const LEGACY_KEYS = new Set(['x-wiki-brain-domain']);
const PAGE_ID_SEGMENT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FRONTMATTER_RE = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/;
const OPENING_RE = /^---[ \t]*\n/;

/** @param {unknown} value */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value */
function str(value) {
  return value == null ? '' : String(value);
}

/**
 * 页面 ID = 去掉 `.md` 的相对路径。
 * @param {string} rel
 * @returns {string}
 */
export function pageIdFromPath(rel) {
  const p = toPosix(str(rel)).replace(/^\.\/+/, '').replace(/^\/+/, '');
  return /\.md$/i.test(p) ? p.slice(0, -3) : p;
}

/**
 * 概念 ID 是否合法（ASCII kebab-case 段，不含 `..` / 绝对路径）。
 * @param {string} id
 * @returns {boolean}
 */
export function isValidPageId(id) {
  if (typeof id !== 'string' || id === '' || id.includes('\\')) return false;
  if (id.startsWith('/') || id.endsWith('/') || /^[A-Za-z]:/.test(id)) return false;
  const segs = id.split('/');
  if (segs.length === 0) return false;
  return segs.every((seg) => PAGE_ID_SEGMENT.test(seg));
}

/**
 * 概念 ID → 相对文件路径；非法 ID 抛 WIKI_BAD_PATH。
 * @param {string} id
 * @returns {string}
 */
export function pagePathFromId(id) {
  if (!isValidPageId(id)) {
    const err = new Error(`非法的概念 ID：${id}`);
    err.code = 'WIKI_BAD_PATH';
    throw err;
  }
  return `${id}.md`;
}

/**
 * 正文规范化（§4）：去 BOM、CRLF→LF、去行尾空白、3+ 连续空行压成 2、
 * 去首尾空行、末尾恰好一个 `\n`。
 * @param {string} body
 * @returns {string}
 */
export function normalizeBody(body) {
  let text = str(body);
  text = text.replace(/^\uFEFF/, '');
  text = text.replace(/\r\n?/g, '\n');
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/u, ''))
    .join('\n');
  text = text.replace(/\n{4,}/g, '\n\n\n');
  text = text.replace(/^\n+/, '').replace(/\n+$/, '');
  return text === '' ? '' : `${text}\n`;
}

/**
 * 正文内容哈希：`sha256(UTF8(normalizeBody(body)))`。
 * @param {string} body
 * @returns {string}
 */
export function computeContentHash(body) {
  return `sha256:${createHash('sha256').update(normalizeBody(body), 'utf8').digest('hex')}`;
}

/** @param {unknown} value @returns {unknown[]} */
function asArray(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

/** @param {unknown} value */
function normalizeTags(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value.map((t) => str(t)).filter((t) => t !== '');
  if (typeof value === 'string') return value.trim() === '' ? [] : [value];
  return [];
}

/** @param {unknown} value */
function normalizeSourceList(value) {
  return asArray(value)
    .filter((item) => isPlainObject(item))
    .map((item) => {
      /** @type {Record<string, unknown>} */
      const out = {};
      for (const key of ['id', 'resource', 'title', 'last_modified']) {
        if (item[key] !== undefined && item[key] !== null) out[key] = str(item[key]);
      }
      for (const key of Object.keys(item)) {
        if (!['id', 'resource', 'title', 'last_modified'].includes(key)) out[key] = item[key];
      }
      return out;
    });
}

/** @param {unknown} value @returns {{by:string, at:string}[]} */
function normalizeRecords(value) {
  return asArray(value)
    .filter((item) => isPlainObject(item) || typeof item === 'string')
    .map((item) => {
      if (typeof item === 'string') return { by: item, at: '' };
      /** @type {Record<string, unknown>} */
      const out = {};
      for (const key of ['by', 'at']) {
        if (item[key] !== undefined && item[key] !== null) out[key] = str(item[key]);
      }
      for (const key of Object.keys(item)) {
        if (!['by', 'at'].includes(key)) out[key] = item[key];
      }
      return out;
    });
}

/** @param {unknown} value */
function normalizeConflictList(value) {
  return asArray(value)
    .filter((item) => isPlainObject(item))
    .map((item) => {
      /** @type {Record<string, unknown>} */
      const out = {};
      for (const key of ['with', 'topic', 'claim', 'theirs', 'detected_at']) {
        if (item[key] !== undefined && item[key] !== null) out[key] = str(item[key]);
      }
      for (const key of Object.keys(item)) {
        if (!['with', 'topic', 'claim', 'theirs', 'detected_at'].includes(key)) out[key] = item[key];
      }
      return out;
    });
}

/** @param {unknown} value */
function normalizeTimestamp(value) {
  if (value == null) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === 'string') return value === '' ? null : value;
  if (typeof value === 'number') return new Date(value).toISOString();
  return null;
}

/**
 * 解析 Markdown 链接（`[[wikilink]]` 不算链接）。
 * @param {string} body
 * @param {{ path?: string }} [opts] 页面相对路径，用于解析相对链接
 * @returns {{text:string, href:string, target:string|null}[]}
 */
export function extractLinks(body, { path: pagePath } = {}) {
  /** @type {{text:string, href:string, target:string|null}[]} */
  const links = [];
  const text = str(body);
  const re = /(!?)\[([^\]]*)\]\(\s*([^()\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
  const dir = posix.dirname(toPosix(str(pagePath)) || '.');
  for (const match of text.matchAll(re)) {
    if (match[1] === '!') continue; // 图片不算页面链接
    const label = match[2] ?? '';
    const href = match[3] ?? '';
    if (href === '') continue;
    // 外部链接、协议相对链接、纯锚点：保留条目但 target 为 null。
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) || href.startsWith('//') || href.startsWith('#')) {
      links.push({ text: label, href, target: null });
      continue;
    }
    const clean = href.split('#')[0].split('?')[0];
    if (clean === '') {
      links.push({ text: label, href, target: null });
      continue;
    }
    let decoded = clean;
    try {
      decoded = decodeURIComponent(clean);
    } catch {
      /* 保留原样 */
    }
    if (!/\.md$/i.test(decoded)) {
      links.push({ text: label, href, target: null });
      continue;
    }
    let id;
    if (decoded.startsWith('/')) {
      id = decoded.slice(1);
    } else {
      id = posix.normalize(posix.join(dir === '' ? '.' : dir, decoded));
    }
    const target = pageIdFromPath(id);
    if (target === '' || target.startsWith('../') || target === '..' || target.startsWith('/')) {
      links.push({ text: label, href, target: null });
      continue;
    }
    links.push({ text: label, href, target });
  }
  return links;
}

/**
 * 脚注定义 → `{ id: 出处 }`（支持缩进续行）。
 * @param {string} body
 * @returns {Record<string,string>}
 */
export function extractFootnotes(body) {
  /** @type {Record<string,string>} */
  const notes = {};
  /** @type {string|null} */
  let current = null;
  for (const line of str(body).split('\n')) {
    const match = /^\[\^([^\]\n]+)\]:[ \t]*(.*)$/.exec(line);
    if (match) {
      current = match[1].trim();
      notes[current] = (match[2] ?? '').trim();
      continue;
    }
    if (current !== null && /^(?: {2,}|\t)/.test(line) && line.trim() !== '') {
      notes[current] = `${notes[current]} ${line.trim()}`.trim();
      continue;
    }
    if (line.trim() === '') current = null;
    else current = null;
  }
  return notes;
}

/** @param {string} message */
function invalidPage(message) {
  const err = new Error(message);
  err.code = 'WIKI_INVALID_PAGE';
  return err;
}

/**
 * 解析一页 Markdown（frontmatter + 正文）。
 * @param {string} text
 * @param {{ path?: string }} [opts]
 * @returns {Page}
 */
export function parsePage(text, { path: pagePath } = {}) {
  const input = str(text);
  const normalized = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  /** @type {Record<string, any>} */
  let frontmatter = {};
  let rawBody = normalized;
  if (OPENING_RE.test(normalized)) {
    const match = FRONTMATTER_RE.exec(normalized);
    if (!match) throw invalidPage('frontmatter 未闭合：缺少结束的 ---');
    let parsed;
    try {
      parsed = YAML.parse(match[1]);
    } catch (err) {
      throw invalidPage(`frontmatter YAML 解析失败：${err?.message ?? err}`);
    }
    if (parsed == null) parsed = {};
    if (!isPlainObject(parsed)) throw invalidPage('frontmatter 必须是 YAML 映射');
    frontmatter = parsed;
    rawBody = normalized.slice(match[0].length);
  }

  const relPath = pagePath == null ? '' : toPosix(str(pagePath)).replace(/^\.\/+/, '');
  const body = normalizeBody(rawBody);
  const tags = normalizeTags(frontmatter.tags);
  if (frontmatter.tags !== undefined) frontmatter.tags = tags;

  const contentHash =
    typeof frontmatter['x-wiki-brain-content-hash'] === 'string'
      ? frontmatter['x-wiki-brain-content-hash']
      : null;

  return {
    id: pageIdFromPath(relPath),
    path: relPath,
    type: frontmatter.type == null ? '' : str(frontmatter.type),
    title: str(frontmatter.title),
    description: str(frontmatter.description),
    tags,
    status: typeof frontmatter.status === 'string' && frontmatter.status !== '' ? frontmatter.status : null,
    staleAfter: normalizeTimestamp(frontmatter.stale_after),
    frontmatter,
    body,
    links: extractLinks(body, { path: relPath }),
    footnotes: extractFootnotes(body),
    sources: normalizeSourceList(frontmatter.sources),
    generated: normalizeRecords(frontmatter.generated),
    verified: normalizeRecords(frontmatter.verified),
    conflicts: normalizeConflictList(frontmatter['x-wiki-brain-conflicts']),
    contentHash,
    hashMatches: contentHash !== null && contentHash === computeContentHash(body)
  };
}

/**
 * 记录型字段的序列化形状：原本是对象且只有一条 → 对象；否则数组。
 * @param {{by:string, at:string}[]} entries
 * @param {unknown} previous
 */
function recordShapeValue(entries, previous) {
  if (entries.length === 0) return Array.isArray(previous) ? [] : undefined;
  if (entries.length === 1 && !Array.isArray(previous)) return entries[0];
  return entries;
}

/**
 * 序列化一页为完整文件文本（frontmatter + 规范化正文）。
 * @param {Page} page
 * @returns {string}
 */
export function serializePage(page) {
  const p = /** @type {any} */ (page ?? {});
  /** @type {Record<string, any>} */
  const fm = isPlainObject(p.frontmatter) ? p.frontmatter : {};
  const had = (key) => Object.prototype.hasOwnProperty.call(fm, key);
  /** @type {Record<string, any>} */
  const out = {};
  const put = (key, value) => {
    if (value !== undefined) out[key] = value;
  };

  const type = str(p.type) || str(fm.type);
  put('type', had('type') || type !== '' ? type : undefined);
  const title = typeof p.title === 'string' ? p.title : str(fm.title);
  put('title', had('title') || title !== '' ? title : undefined);
  const description = typeof p.description === 'string' ? p.description : str(fm.description);
  put('description', had('description') || description !== '' ? description : undefined);
  const tags = normalizeTags(p.tags !== undefined ? p.tags : fm.tags);
  put('tags', had('tags') || tags.length > 0 ? tags : undefined);

  const status = typeof p.status === 'string' ? p.status : fm.status;
  put('status', status === null ? undefined : status);

  const generated = normalizeRecords(p.generated ?? fm.generated);
  put('generated', recordShapeValue(generated, fm.generated));
  const verified = normalizeRecords(p.verified ?? fm.verified);
  put('verified', recordShapeValue(verified, fm.verified));

  const staleAfter = p.staleAfter ?? fm.stale_after;
  put('stale_after', staleAfter == null ? undefined : staleAfter);

  const contentHash = p.contentHash ?? fm['x-wiki-brain-content-hash'];
  put('x-wiki-brain-content-hash', contentHash == null ? undefined : contentHash);

  const sources = normalizeSourceList(p.sources ?? fm.sources);
  put('sources', had('sources') || sources.length > 0 ? sources : undefined);

  const conflicts = normalizeConflictList(p.conflicts ?? fm['x-wiki-brain-conflicts']);
  put(
    'x-wiki-brain-conflicts',
    had('x-wiki-brain-conflicts') || conflicts.length > 0 ? conflicts : undefined
  );

  for (const key of Object.keys(fm)) {
    if (KNOWN_KEYS.includes(key)) continue;
    // 退役键（主题/领域）不再写回：重写旧页时自然丢弃，不需要人工清理。
    if (LEGACY_KEYS.has(key)) continue;
    out[key] = fm[key];
  }

  const yamlText = YAML.stringify(out, { lineWidth: 0 });
  return `---\n${yamlText}---\n\n${normalizeBody(p.body)}`;
}

/** @param {string} by */
function isHuman(by) {
  return by.startsWith('human:');
}

/** @param {string} by */
function isMachine(by) {
  return by.startsWith('agent:') || by.startsWith('machine:');
}

/** @param {unknown} value @returns {Date|null} */
function toDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** @param {unknown} now @returns {Date} */
function resolveNow(now) {
  const value = typeof now === 'function' ? now() : now;
  return toDate(value) ?? new Date();
}

/** @param {{by:string, at:string}[]} records */
function pickLatest(records) {
  /** @type {{record:{by:string, at:string}, at:Date|null}|null} */
  let best = null;
  let bestTime = Number.NEGATIVE_INFINITY;
  /** @type {{by:string, at:string}|null} */
  let fallback = null;
  for (const record of records) {
    const date = toDate(record.at);
    if (!date) {
      fallback = record;
      continue;
    }
    if (date.getTime() >= bestTime) {
      bestTime = date.getTime();
      best = { record, at: date };
    }
  }
  return best ?? (fallback ? { record: fallback, at: null } : null);
}

/** @param {{by:string, at:string}[]} records */
function maxRecordDate(records) {
  /** @type {Date|null} */
  let max = null;
  for (const record of records) {
    const date = toDate(record.at);
    if (date && (!max || date.getTime() > max.getTime())) max = date;
  }
  return max;
}

/**
 * 计算信任信号灯（§3.2）。
 * @param {Page} page
 * @param {{ now?: Date|string|number|(() => Date), bodyChangedAt?: string }} [opts]
 * @returns {Trust}
 */
export function computeTrust(page, { now } = {}) {
  const p = /** @type {any} */ (page ?? {});
  const at = resolveNow(now);
  const generated = normalizeRecords(p.generated);
  const verified = normalizeRecords(p.verified);
  const conflicts = Array.isArray(p.conflicts) ? p.conflicts : [];
  // 没有记录哈希时 hashMatches 一律为 false（§3.2：无哈希页即使有人工复核也不会变绿）。
  const hashMatches =
    typeof p.hashMatches === 'boolean'
      ? p.hashMatches
      : p.contentHash != null && p.contentHash === computeContentHash(p.body);

  const staleDate = toDate(p.staleAfter);
  const stale = staleDate !== null && at.getTime() >= staleDate.getTime();
  const generatedAt = maxRecordDate(generated);
  const human = pickLatest(verified.filter((r) => isHuman(r.by)));
  const humanFresh =
    human !== null &&
    human.at !== null &&
    (generatedAt === null || human.at.getTime() >= generatedAt.getTime());
  const humanValid = human !== null && hashMatches && !stale && humanFresh;
  const machine = verified.some((r) => isMachine(r.by));
  const tier = humanValid ? 'human-reviewed' : machine ? 'machine-confirmed' : 'unverified';

  if (conflicts.length > 0) {
    return { tier, lamp: 'red', label: '有矛盾', reason: str(conflicts[0]?.topic) };
  }
  if (humanValid && human) {
    return {
      tier: 'human-reviewed',
      lamp: 'green',
      label: '已复核',
      reason: `由 ${human.record.by} 于 ${human.record.at} 复核`
    };
  }
  if (machine) {
    return {
      tier: 'machine-confirmed',
      lamp: 'yellow',
      label: '机器复核',
      reason: '机器复核按未复核处理'
    };
  }
  if (p.contentHash == null) {
    return { tier: 'unverified', lamp: 'yellow', label: '未记录哈希', reason: '页面没有 x-wiki-brain-content-hash' };
  }
  if (!hashMatches) {
    return { tier: 'unverified', lamp: 'yellow', label: '正文被手工修改', reason: '内容哈希与记录不符' };
  }
  if (stale) {
    return {
      tier: 'unverified',
      lamp: 'yellow',
      label: '已过期',
      reason: `stale_after = ${str(p.staleAfter)}`
    };
  }
  if (human !== null) {
    return { tier: 'unverified', lamp: 'yellow', label: '复核已失效', reason: '复核后正文被改写' };
  }
  return { tier: 'unverified', lamp: 'yellow', label: '未复核', reason: '' };
}

/** @param {unknown} resource */
function isValidSourceResource(resource) {
  const value = str(resource);
  if (!value.startsWith('/')) return false;
  const clean = value.slice(1);
  const segs = clean.split('/');
  if (segs.some((s) => s === '' || s === '..' || s === '.')) return false;
  if (segs[0] === 'raw') return segs.length >= 2;
  if (!TYPE_DIR_SET.has(segs[0])) return false;
  return /\.md$/i.test(clean) && segs.length >= 2;
}

/**
 * 校验页面是否可作为概念页写入（错误码见约定 §5.2）。
 * @param {Page} page
 * @param {{ knownIds?: Set<string>|string[] }} [opts]
 * @returns {{ ok:boolean, errors:{code:string, message:string}[] }}
 */
export function validatePage(page, { knownIds } = {}) {
  const p = /** @type {any} */ (page ?? {});
  /** @type {{code:string, message:string}[]} */
  const errors = [];
  const push = (code, message) => errors.push({ code, message });

  const type = str(p.type);
  if (type === '') push('missing-type', '缺少 type 字段');
  else if (!PAGE_TYPES.includes(type)) push('bad-type', `未知的 type：${type}`);
  if (str(p.title).trim() === '') push('missing-title', '缺少 title');
  if (str(p.description).trim() === '') push('missing-description', '缺少 description');
  if (str(p.body).trim() === '') push('empty-body', '正文为空');
  if (!isValidPageId(str(p.id))) push('bad-id', `非法的概念 ID：${p.id}`);

  const sources = normalizeSourceList(p.sources);
  const sourceIds = new Set(sources.map((s) => str(s.id)).filter((id) => id !== ''));
  /** @type {Set<string>} */
  const footnoteIds = new Set(Object.keys(p.footnotes ?? {}));
  for (const match of str(p.body).matchAll(/\[\^([^\]\n]+)\](?!:)/g)) footnoteIds.add(match[1]);
  for (const id of footnoteIds) {
    if (!sourceIds.has(id)) push('unknown-source-id', `脚注 [^${id}] 不在 sources[].id 里`);
  }
  for (const source of sources) {
    if (!isValidSourceResource(source.resource)) {
      push('bad-source-resource', `来源 ${str(source.id) || '?'} 的 resource 非法：${str(source.resource)}`);
    }
  }
  // knownIds 供调用方扩展校验（如冲突目标）；当前契约不要求据此报错。
  void knownIds;
  return { ok: errors.length === 0, errors };
}

/**
 * 返回新 Page（不可变）：generated 追加一条。
 * @param {Page} page
 * @param {{ by:string, at:string }} entry
 * @returns {Page}
 */
export function withGenerated(page, { by, at }) {
  const p = /** @type {any} */ (page ?? {});
  const generated = [...normalizeRecords(p.generated), { by: str(by), at: str(at) }];
  return { ...page, generated, frontmatter: withRecordKey(p, 'generated', generated) };
}

/**
 * 返回新 Page（不可变）：verified 追加一条。
 * @param {Page} page
 * @param {{ by:string, at:string }} entry
 * @returns {Page}
 */
export function withVerified(page, { by, at }) {
  const p = /** @type {any} */ (page ?? {});
  const verified = [...normalizeRecords(p.verified), { by: str(by), at: str(at) }];
  return { ...page, verified, frontmatter: withRecordKey(p, 'verified', verified) };
}

/** @param {any} page @param {string} key @param {{by:string, at:string}[]} entries */
function withRecordKey(page, key, entries) {
  const fm = isPlainObject(page.frontmatter) ? page.frontmatter : {};
  const value = recordShapeValue(entries, fm[key]);
  const next = { ...fm };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

/**
 * 返回新 Page：写入正确的内容哈希。
 * @param {Page} page
 * @returns {Page}
 */
export function withContentHash(page) {
  const p = /** @type {any} */ (page ?? {});
  const contentHash = computeContentHash(p.body);
  const fm = isPlainObject(p.frontmatter) ? p.frontmatter : {};
  return {
    ...page,
    contentHash,
    hashMatches: true,
    frontmatter: { ...fm, 'x-wiki-brain-content-hash': contentHash }
  };
}

/**
 * 返回新 Page：改 status（可带 superseded_by）。
 * @param {Page} page
 * @param {string} status
 * @param {{ supersededBy?: string|null }} [opts]
 * @returns {Page}
 */
export function withStatus(page, status, { supersededBy } = {}) {
  const p = /** @type {any} */ (page ?? {});
  const fm = { ...(isPlainObject(p.frontmatter) ? p.frontmatter : {}) };
  const nextStatus = str(status);
  fm.status = nextStatus;
  if (supersededBy !== undefined) {
    if (supersededBy === null) delete fm.superseded_by;
    else fm.superseded_by = str(supersededBy);
  }
  return { ...page, status: nextStatus, frontmatter: fm };
}

/**
 * 返回新 Page：替换冲突数组。
 * @param {Page} page
 * @param {{with:string, topic:string, claim:string, theirs:string, detected_at?:string}[]} conflicts
 * @returns {Page}
 */
export function withConflicts(page, conflicts) {
  const p = /** @type {any} */ (page ?? {});
  const list = normalizeConflictList(conflicts);
  const fm = { ...(isPlainObject(p.frontmatter) ? p.frontmatter : {}) };
  if (list.length === 0) delete fm['x-wiki-brain-conflicts'];
  else fm['x-wiki-brain-conflicts'] = list;
  return { ...page, conflicts: list, frontmatter: fm };
}
