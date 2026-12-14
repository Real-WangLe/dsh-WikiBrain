// FTS5 分节索引 + 关键词检索 + 一跳图扩展。
// 契约：设计约定文档 §3.5、§5.9。
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_LIMIT = 8;
const SNIPPET_MAX = 160;
/** 一跳扩展的得分衰减（§5.9）。保留常量供实验脚本使用。 */
const EXPANSION_FACTOR = 0.4;
/**
 * 扩展配额：只从得分最高的几个种子页扩展，每个种子最多带 2 个邻居。
 * 不设配额时，一个案件页能扩出十几个邻居，把直接命中挤出结果。
 */
const EXPANSION_SEEDS = 4;
const EXPANSION_PER_SEED = 2;
/** 结果里同一页最多占几个小节（避免一页吃掉整个 top-k）。 */
const MAX_SECTIONS_PER_PAGE = 2;
/** 2 字符关键词走 LIKE 时的固定小分。 */
const LIKE_SCORE = 0.5;

// 与 experiments/retrieval-compare.mjs 的 keywords() 保持一致的疑问词/虚词表。
const STOP_WORDS = /是不是|能不能|为什么|怎么办|怎么|如何|是否|什么|哪些|可以|请问|一下|时候|导致|造成|出现|会怎么样|怎么样/g;
const TOKEN_SEPARATORS = /[\s,，。？！、；：,.?!;:（）()“”"'·\-—]+/;
const ASCII_RUN = /[A-Za-z0-9]+|[\u4e00-\u9fff]+/g;

/** @typedef {{ pageId:string, anchor:string, sectionTitle:string, snippet:string, score:number }} SearchHit */
/** @typedef {{ info(...args:any[]):void, warn(...args:any[]):void, error(...args:any[]):void }} Logger */

const NOOP_LOGGER = { info() {}, warn() {}, error() {} };

/** @param {unknown} logger @returns {Logger} */
function normalizeLogger(logger) {
  if (!logger || typeof logger !== 'object') return NOOP_LOGGER;
  const noop = () => {};
  return {
    info: typeof logger.info === 'function' ? logger.info.bind(logger) : noop,
    warn: typeof logger.warn === 'function' ? logger.warn.bind(logger) : noop,
    error: typeof logger.error === 'function' ? logger.error.bind(logger) : noop
  };
}

/** @param {unknown} value @returns {string} */
function str(value) {
  return value == null ? '' : String(value);
}

/**
 * 问题 → 关键词：去疑问词，ASCII 词与 2–4 字中文词直接用，更长中文串切 3-gram，单字丢弃。
 * @param {string} q
 * @returns {string[]}
 */
function extractKeywords(q) {
  /** @type {Set<string>} */
  const out = new Set();
  const text = str(q).replace(STOP_WORDS, ' ');
  for (const part of text.split(TOKEN_SEPARATORS).filter(Boolean)) {
    for (const run of part.match(ASCII_RUN) ?? []) {
      const chars = [...run];
      if (/^[A-Za-z0-9]+$/.test(run)) {
        if (chars.length >= 2) out.add(run);
        continue;
      }
      if (chars.length >= 5) {
        for (let i = 0; i + 3 <= chars.length; i += 1) out.add(chars.slice(i, i + 3).join(''));
        continue;
      }
      if (chars.length >= 2) out.add(run);
    }
  }
  return [...out];
}

/**
 * 小节标题 → GitHub 风格锚点（中文保留原字符，去空白与标点）。
 * @param {string} title
 * @returns {string}
 */
function slugify(title) {
  return str(title)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s\u3000]+/gu, '')
    .replace(/\p{P}+/gu, '');
}

/**
 * 按 `#` 标题切分正文（忽略围栏代码块里的 `#`）。
 * @param {string} body
 * @returns {{ title:string, body:string }[]}
 */
function splitSections(body) {
  /** @type {{title:string, lines:string[]}[]} */
  const sections = [];
  /** @type {{title:string, lines:string[]}|null} */
  let current = null;
  let fenced = false;
  for (const line of str(body).split('\n')) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      fenced = !fenced;
      if (current) current.lines.push(line);
      continue;
    }
    const heading = fenced ? null : /^(#{1,6})[ \t]+(.*)$/.exec(line);
    if (heading) {
      if (current) sections.push(current);
      const title = heading[2].replace(/[ \t]+#+[ \t]*$/, '').trim();
      current = { title, lines: [] };
      continue;
    }
    if (current) current.lines.push(line);
  }
  if (current) sections.push(current);
  return sections
    .filter((section) => section.title !== '')
    .map((section) => ({ title: section.title, body: section.lines.join('\n').trim() }));
}

/**
 * 一页 → 索引行：首页一行（title + description）+ 每个 `#` 小节一行。
 * @param {any} page
 * @returns {{ anchor:string, title:string, body:string }[]}
 */
function rowsOf(page) {
  const title = str(page?.title);
  const description = str(page?.description);
  /** @type {{ anchor:string, title:string, body:string }[]} */
  const rows = [{ anchor: '', title, body: `${title} ${description}`.trim() }];
  const used = new Set(['']);
  for (const section of splitSections(page?.body)) {
    // 空正文的小节（常见于与页面标题同名的 `# 标题`）只重复首页行，丢掉以免白占检索名额。
    if (section.body.trim() === '') continue
    const base = slugify(section.title) || `section-${rows.length}`;
    let anchor = base;
    let suffix = 2;
    while (used.has(anchor)) {
      anchor = `${base}-${suffix}`;
      suffix += 1;
    }
    used.add(anchor);
    rows.push({ anchor, title: section.title, body: section.body });
  }
  return rows;
}

/**
 * 邻接表归一化：接受 `Map<id, Set<id>>`，也容忍普通对象 / 数组值。
 * @param {unknown} input
 * @returns {Map<string, Set<string>>}
 */
function normalizeAdjacency(input) {
  /** @type {Map<string, Set<string>>} */
  const map = new Map();
  if (!input || typeof input !== 'object') return map;
  const entries = input instanceof Map ? [...input.entries()] : Object.entries(input);
  for (const [id, neighbors] of entries) {
    const key = str(id);
    if (key === '') continue;
    /** @type {Set<string>} */
    const set = new Set();
    if (neighbors && typeof neighbors === 'object' && typeof (/** @type {any} */ (neighbors)[Symbol.iterator]) === 'function') {
      for (const neighbor of /** @type {Iterable<unknown>} */ (neighbors)) {
        const value = str(neighbor);
        if (value !== '' && value !== key) set.add(value);
      }
    }
    map.set(key, set);
  }
  return map;
}

/** @param {string} text */
function escapeLike(text) {
  return text.replace(/[\\%_]/g, (match) => `\\${match}`);
}

/** @param {string} text */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 小节正文 → 适合做摘要的纯文本（去链接/脚注/列表标记/行内代码）。
 * @param {string} markdown
 * @returns {string}
 */
function toSnippetText(markdown) {
  let text = str(markdown);
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/^\s*\[\^[^\]]+\]:[ \t]*/gm, '');
  text = text.replace(/\[\^[^\]]+\]/g, '');
  text = text.replace(/^\s*(?:[-*+]|\d+[.)])[ \t]+/gm, '');
  text = text.replace(/`{1,3}([^`\n]*)`{1,3}/g, '$1');
  return text.replace(/\s+/gu, ' ').trim();
}

/**
 * 用 `‹…›` 包住命中的关键词（一次扫描，避免嵌套）。
 * @param {string} text
 * @param {string[]} keywords
 */
function highlight(text, keywords) {
  if (keywords.length === 0) return text;
  const ordered = [...keywords].sort((a, b) => [...b].length - [...a].length);
  const pattern = new RegExp(ordered.map(escapeRegExp).join('|'), 'gi');
  // 相邻的 3-gram 命中（长中文串切出来的）合并成一段，读起来更像原始文本。
  return text.replace(pattern, (match) => `‹${match}›`).replace(/›‹/gu, '');
}

/**
 * 超长摘要截断到 160 字符，且不切断 `‹…›`。
 * @param {string} snippet
 */
function clampSnippet(snippet) {
  const chars = [...snippet];
  if (chars.length <= SNIPPET_MAX) return snippet;
  let text = chars.slice(0, SNIPPET_MAX).join('');
  if (text.lastIndexOf('‹') > text.lastIndexOf('›')) text = text.slice(0, text.lastIndexOf('‹'));
  text = text.replace(/\s+$/u, '');
  const trimmed = [...text];
  if (trimmed.length >= SNIPPET_MAX) {
    trimmed[SNIPPET_MAX - 1] = '…';
    return trimmed.join('');
  }
  trimmed.push('…');
  return trimmed.join('');
}

/**
 * 生成 ≤160 字符的摘要，命中词用 `‹…›` 包住。
 * @param {{ sectionTitle:string, body:string }} hit
 * @param {string[]} keywords
 * @returns {string}
 */
function makeSnippet(hit, keywords) {
  const text = toSnippetText(hit.body) || toSnippetText(hit.sectionTitle);
  const chars = [...text];
  const lower = text.toLowerCase();
  let index = -1;
  for (const keyword of keywords) {
    const at = lower.indexOf(keyword.toLowerCase());
    if (at !== -1 && (index === -1 || at < index)) index = at;
  }
  const focus = index === -1 ? 0 : [...text.slice(0, index)].length;
  const prefixMark = focus > 0 ? '…' : '';
  const budget = SNIPPET_MAX - prefixMark.length - 1;
  let start = Math.max(0, focus - Math.floor(budget / 3));
  let end = Math.min(chars.length, start + budget);
  start = Math.max(0, end - budget);
  const suffixMark = end < chars.length ? '…' : '';
  const snippet = `${start > 0 ? '…' : ''}${chars.slice(start, end).join('')}${suffixMark}`;
  return clampSnippet(highlight(snippet, keywords));
}

/**
 * 创建检索器。
 * @param {{ dbPath?: string, logger?: Logger }} [options]
 * @returns {{ rebuild(pages?: any[], adjacency?: unknown): void, query(q: string, opts?: { limit?: number, expand?: boolean }): SearchHit[], close(): void, count(): number }}
 */
export function createSearch({ dbPath, logger } = {}) {
  const log = normalizeLogger(logger);
  const target = typeof dbPath === 'string' && dbPath !== '' ? dbPath : ':memory:';
  if (target !== ':memory:') {
    mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
  }
  const db = new DatabaseSync(target);
  db.exec(
    "CREATE VIRTUAL TABLE IF NOT EXISTS sections USING fts5(page_id UNINDEXED, anchor, title, body, tokenize='trigram')"
  );

  const statements = {
    insert: db.prepare('INSERT INTO sections (page_id, anchor, title, body) VALUES (?, ?, ?, ?)'),
    match: db.prepare(
      'SELECT rowid AS row_id, page_id, anchor, title, body, bm25(sections, 0, 0, 3, 1) AS rank FROM sections WHERE sections MATCH ? ORDER BY rank'
    ),
    like: db.prepare(
      "SELECT rowid AS row_id, page_id, anchor, title, body FROM sections WHERE title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\'"
    ),
    home: db.prepare("SELECT rowid AS row_id, page_id, anchor, title, body FROM sections WHERE page_id = ? AND anchor = '' LIMIT 1"),
    count: db.prepare('SELECT count(*) AS total FROM sections')
  };

  /** @type {Map<string, Set<string>>} */
  let adjacency = new Map();
  /** 冲突对（pageId → 与它有矛盾的页面），用于「冲突边扩展」。 */
  /** @type {Map<string, Set<string>>} */
  let conflicts = new Map();
  let closed = false;

  /**
   * 整表重建：先 DELETE 再批量插入；邻接表同时换新。
   * @param {any[]} [pages]
   * @param {unknown} [adjacencyInput]
   * @param {unknown} [conflictInput]
   */
  function rebuild(pages = [], adjacencyInput = null, conflictInput = null) {
    const list = Array.isArray(pages) ? pages : [];
    adjacency = normalizeAdjacency(adjacencyInput);
    conflicts = normalizeAdjacency(conflictInput);
    db.exec('BEGIN');
    try {
      db.exec('DELETE FROM sections');
      for (const page of list) {
        const pageId = str(page?.id);
        if (pageId === '') continue;
        for (const row of rowsOf(page)) statements.insert.run(pageId, row.anchor, row.title, row.body);
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* 回滚失败就保持原样 */
      }
      throw err;
    }
  }

  /**
   * 检索：关键词 → MATCH/LIKE → bm25 → 一跳扩展 → 去重 → 前 limit 条。
   * @param {string} q
   * @param {{ limit?: number, expand?: boolean }} [opts]
   * @returns {SearchHit[]}
   */
  function query(q, { limit = DEFAULT_LIMIT, expand = true } = {}) {
    try {
      if (typeof q !== 'string' || q.trim() === '') return [];
      const max = Number(limit);
      if (!Number.isFinite(max) || max <= 0) return [];
      const keywords = extractKeywords(q);
      if (keywords.length === 0) return [];

      /** @type {string[]} */
      const long = [];
      /** @type {string[]} */
      const short = [];
      for (const keyword of keywords) (([...keyword].length >= 3) ? long : short).push(keyword);

      /** @type {Map<string, {pageId:string, anchor:string, sectionTitle:string, body:string, score:number}>} */
      const hits = new Map();
      const addHit = (row, score) => {
        const pageId = str(row?.page_id);
        const anchor = str(row?.anchor);
        if (pageId === '') return;
        const key = `${pageId}\u0000${anchor}`;
        const existing = hits.get(key);
        if (existing && existing.score >= score) return;
        hits.set(key, {
          pageId,
          anchor,
          sectionTitle: str(row?.title),
          body: str(row?.body),
          score
        });
      };

      if (long.length > 0) {
        // 每词双引号包裹并把内部 " 翻倍，避免 FTS5 把 NEAR/AND/* 当语法。
        const expression = long.map((keyword) => `"${keyword.replace(/"/g, '""')}"`).join(' OR ');
        for (const row of statements.match.all(expression)) addHit(row, -Number(row?.rank ?? 0));
      }
      for (const keyword of short) {
        const pattern = `%${escapeLike(keyword)}%`;
        for (const row of statements.like.all(pattern, pattern)) addHit(row, LIKE_SCORE);
      }

      if (expand) {
        // 扩展命中必须排在**所有直接命中之后**：先算出直接命中里的最低分，
        // 扩展分从它下面起算。旧实现用「种子分 × 0.4」，负数分数下邻居反而
        // 比直接命中还高，会把真正该出现的页面挤出 top-k。
        const directScores = [...hits.values()].map((hit) => hit.score);
        const floor = directScores.length ? Math.min(...directScores) : 0;

        // ① 冲突边扩展：命中页如果登记了「与某页矛盾」，把对手页也带进来——
        //    这正是「两页说法不一致」类问题的答案，关键词未命中对手页时也能召回。
        for (const seed of [...hits.values()]) {
          const opponents = conflicts.get(seed.pageId);
          if (!opponents) continue;
          let index = 0;
          for (const opponentId of opponents) {
            const row = statements.home.get(opponentId);
            if (!row) continue;
            addHit(row, floor - 0.5 - index * 0.001);
            index += 1;
          }
        }

        // ② 一跳图扩展：只从 top 种子扩，每个种子最多 2 个邻居，且一律低于直接命中。
        const seeds = [...hits.values()]
          .sort((a, b) => b.score - a.score || (a.pageId < b.pageId ? -1 : 1))
          .slice(0, EXPANSION_SEEDS);
        for (const seed of seeds) {
          const neighbors = adjacency.get(seed.pageId);
          if (!neighbors) continue;
          const picked = [...neighbors].sort().slice(0, EXPANSION_PER_SEED);
          let index = 0;
          for (const neighborId of picked) {
            const row = statements.home.get(neighborId);
            if (!row) continue;
            addHit(row, floor - 1 - index * 0.001);
            index += 1;
          }
        }
      }

      const sorted = [...hits.values()].sort(
        (a, b) =>
          b.score - a.score ||
          (a.pageId < b.pageId ? -1 : a.pageId > b.pageId ? 1 : 0) ||
          (a.anchor < b.anchor ? -1 : a.anchor > b.anchor ? 1 : 0)
      );
      // 页级配额：先保证「一页一个小节」把名额铺开（8 个名额尽量给 8 个不同页），
      // 还有空位再回头放同一页的第二个小节。旧实现按分数直接切，前 4 页就能吃掉 8 个名额。
      const topK = Math.floor(max);
      /** @type {typeof sorted} */
      const spread = [];
      const used = new Map();
      for (const hit of sorted) {
        if (used.has(hit.pageId)) continue;
        used.set(hit.pageId, 1);
        spread.push(hit);
        if (spread.length >= topK) break;
      }
      if (spread.length < topK) {
        for (const hit of sorted) {
          if (spread.includes(hit)) continue;
          const count = used.get(hit.pageId) || 0;
          if (count >= MAX_SECTIONS_PER_PAGE) continue;
          used.set(hit.pageId, count + 1);
          spread.push(hit);
          if (spread.length >= topK) break;
        }
      }
      spread.sort((a, b) => b.score - a.score);
      return spread.map((hit) => ({
        pageId: hit.pageId,
        anchor: hit.anchor,
        sectionTitle: hit.sectionTitle,
        snippet: makeSnippet(hit, keywords),
        score: hit.score
      }));
    } catch (err) {
      log.warn('检索失败，返回空结果', { query: q, message: err?.message ?? String(err) });
      return [];
    }
  }

  /** @returns {number} */
  function count() {
    try {
      return Number(statements.count.get()?.total ?? 0);
    } catch (err) {
      log.warn('检索行数读取失败', { message: err?.message ?? String(err) });
      return 0;
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    try {
      db.close();
    } catch (err) {
      log.warn('关闭检索库失败', { message: err?.message ?? String(err) });
    }
  }

  return { rebuild, query, close, count };
}
