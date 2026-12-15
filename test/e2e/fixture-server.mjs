// e2e 夹具：Node 静态服务器 + 假 API（内存数据来自 web/src/demo-data.js）。
// 用法：import { start, stop } from './fixture-server.mjs'; const { url } = await start();
//
// 覆盖 设计约定文档 §6 的全部路由；写操作只改内存，不落盘。
// 另外支持 `?kb=degraded`，让 /status 返回规模超限 + watcher 降级 + 队列忙，供界面提示行测试
// （队列忙应只通过 queue 字段暴露，不进入顶部告警提示行）。
// `/ask` 按 `mode`（library / general）与 `history` 模拟意图分类、依据继承、概括目录与通用解释。

import http from 'node:http';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  createDemoDb,
  demoStatus,
  demoGraph,
  demoPage,
  demoSearch,
  demoRaw,
  demoLint,
  demoDiagnostics,
  demoIngestRun,
  refreshDemoDb,
  DEMO_IMAGE_DATA_URI,
} from '../../web/src/demo-data.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, '../../web');

// 演示图片：直接复用 web/src/demo-data.js 的 DEMO_IMAGE_DATA_URI（SVG），
// 这样 /asset 在 API 模式下的详情观感与 ?demo=1 完全一致，也不必在仓库里再存一份二进制图。
const DEMO_IMAGE = Buffer.from(decodeURIComponent(DEMO_IMAGE_DATA_URI.split(',').slice(1).join(',')), 'utf8');

/** 夹具的可变设置（滑杆等需要读回）。 */
const fakeSettings = { cohesion: 1.5 };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

let current = null;
let db = createDemoDb();
let lastLint = null;
let lastAsk = null;
let histories = new Map();
let trash = [];
/** AI 会话记录（内存版，形状与 lib/host/ask-sessions.js 一致）。 */
let askSessions = [];
// F2：供 `/__fixture__/touch` 改写的 `status.watcher.lastEventAt`（null = 用 demoStatus 的默认值）。
let watcherLastEventAt = null;

const NOW_ISO = '2026-12-09T12:00:00+08:00';
const CURRENT_AT = '20261209T040000000Z';
const OLD_AT = '20261201T020000000Z';

// B2b：`/raw` 固定 3 个文件，其中 1 个已导入（供导入面板的列表与标记断言）。
const RAW_FILES = [
  { path: 'raw/推理引擎运维说明-2025示例版.md', size: 48211, mtime: '2026-11-30T16:20:00+08:00', initiallyIngested: true },
  { path: 'raw/案例-2026-0518.md', size: 1810, mtime: '2026-12-08T09:12:00+08:00', initiallyIngested: false },
  { path: 'raw/kv-cache-paging.png', size: 23840, mtime: '2026-11-20T15:00:00+08:00', initiallyIngested: false },
];

// 「开始使用」引导用：`?kb=none` 时模拟“root 下还没有知识库”，直到 /kb/create 或 /kb/demo 被调用。
let emptyWorld = false;
/** 内存里的知识库列表（/kb/list 与新建都改它）。 */
let kbs = [];

function rawList() {
  return RAW_FILES.map((file) => ({
    path: file.path,
    size: file.size,
    mtime: file.mtime,
    ingested: file.initiallyIngested || db.ingested?.has?.(file.path) === true,
  }));
}

/** 夹具的 lint 结果：在演示库结果上补一条 error 与 deep 建议，覆盖三种级别。 */
function fixtureLint({ deep = false } = {}) {
  const lint = demoLint(db);
  const findings = lint.findings.filter((finding) => finding.check !== 'missing-source-file');
  findings.push({
    check: 'missing-source-file',
    level: 'error',
    id: 'source/eval-notes',
    message: 'sources[].resource 指向的 raw/评测运维说明-2024示例版.md 不存在',
    detail: '把原始资料放回 raw/ 后重新索引，或删除这一条 sources。',
  });
  const summary = { errors: 0, todos: 0, hints: 0 };
  for (const finding of findings) {
    if (finding.level === 'error') summary.errors += 1;
    else if (finding.level === 'todo') summary.todos += 1;
    else summary.hints += 1;
  }
  return {
    at: NOW_ISO,
    findings,
    summary,
    deep: {
      suggestions: deep
        ? [
            {
              kind: 'conflict',
              pages: ['procedure/sop-batch', 'case/incident-2026-0518'],
              topic: '调参后是否需要重新压测',
              detail: '流程页要求参数变动后重新压测，案例记录没有压测；建议由人工确认哪一条适用于当前场景。',
            },
            {
              kind: 'missing',
              pages: ['entity/tool-call'],
              topic: '工具调用幂等性测试',
              detail: '工具调用领域缺少幂等性测试规范，建议补充资料后导入。',
            },
          ]
        : [],
    },
  };
}

// ───────────────────────── 响应工具 ─────────────────────────

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function apiError(res, status, code, message) {
  json(res, status, { ok: false, error: { code, message } });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 2 * 1024 * 1024) {
        reject(Object.assign(new Error('请求体过大'), { code: 'BAD_REQUEST' }));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data) return resolve(null);
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { code: 'BAD_REQUEST' }));
      }
    });
    req.on('error', reject);
  });
}

function sseStart(res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.flushHeaders?.();
}

function sseSend(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

// ───────────────────────── 假数据 ─────────────────────────

/**
 * 正文规范化：逐条镜像 `lib/host/wiki.js` 的 `normalizeBody`（去 BOM、CRLF→LF、去行尾空白、
 * 3+ 连续空行压成 2、去首尾空行、末尾恰好一个 `\n`）。
 * 夹具不 import 宿主模块，所以在这里保持同一语义；哈希不一致会让「依据继承」全部失效。
 */
function normalizeBody(body) {
  let text = String(body ?? '');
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

/** 正文哈希：与真宿主 `computeContentHash(page.body)` 同义，用于「解释/追问」继承上一轮依据。 */
function contentHashOf(page) {
  return 'sha256:' + createHash('sha256').update(normalizeBody(page?.body), 'utf8').digest('hex');
}

function pageLink(hit) {
  const page = demoPage(db, hit.pageId);
  return {
    id: hit.pageId,
    title: page?.title || hit.title,
    type: page?.type || hit.type,
    lamp: page?.trust.lamp || hit.lamp,
    label: page?.trust.label || hit.label,
    sections: [hit.sectionTitle],
    ...(page ? { contentHash: contentHashOf(page) } : {}),
  };
}

function askQuery(question) {
  let result = demoSearch(db, question, 3);
  if (result.hits.length) return result;
  // 整句检索命中不了时，去掉疑问词后再按关键词试一次（真实现由 search.js 做关键词抽取）。
  const simplified = question
    .replace(/[？?。！!，,、；;：:\s]+/g, ' ')
    .replace(/(怎么|如何|为什么|是什么|能不能|是否|一下|请问|排查|处理|解决|查|的|了|吗)/g, ' ')
    .trim();
  for (const term of simplified.split(/\s+/).filter((item) => item.length >= 2).slice(0, 3)) {
    result = demoSearch(db, term, 3);
    if (result.hits.length) return result;
  }
  return result;
}

function pageBasis(page, sections = []) {
  return {
    id: page.id,
    title: page.title,
    type: page.type,
    lamp: page.trust.lamp,
    label: page.trust.label,
    sections: sections.filter(Boolean),
    contentHash: contentHashOf(page),
  };
}

// ── 意图分类（与 lib/host/ask.js 的规则保持同一口径，只覆盖 e2e 需要的行为） ──

// 与 `lib/host/wiki.js` 的 PAGE_TYPES 同序：真 bundle 的 stats.byType 会为每个类型留一行（含 0 页类型），
// 概括目录照搬这一形状，否则 e2e 会把「真实服务端的 0 值行」当成夹具 bug。
const PAGE_TYPES = ['Source', 'Entity', 'Concept', 'Procedure', 'Case', 'Overview'];

const SUMMARY_RE = /(这个知识库|本知识库|这个库|库里有什么|库中有什么|都讲了什么|覆盖哪些主题|有哪些内容|总结|概括|知识库是什么|库是什么|what does this (?:knowledge )?base|summari[sz]e (?:the )?(?:knowledge )?base|what topics)/iu;
const EXPLAIN_RE = /(通俗|简单点|简单一些|看不懂|换个说法|解释一下|展开讲|举个例子|再详细|explain (?:more|simply)|in simpler terms|give (?:me )?an example)/iu;

function classifyIntent(question, history) {
  const text = String(question || '');
  if (SUMMARY_RE.test(text)) return 'summarize';
  if (EXPLAIN_RE.test(text)) return 'explain';
  // 与真宿主同一组前缀 / 后缀规则：英文追问与「有什么区别 / 那…呢 / what about…」都要识别。
  const followup =
    /^(?:那|那么|这个|它|上面|刚才|继续|还有|为什么|怎么|如何|再|具体|与此|和它|what about|and |why\b|how about|continue\b|what is the difference)/iu.test(text) ||
    /(?:有什么区别|有什么不同|那.+呢|what about .+\??)$/iu.test(text);
  return followup && Array.isArray(history) && history.length ? 'followup' : 'fact';
}

/**
 * 追问里是否点明了一个**新的具体实体**（如「那 GQA 呢」）。
 * 与真宿主 `followupEntity` 同一规则：只认拉丁字母/数字专名，中文代词式追问按代词处理。
 */
function followupEntity(text) {
  const value = String(text ?? '').trim();
  const tokens = value.match(/[A-Za-z][A-Za-z0-9._-]{1,}/gu) ?? [];
  const skip = new Set(['what', 'about', 'and', 'the', 'why', 'how', 'is', 'are', 'of', 'in', 'to', 'it', 'this', 'that']);
  for (const token of tokens) {
    if (!skip.has(token.toLowerCase())) return token;
  }
  return '';
}

/** 宽松比对形态（真宿主 `loose`）：去空白、去标点、小写。 */
function loose(text) {
  return String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/** 当前命中里，真正提到该实体的页面（真宿主在追问分支用同一过滤，避免拿无关命中冒充证据）。 */
function entityHits(hits, entity) {
  const needle = loose(entity);
  if (!needle) return [];
  return (Array.isArray(hits) ? hits : []).filter((hit) => {
    const page = demoPage(db, hit?.pageId);
    if (!page) return false;
    const haystack = loose([page.title, page.description, ...(page.tags ?? []), page.body].join(' '));
    return haystack.includes(needle);
  });
}

/**
 * 上一轮依据里仍然「哈希对得上」的页面（真宿主 `validInheritedIds` 的简化版）。
 * 这让 e2e 能锁住：basis 帧必须带 contentHash，前端追问时必须把 id + contentHash 带回来。
 */
function inheritedPages(history) {
  if (!Array.isArray(history) || history.length === 0) return [];
  const latest = history[history.length - 1];
  const pages = [];
  for (const item of Array.isArray(latest?.basis) ? latest.basis : []) {
    const id = String(item?.id || '').trim();
    const savedHash = String(item?.contentHash || '').trim();
    if (!id || !savedHash) continue;
    const page = db.pages.find((entry) => entry.id === id);
    if (!page || contentHashOf(page) !== savedHash) continue;
    if (pages.some((entry) => entry.id === id)) continue;
    pages.push(page);
    if (pages.length >= 8) break;
  }
  return pages;
}

/** 概括：只依据机器目录与代表页面，返回 catalog（页数 + 类型分布）。 */
function buildSummary() {
  const graph = demoGraph(db);
  const stats = graph.stats;
  // 与真 bundle 的 `computeStats` 一致：byType 先按 PAGE_TYPES 全量置 0，再累加实际页数；
  // 概括卡片会把这些 0 值行一起渲染出来（UI 不做过滤），e2e 断言也必须按 6 行来算。
  /** @type {Record<string, number>} */
  const byType = {};
  for (const type of PAGE_TYPES) byType[type] = 0;
  const livePages = db.pages.filter((page) => !page.deleted);
  for (const page of livePages) {
    if (Object.prototype.hasOwnProperty.call(byType, page.type)) byType[page.type] += 1;
  }
  const overview = livePages.find((page) => page.type === 'Overview') || livePages[0];
  const representatives = [];
  for (const page of livePages) {
    if (representatives.length >= 3) break;
    if (!overview || page.id === overview.id) continue;
    if (representatives.some((entry) => entry.type === page.type)) continue;
    representatives.push(page);
  }
  const pages = [overview, ...representatives].filter(Boolean).map((page) => pageBasis(page, []));
  const catalog = {
    title: db.kb.title,
    description: `机器目录：当前知识库共 ${stats.pages} 页。`,
    pages: stats.pages,
    byType,
  };
  const overviewId = overview?.id || pages[0]?.id;
  const typesInUse = PAGE_TYPES.filter((type) => byType[type] > 0).length;
  const answer = {
    verdict: 'ok',
    intent: 'summarize',
    steps: [],
    explanation: [
      {
        text: `当前知识库有 ${stats.pages} 个知识页，覆盖 ${typesInUse} 种页面类型。`,
        cite: [overviewId],
        kind: 'grounded',
      },
      {
        text: '这份概括来自机器目录与代表页面，不代表领域完整覆盖。',
        cite: [overviewId],
        kind: 'grounded',
      },
    ],
    catalog,
    used: [overviewId],
    basis: pages,
    tokens: { input: 480, output: 120 },
  };
  return {
    basis: { pages, rewritten: false, intent: 'summarize' },
    answer,
  };
}

/** 「讲通俗一些」：重读上一轮依据的当前正文，用 explanation 段落作答（可带类比赛）。 */
function buildExplain(question, history) {
  let source = inheritedPages(history);
  const inherited = source.length > 0;
  if (!source.length) {
    source = askQuery(question)
      .hits.map((hit) => db.pages.find((page) => page.id === hit.pageId))
      .filter(Boolean);
  }
  if (!source.length) return null;
  const pages = source.slice(0, 4).map((page) => ({
    ...pageBasis(page, []),
    ...(inherited ? { inherited: true } : {}),
  }));
  const first = pages[0].id;
  const second = pages[1]?.id || first;
  const answer = {
    verdict: 'ok',
    intent: 'explain',
    steps: [],
    explanation: [
      {
        text: '先用大白话说结论：显存打满时系统会先限流保护，避免整机 OOM，不是让服务带病继续跑。',
        cite: [first],
        kind: 'grounded',
      },
      {
        text: '再具体一点：先看错误码和发生时的请求形态，再按流程逐项检查，确认原因后才恢复全量。',
        cite: [second],
        kind: 'grounded',
      },
      {
        text: '可以把它想成家里的漏电保护：一有异常就先断电，确认安全后再逐路恢复。',
        cite: [],
        kind: 'analogy',
      },
    ],
    note: inherited ? '以上解释只依据上一轮引用过的页面。' : '以上解释依据本轮检索到的页面。',
    used: [first, second],
    basis: pages,
    tokens: { input: 720, output: 260 },
  };
  return {
    basis: {
      pages,
      rewritten: false,
      intent: 'explain',
      ...(inherited ? { inherited: true } : {}),
    },
    answer,
  };
}

/** 显式通用模式：不检索、不带引用，只回一段普通解释。 */
function buildGeneral(question) {
  return {
    basis: { pages: [], rewritten: false, intent: 'general' },
    answer: {
      verdict: 'ok',
      intent: 'general',
      steps: [],
      explanation: [],
      used: [],
      basis: [],
      generalText: `这里改用通用知识解释「${String(question || '').trim()}」：先说明概念，再给常见做法和适用限制。这段内容不来自本知识库，也没有引用。`,
      tokens: { input: 96, output: 48 },
    },
  };
}

/** 演示库里的冲突对（两侧都写了 x-wiki-brain-conflicts，这里按对去重）。 */
function conflictPairs() {
  const pairs = [];
  const seen = new Set();
  for (const page of db.pages) {
    for (const conflict of page.conflicts || []) {
      const otherId = String(conflict.with || '')
        .replace(/^\/+/, '')
        .replace(/\.md$/, '');
      const other = db.pages.find((item) => item.id === otherId);
      if (!other) continue;
      const key = [page.id, otherId].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push({
        topic: conflict.topic || '页面间存在矛盾',
        a: { id: page.id, quote: conflict.claim || '' },
        b: { id: other.id, quote: conflict.theirs || '' },
        basis: [pageBasis(page, ['矛盾']), pageBasis(other, ['矛盾'])],
      });
    }
  }
  return pairs;
}

function buildAsk(question, { mode = 'library', history = [] } = {}) {
  // 显式通用模式：用户点了「用通用知识解释」才走这里，不检索也不带引用。
  if (mode === 'general') return buildGeneral(question);

  // 错误分支：供 e2e 验证「错误卡片 + 重试」。
  if (/错误|失败|error/i.test(question)) {
    return { error: { message: '模型调用失败：夹具故意注入的错误（可重试）', retryable: true, code: 'LLM_RETRYABLE' } };
  }

  const intent = classifyIntent(question, history);
  if (intent === 'summarize') return buildSummary();
  if (intent === 'explain') {
    const explained = buildExplain(question, history);
    if (explained) return explained;
  }

  // 追问分支（镜像真宿主）：当前问题的命中排最前，上一轮依据只补充、去重，总数 ≤ 8。
  // 但「那 GQA 呢」这类**点了新实体**的追问必须先真正检索到该实体；检索不到就 not_found，
  // 绝不能拿上一轮页面冒充本轮证据。只有中文代词式追问才允许继承上一轮依据兜底。
  let entityMissing = false;
  let searchPages = [];
  if (intent === 'followup') {
    const entity = followupEntity(question);
    const inherited = inheritedPages(history).map((page) => ({ ...pageBasis(page, []), inherited: true }));
    const hits = entity ? entityHits(askQuery(question).hits, entity) : askQuery(question).hits;
    if (entity && hits.length === 0) {
      entityMissing = true;
    } else {
      const currentPages = hits.map(pageLink);
      const seen = new Set(currentPages.map((page) => page.id));
      searchPages = [...currentPages, ...inherited.filter((page) => !seen.has(page.id))].slice(0, 8);
      if (!searchPages.length) searchPages = inherited.slice(0, 8);
    }
  } else {
    searchPages = askQuery(question).hits.map(pageLink);
  }
  const wantsInsufficient = /不足|不知道|缺少/.test(question);
  const wantsConflict = /矛盾|冲突/.test(question);
  const wantsNotFound = /没有|不存在|查不到/.test(question);
  const pairs = wantsConflict ? conflictPairs() : [];

  let verdict;
  if (entityMissing) verdict = 'not_found';
  else if (wantsInsufficient) verdict = 'insufficient';
  else if (wantsConflict) verdict = pairs.length ? 'conflict' : searchPages.length ? 'ok' : 'not_found';
  else if (wantsNotFound) verdict = 'not_found';
  else verdict = searchPages.length ? 'ok' : 'not_found';

  let basisPages = verdict === 'not_found' ? [] : searchPages;
  let steps = [];

  if (verdict === 'ok') {
    const used = [...new Set(searchPages.map((page) => page.id))];
    steps = [
      { text: '先核对检索到的页面里的现象与触发条件。', cite: [used[0]] },
      { text: '再按对应流程逐项排查，并记录结果。', cite: used.slice(1) },
    ];
  } else if (verdict === 'conflict') {
    const seen = new Set();
    basisPages = [];
    for (const page of [...pairs.flatMap((pair) => pair.basis), ...searchPages]) {
      if (!page || seen.has(page.id)) continue;
      seen.add(page.id);
      basisPages.push(page);
    }
    basisPages = basisPages.slice(0, 8);
    steps = pairs.slice(0, 2).map((pair) => ({
      text: `两条依据的结论相反：${pair.topic}。先确认哪一条适用于当前工况。`,
      cite: [pair.a.id, pair.b.id],
    }));
  }

  const used = [...new Set(basisPages.map((page) => page.id))];
  const answer = {
    verdict,
    intent,
    steps,
    note:
      verdict === 'not_found'
        ? entityMissing
          ? `本轮没有检索到「${followupEntity(question)}」相关页面，不能用上一轮结论代替。`
          : '知识库里没有检索到相关页面。'
        : verdict === 'insufficient'
          ? '检索到的页面不足以支撑结论。'
          : '夹具里的占位答案，用于验证 SSE 两段式事件。',
    used,
    basis: basisPages,
    tokens: { input: 128, output: 64 },
  };
  if (verdict === 'insufficient') {
    answer.missing = ['相应主题的原始资料或案例（放进 raw/ 后导入）', '覆盖该问题的流程或案例'];
  }
  if (verdict === 'not_found') {
    answer.missing = ['与问题相关的原始资料，例如 raw/案例-YYYY-MMDD.md'];
  }
  if (verdict === 'conflict') {
    answer.conflicts = pairs.map(({ basis, ...rest }) => rest);
  }
  const inherited = basisPages.some((page) => page.inherited === true);
  return {
    basis: {
      pages: basisPages,
      rewritten: false,
      // 与真宿主一致：fact 的 basis 帧不加新字段，其余意图才带 intent / inherited。
      ...(intent !== 'fact' ? { intent } : {}),
      ...(inherited ? { inherited: true } : {}),
    },
    answer,
  };
}

function clampLimit(value, fallback = 8) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(1, Math.min(50, Math.trunc(number)));
}

// ───────────────────────── 历史版本 / 回收站 ─────────────────────────

function byteLength(text) {
  return Buffer.byteLength(String(text));
}

/** 上一版正文：比当前版本短，并带一行明显的旧版标记，便于 diff 与回滚断言。 */
function oldVersionText(page) {
  return `# ${page.title}\n\n## 旧版内容\n这是「${page.title}」的上一版正文，只记录了现象，缺少最新的排查步骤。\n`;
}

/** 每页造 2 个版本（当前 + 上一版）；删除的页面保留历史。 */
function seedHistories() {
  histories = new Map();
  for (const page of db.pages) {
    histories.set(page.id, [
      {
        at: CURRENT_AT,
        raw: page.body,
        size: byteLength(page.body),
        verified: (page.verified || []).map((entry) => ({ ...entry })),
      },
      {
        at: OLD_AT,
        raw: oldVersionText(page),
        size: byteLength(oldVersionText(page)),
        verified: [],
      },
    ]);
  }
}

function humanTrust(entry) {
  return {
    tier: 'human-reviewed',
    lamp: 'green',
    label: '已复核',
    reason: `由 ${entry?.by || 'human:fixture'} 于 ${entry?.at || NOW_ISO} 复核`,
  };
}

function unverifiedTrust(page) {
  if (page.hashMismatch) {
    return { tier: 'unverified', lamp: 'yellow', label: '正文被手工修改', reason: '内容哈希与记录不符' };
  }
  return { tier: 'unverified', lamp: 'yellow', label: '未复核', reason: '' };
}

// ───────────────────────── API 路由 ─────────────────────────

async function handleApi(req, res, route, searchParams) {
  const method = req.method;
  const kbParam = searchParams.get('kb') || null;

  if (method === 'GET' && route === '/status') {
    if (emptyWorld) {
      return apiError(res, 404, 'KB_NOT_FOUND', '知识库不可用：root 下还没有知识库');
    }
    const status = demoStatus(db, { kb: kbParam });
    // B2b：设置面板的知识库切换需要至少两个库；与 /kb/list 保持同一份数据。
    status.kbList = kbs.map((item) => ({ name: item.name, title: item.title }));
    // 真宿主 `GET /status` 的形状（lib/host/api.js）：counts 里**没有** byLamp，且 counts.unverified
    // 按信任层级统计（含红灯「有矛盾」页）。默认就按这个形状返回——P11 主路径测的正是前端
    // 从 graph.stats.byLamp 取数的真实回落；`?kb=with-bylamp` 才注入 counts.byLamp
    // （宿主将来若加上它，前端优先用它）。
    const stats = demoGraph(db).stats;
    status.counts.unverified = (stats.byLamp?.yellow ?? 0) + (stats.byLamp?.red ?? 0);
    if (kbParam === 'with-bylamp') status.counts.byLamp = { ...(stats.byLamp || {}) };
    if (watcherLastEventAt) status.watcher = { ...status.watcher, lastEventAt: watcherLastEventAt };
    return json(res, 200, status);
  }
  if (method === 'GET' && route === '/graph') {
    return json(res, 200, demoGraph(db));
  }
  if (method === 'GET' && route === '/page') {
    const id = searchParams.get('id') || '';
    const page = demoPage(db, id);
    if (!page) return apiError(res, 404, 'WIKI_NOT_FOUND', '页面不存在：' + id);
    return json(res, 200, { ok: true, page });
  }
  if (method === 'GET' && route === '/page/history') {
    const id = searchParams.get('id') || '';
    const at = searchParams.get('at');
    const versions = histories.get(id);
    if (!versions) return apiError(res, 404, 'WIKI_NOT_FOUND', '页面不存在或没有历史：' + id);
    if (!at) {
      return json(res, 200, {
        ok: true,
        id,
        versions: versions.map((version, index) => ({
          at: version.at,
          size: version.size,
          current: index === 0,
        })),
      });
    }
    const version = versions.find((item) => item.at === at);
    if (!version) return apiError(res, 404, 'WIKI_NOT_FOUND', '历史版本不存在：' + at);
    return json(res, 200, { ok: true, id, at, raw: version.raw });
  }
  if (method === 'GET' && route === '/asset') {
    const assetPath = searchParams.get('path') || '';
    if (!assetPath.startsWith('raw/') || assetPath.includes('..')) {
      return apiError(res, 400, 'WIKI_BAD_PATH', '只允许访问 raw/ 下的图片');
    }
    if (!/\.(png|jpe?g|webp|gif|svg)$/i.test(assetPath)) {
      return apiError(res, 400, 'WIKI_BAD_PATH', '不是支持的图片类型');
    }
    res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store', 'content-length': DEMO_IMAGE.length });
    return res.end(DEMO_IMAGE);
  }
  if (method === 'GET' && route === '/search') {
    const q = searchParams.get('q') || '';
    const limit = clampLimit(searchParams.get('limit'), 8);
    return json(res, 200, { ok: true, ...demoSearch(db, q, limit) });
  }
  if (method === 'POST' && route === '/ask') {
    const body = (await readBody(req)) || {};
    const question = String(body.question || '').trim();
    if (!question) return apiError(res, 400, 'BAD_REQUEST', 'question 不能为空');
    if (body.mode !== undefined && body.mode !== 'library' && body.mode !== 'general') {
      return apiError(res, 400, 'BAD_REQUEST', 'mode 只能是 library 或 general');
    }
    const mode = body.mode === 'general' ? 'general' : 'library';
    const history = Array.isArray(body.history) ? body.history : [];
    const result = buildAsk(question, { mode, history });
    lastAsk = result;
    if (body.stream === false) {
      if (result.error) return json(res, 502, { ok: false, error: result.error });
      return json(res, 200, { ok: true, ...result });
    }
    sseStart(res);
    if (result.error) {
      setTimeout(() => {
        sseSend(res, 'error', result.error);
        res.end();
      }, 150);
      return undefined;
    }
    sseSend(res, 'basis', result.basis);
    setTimeout(() => {
      sseSend(res, 'answer', result.answer);
      res.end();
    }, 600);
    return undefined;
  }
  if (method === 'POST' && route === '/ingest') {
    const body = (await readBody(req)) || {};
    const rawPath = String(body.path || '');
    if (!rawPath.startsWith('raw/') || rawPath.includes('..')) {
      return apiError(res, 403, 'INGEST_INVALID_PATH', '只接受 raw/ 内的文件');
    }
    const dryRun = body.dryRun === true;
    const result = demoIngestRun(db, rawPath, { dryRun });
    if (body.stream !== true) return json(res, 200, { ok: true, ...result });
    const pages = [...(result.plan.create || []), ...(result.plan.update || [])].map((page) => page.id);
    const total = Math.max(1, pages.length);
    sseStart(res);
    sseSend(res, 'progress', { done: 1, total, pageId: pages[0] || null, tokens: { input: result.tokens.input, output: 0 } });
    setTimeout(() => {
      sseSend(res, 'progress', { done: total, total, pageId: pages[total - 1] || null, tokens: result.tokens });
      sseSend(res, 'result', result);
      res.end();
    }, 220);
    return undefined;
  }
  if (method === 'GET' && route === '/ingest/status') {
    const runId = searchParams.get('runId') || '';
    if (runId !== 'fixture-run-1') return apiError(res, 404, 'NOT_FOUND', 'runId 不存在');
    return json(res, 200, { ok: true, runId, done: 1, total: 1, tokens: { input: 0, output: 0 } });
  }
  if (method === 'GET' && route === '/raw') {
    return json(res, 200, { ok: true, files: rawList() });
  }
  if (method === 'GET' && route === '/raw/file') {
    const rel = String(searchParams.get('path') || '').trim();
    if (!rel.startsWith('raw/') || rel.includes('..')) {
      return apiError(res, 403, 'WIKI_BAD_PATH', '不允许路径越界：' + rel);
    }
    const hit = RAW_FILES.find((file) => file.path === rel);
    if (!hit) return apiError(res, 404, 'NOT_FOUND', '文件不存在：' + rel);
    const isText = /\.(md|markdown|txt|csv|json|log|ya?ml|html?)$/i.test(rel);
    if (!isText) {
      return json(res, 200, {
        ok: true,
        data: { path: rel, kind: 'binary', bytes: hit.size, mtime: hit.mtime, truncated: false, text: '', note: '该类型不支持在线预览' },
      });
    }
    const body = [
      '# ' + path.posix.basename(rel),
      '',
      '这是夹具里的原始资料正文（示例内容，用于验证「点文件看内容」）。',
      '',
      '- 第一条：资料原样保留，不做改写。',
      '- 第二条：编译后的知识页由模型整理。',
      '',
    ].join('\n');
    return json(res, 200, {
      ok: true,
      data: { path: rel, kind: 'text', bytes: hit.size, mtime: hit.mtime, truncated: false, text: body },
    });
  }
  if (method === 'GET' && route === '/ask/sessions') {
    const id = String(searchParams.get('id') || '').trim();
    if (!id) {
      const list = askSessions
        .slice()
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
        .map((item) => ({
          id: item.id,
          title: item.title,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
          count: item.messages.length,
        }));
      return json(res, 200, { ok: true, sessions: list });
    }
    const hit = askSessions.find((item) => item.id === id);
    if (!hit) return apiError(res, 404, 'NOT_FOUND', '会话不存在：' + id);
    return json(res, 200, { ok: true, session: { ...hit } });
  }
  if (method === 'POST' && route === '/ask/sessions') {
    const body = (await readBody(req)) || {};
    if (!Array.isArray(body.messages)) return apiError(res, 400, 'BAD_REQUEST', 'messages 必须是数组');
    const now = new Date().toISOString();
    const id = String(body.id || 'fixture-session-' + (askSessions.length + 1));
    const messages = body.messages.slice(-200);
    const hit = askSessions.find((item) => item.id === id);
    if (hit) {
      hit.messages = messages;
      if (body.title) hit.title = String(body.title);
      hit.updatedAt = now;
      return json(res, 200, {
        ok: true,
        session: { id, title: hit.title, createdAt: hit.createdAt, updatedAt: now, count: messages.length, created: false },
      });
    }
    const created = { id, title: String(body.title || '未命名会话'), createdAt: now, updatedAt: now, messages };
    askSessions.push(created);
    return json(res, 200, { ok: true, session: { ...created, count: messages.length, created: true } });
  }
  if (method === 'POST' && route === '/ask/sessions/delete') {
    const body = (await readBody(req)) || {};
    askSessions = askSessions.filter((item) => item.id !== body.id);
    return json(res, 200, { ok: true, id: body.id });
  }
  if (method === 'GET' && route === '/settings') {
    return json(res, 200, {
      ok: true,
      historyRounds: 16,
      cohesion: fakeSettings.cohesion,
      defaults: { historyRounds: 16, cohesion: 1.5 },
      range: { min: 0, max: 4, step: 0.5 },
    });
  }
  if (method === 'POST' && route === '/settings') {
    const body = (await readBody(req)) || {};
    /** @type {Record<string, unknown>} */
    const patch = {};
    if (body.historyRounds !== undefined) {
      const rounds = Number(body.historyRounds);
      if (!Number.isFinite(rounds) || rounds < 8 || rounds > 64) {
        return apiError(res, 400, 'BAD_REQUEST', '记忆轮数必须是 8–64 之间的整数');
      }
      patch.historyRounds = Math.trunc(rounds);
    }
    if (body.cohesion !== undefined) {
      const value = Number(body.cohesion);
      if (!Number.isFinite(value) || value < 0 || value > 4) {
        return apiError(res, 400, 'BAD_REQUEST', `吸附系数必须是 0–4 之间的数字（收到 ${JSON.stringify(body.cohesion)}）`);
      }
      patch.cohesion = Math.round(value * 2) / 2;
      fakeSettings.cohesion = patch.cohesion;
    }
    if (Object.keys(patch).length === 0) {
      return apiError(res, 400, 'BAD_REQUEST', '没有要修改的字段（支持 historyRounds / cohesion）');
    }
    return json(res, 200, { ok: true, ...patch, pages: 28, edges: 74, layoutMs: 3 });
  }
  if (method === 'GET' && route === '/models') {
    return json(res, 200, {
      ok: true,
      current: { provider: 'fake', model: 'fake-model', source: 'default' },
      providers: [
        { id: 'fake', name: 'Fake 渠道', models: [{ id: 'fake-model', name: 'Fake Model' }] },
        { id: 'other', name: 'Other 渠道', models: [{ id: 'other-model', name: 'Other Model' }] },
      ],
    });
  }
  if (method === 'POST' && route === '/model') {
    const body = (await readBody(req)) || {};
    if (body.reset === true) {
      return json(res, 200, { ok: true, current: { provider: 'fake', model: 'fake-model', source: 'default' } });
    }
    if (typeof body.provider !== 'string' || typeof body.model !== 'string' || !body.provider || !body.model) {
      return apiError(res, 400, 'BAD_REQUEST', 'provider 与 model 都不能为空');
    }
    return json(res, 200, { ok: true, current: { provider: body.provider, model: body.model, source: 'kb' } });
  }
  if (method === 'GET' && route === '/kb/list') {
    return json(res, 200, { ok: true, root: '/fixture/kb-root', kbs: kbs.map((item) => ({ ...item })) });
  }
  if (method === 'POST' && route === '/kb/create') {
    const body = (await readBody(req)) || {};
    const name = String(body.name || '').trim();
    if (!name) return apiError(res, 400, 'BAD_REQUEST', '请填写知识库名称');
    if (kbs.some((item) => item.name === name)) return apiError(res, 409, 'WIKI_EXISTS', `知识库「${name}」已存在`);
    // 主题已退役：建库只填名称，不再接收/返回 domains。
    const created = {
      name,
      title: String(body.title || '').trim() || name,
      path: '/fixture/kb-root/' + name,
    };
    kbs.push({ name: created.name, title: created.title, hasIndex: true });
    emptyWorld = false;
    return json(res, 200, { ok: true, ...created });
  }
  if (method === 'POST' && route === '/kb/delete') {
    const body = (await readBody(req)) || {};
    const name = String(body.name || '').trim();
    const confirm = String(body.confirm || '');
    if (!name) return apiError(res, 400, 'BAD_REQUEST', '缺少知识库名称');
    if (confirm !== name) return apiError(res, 400, 'BAD_REQUEST', '确认名称与知识库名称不一致，已取消删除');
    const index = kbs.findIndex((item) => item.name === name);
    if (index < 0) return apiError(res, 404, 'NOT_FOUND', '知识库不存在：' + name);
    kbs.splice(index, 1);
    return json(res, 200, { ok: true, name, path: '/fixture/kb-root/' + name });
  }
  if (method === 'POST' && route === '/raw/import') {
    const body = (await readBody(req)) || {};
    const files = Array.isArray(body.files) ? body.files : [];
    if (files.length === 0) return apiError(res, 400, 'BAD_REQUEST', '没有要导入的文件（files 为空）');
    const copied = [];
    const skipped = [];
    const rejected = [];
    for (const item of files) {
      const name = String(item?.name || '').trim();
      const dir = String(item?.dir || '').trim();
      const rel = (dir ? dir + '/' : '') + name;
      if (!name || name.includes('..') || name.includes('/')) {
        rejected.push({ path: rel, reason: '文件名不合法' });
        continue;
      }
      if (!/\.(md|txt|csv|json|log|docx|xlsx|pdf|png|jpe?g|webp|gif)$/i.test(name)) {
        rejected.push({ path: rel, reason: '不支持的类型' });
        continue;
      }
      const path0 = 'raw/' + rel;
      if (RAW_FILES.some((file) => file.path === path0)) {
        skipped.push({ path: rel, reason: 'raw/ 里已有同名文件（不覆盖）' });
        continue;
      }
      const size = Math.floor((String(item?.content || '').length * 3) / 4);
      RAW_FILES.push({ path: path0, size, mtime: '2026-12-09T12:30:00+08:00', initiallyIngested: false });
      copied.push({ path: rel, size });
    }
    return json(res, 200, { ok: true, copied, skipped, rejected, rawDir: '/fixture/kb-root/示例知识库/raw' });
  }
  if (method === 'POST' && route === '/verify') {
    const body = (await readBody(req)) || {};
    const page = db.pages.find((item) => item.id === body.id && !item.deleted);
    if (!page) return apiError(res, 404, 'WIKI_NOT_FOUND', '页面不存在：' + body.id);
    const reviewer = String(body.by || '').trim();
    if (!reviewer) return apiError(res, 400, 'BAD_REQUEST', '缺少复核人 by');
    if (reviewer.includes(':')) return apiError(res, 400, 'BAD_REQUEST', '复核人姓名不能包含 ":"');
    const by = reviewer.startsWith('human:') ? reviewer : `human:${reviewer}`;
    const at = NOW_ISO;
    page.verified = [...(page.verified || []), { by, at }];
    page.frontmatter.verified = page.verified;
    page.trust = humanTrust({ by, at });
    page.hashMatches = true;
    refreshDemoDb(db);
    return json(res, 200, { ok: true, id: page.id, verified: { by, at }, trust: page.trust });
  }
  if (method === 'POST' && route === '/page/retire') {
    const body = (await readBody(req)) || {};
    const page = db.pages.find((item) => item.id === body.id);
    if (!page) return apiError(res, 404, 'WIKI_NOT_FOUND', '页面不存在：' + body.id);
    page.status = 'deprecated';
    if (body.superseded_by) page.frontmatter.superseded_by = body.superseded_by;
    refreshDemoDb(db);
    return json(res, 200, { ok: true, id: page.id, status: 'deprecated' });
  }
  if (method === 'POST' && route === '/page/delete') {
    const body = (await readBody(req)) || {};
    const index = db.pages.findIndex((item) => item.id === body.id);
    if (index < 0) return apiError(res, 404, 'WIKI_NOT_FOUND', '页面不存在：' + body.id);
    const [page] = db.pages.splice(index, 1);
    trash.push({ id: page.id, at: NOW_ISO, page });
    refreshDemoDb(db);
    return json(res, 200, { ok: true, id: page.id, trashAt: NOW_ISO });
  }
  if (method === 'POST' && route === '/page/restore') {
    const body = (await readBody(req)) || {};
    const index = trash.findIndex((item) => item.id === body.id);
    if (index < 0) return apiError(res, 404, 'WIKI_NOT_FOUND', '回收站里没有这一页：' + body.id);
    const [entry] = trash.splice(index, 1);
    db.pages.push(entry.page);
    refreshDemoDb(db);
    return json(res, 200, { ok: true, id: entry.id });
  }
  if (method === 'GET' && route === '/trash') {
    return json(res, 200, { ok: true, items: trash.map(({ id, at }) => ({ id, at })) });
  }
  if (method === 'POST' && route === '/page/rollback') {
    const body = (await readBody(req)) || {};
    const page = db.pages.find((item) => item.id === body.id);
    if (!page) return apiError(res, 404, 'WIKI_NOT_FOUND', '页面不存在：' + body.id);
    const versions = histories.get(page.id) || [];
    const version = versions.find((item) => item.at === body.at);
    if (!version) return apiError(res, 404, 'WIKI_NOT_FOUND', '历史版本不存在：' + body.at);
    // 整份写回：正文与当时的复核记录一起回来。
    page.body = version.raw;
    page.verified = (version.verified || []).map((entry) => ({ ...entry }));
    page.frontmatter.verified = page.verified;
    page.trust = page.verified.length ? humanTrust(page.verified[page.verified.length - 1]) : unverifiedTrust(page);
    page.hashMatches = true;
    page.contentHash = 'sha256:' + '1'.repeat(64);
    refreshDemoDb(db);
    return json(res, 200, { ok: true, id: page.id, at: version.at });
  }
  if (method === 'POST' && route === '/lint') {
    const body = (await readBody(req)) || {};
    lastLint = fixtureLint({ deep: body.deep === true });
    return json(res, 200, { ok: true, ...lastLint });
  }
  if (method === 'GET' && route === '/lint') {
    return json(res, 200, { ok: true, result: lastLint });
  }
  if (method === 'POST' && route === '/reindex') {
    const body = (await readBody(req)) || {};
    const graph = demoGraph(db);
    return json(res, 200, {
      ok: true,
      pages: graph.stats.pages,
      edges: graph.stats.edges,
      layout: body.layout === 'full' ? 'full' : 'incremental',
    });
  }
  if (method === 'GET' && route === '/diagnostics') {
    return json(res, 200, demoDiagnostics(db));
  }
  return apiError(res, 404, 'NOT_FOUND', '未知接口：' + route);
}

// ───────────────────────── 测试专用的外部变更模拟 ─────────────────────────
//
// `POST /__fixture__/touch`：模拟"外部改了知识库文件"（只改内存，不落盘）。
//   body: { id?, title?, generatedAt?, lastEventAt? }
//   - generatedAt → graph.generatedAt；lastEventAt → status.watcher.lastEventAt；
//   - title → 顺带改某个节点的标题（id 给定时用它，否则默认 concept/kv-cache-full）。
//   - **不传 lastEventAt 时也会推进它**：真宿主监听到任何文件变化都会更新这个字段。
// `POST /__fixture__/trash`：把某页移入回收站并指定 at（用于紧凑时间戳 `YYYYMMDDTHHmmssSSSZ`）。
//   真实删除走 `/page/delete`，at 由 recency 决定；这里只是让测试能造出契约里的紧凑格式。

async function handleFixture(req, res, pathname) {
  if (req.method !== 'POST') return apiError(res, 404, 'NOT_FOUND', '测试接口只接受 POST：' + pathname);
  if (pathname === '/__fixture__/empty') {
    // 模拟“干净安装”：root 下还没有知识库（/status 返回 KB_NOT_FOUND，前端进「开始使用」引导）。
    emptyWorld = true;
    kbs = [];
    askSessions = [];
    return json(res, 200, { ok: true });
  }
  if (pathname === '/__fixture__/touch') {
    const body = (await readBody(req)) || {};
    const target =
      (body.id ? db.pages.find((page) => page.id === body.id) : null) ||
      db.pages.find((page) => page.id === 'concept/kv-cache-full') ||
      db.pages[0] ||
      null;
    if (body.title && target) {
      target.title = String(body.title);
      if (target.frontmatter) target.frontmatter.title = target.title;
    }
    if (body.generatedAt) db.generatedAt = String(body.generatedAt);
    // 真宿主只要监听到文件变化就会推进 watcher.lastEventAt；前端轮询也靠它决定要不要再取 /graph。
    watcherLastEventAt = String(body.lastEventAt || new Date().toISOString());
    return json(res, 200, { ok: true });
  }
  if (pathname === '/__fixture__/trash') {
    const body = (await readBody(req)) || {};
    const id = String(body.id || '');
    const at = String(body.at || '');
    if (!id || !at) return apiError(res, 400, 'BAD_REQUEST', '需要 id 与 at');
    const index = db.pages.findIndex((page) => page.id === id);
    if (index < 0) return apiError(res, 404, 'WIKI_NOT_FOUND', '页面不存在：' + id);
    const [page] = db.pages.splice(index, 1);
    trash.push({ id: page.id, at, page });
    refreshDemoDb(db);
    return json(res, 200, { ok: true, id: page.id, at });
  }
  return apiError(res, 404, 'NOT_FOUND', '未知测试接口：' + pathname);
}

// ───────────────────────── 静态文件 ─────────────────────────

async function serveStatic(req, res, pathname) {
  let rel = pathname;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return apiError(res, 400, 'BAD_PATH', '路径编码不合法');
  }
  if (rel.startsWith('/wiki-brain/')) rel = rel.slice('/wiki-brain'.length);
  if (rel === '/' || rel === '' || rel === '/wiki-brain') rel = '/index.html';
  if (rel.startsWith('/api')) return apiError(res, 404, 'NOT_FOUND', '未知接口');

  const abs = path.join(webRoot, rel);
  if (!abs.startsWith(webRoot + path.sep)) {
    return apiError(res, 403, 'WIKI_BAD_PATH', '越界路径');
  }
  try {
    const info = await stat(abs);
    if (!info.isFile()) throw new Error('not a file');
    const data = await readFile(abs);
    res.writeHead(200, {
      'content-type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
      'content-length': data.length,
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('404: ' + rel + '（如果 app.js 不存在，先运行 node scripts/build-web.mjs）');
  }
}

// ───────────────────────── server ─────────────────────────

async function handle(req, res) {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (url.pathname.startsWith('/api/wiki-brain')) {
    const route = url.pathname.slice('/api/wiki-brain'.length) || '/';
    return handleApi(req, res, route, url.searchParams);
  }
  if (url.pathname.startsWith('/__fixture__/')) return handleFixture(req, res, url.pathname);
  return serveStatic(req, res, url.pathname);
}

/** 启动夹具，返回 { url, port, server, close }。 */
export async function start({ port = 0, host = '127.0.0.1' } = {}) {
  if (current) await stop();
  db = createDemoDb();
  lastLint = null;
  lastAsk = null;
  trash = [];
  askSessions = [];
  watcherLastEventAt = null;
  emptyWorld = false;
  // 设置面板要演示「切换知识库」：种子两个库，/status.kbList 与 /kb/list 必须同源（否则面板会只显示 1 个）。
  kbs = [
    { name: db.kb.name, title: db.kb.title, hasIndex: true },
    { name: '示例二', title: '第二个知识库（演示）', hasIndex: true },
  ];
  // B2b：回收站初始 1 项（`concept/cache-hit-deviation`），供设置面板的恢复流程断言。
  const seeded = db.pages.findIndex((page) => page.id === 'concept/cache-hit-deviation');
  if (seeded >= 0) {
    const [page] = db.pages.splice(seeded, 1);
    trash.push({ id: page.id, at: '2026-12-08T22:10:00+08:00', page });
  }
  seedHistories();
  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent) {
        try { res.end(); } catch { /* ignore */ }
        return;
      }
      apiError(res, 500, error?.code || 'INTERNAL', error?.message || '夹具内部错误');
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  current = server;
  const url = `http://${host}:${address.port}`;
  console.log(`[fixture] ${url}  （静态目录 web/，假 API /api/wiki-brain/*）`);
  return { url, port: address.port, server, close: stop };
}

/** 关闭夹具。 */
export async function stop() {
  if (!current) return;
  const server = current;
  current = null;
  await new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

/** 测试用：拿到当前内存库 / 最近一次 ask、lint。 */
export function _internals() {
  return { db, lastAsk, lastLint };
}
