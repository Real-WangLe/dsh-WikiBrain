/**
 * `lib/host/api.js` 的单元测试（约定 §5.18 / §6）。
 *
 * 全部用桩：内存 kb（root 指向 `.tmp-test/` 下临时知识库，含 3 个页面与 raw 文件）、
 * search / ask / ingest / lint / lifecycle / history / queue / watcher 的假实现。
 * 覆盖：每条路由的正常响应、错误码 → HTTP 映射、405/404/400、
 * /page 的派生字段、/asset 的路径安全、/search 的 limit、SSE 帧序列、kb 参数透传。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApi } from '../lib/host/api.js';
import {
  computeContentHash,
  extractLinks,
  normalizeBody,
} from '../lib/host/wiki.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP_ROOT = path.join(REPO, '.tmp-test');
const API_BASE = 'http://dsh.invalid/api/wiki-brain';

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

let workDir = '';
let kbRoot = '';
let emptyRoot = '';
// `/raw/file` 单独用一个知识库根，避免往 kbRoot/raw 里塞夹具影响 `/raw` 的「列全量」断言。
let rawFileRoot = '';
let rawBigLogBytes = 0;
let rawBigMdChars = 0;
/** 会话记录单独一个知识库根（写 <kb>/.wiki-brain/ask-sessions.json，不污染别的夹具）。 */
let askSessionsRoot = '';
/** 与 lib/host/api.js 的 RAW_FILE_TEXT_LIMIT 对齐（测试独立写出，防实现悄悄改）。 */
const RAW_FILE_TEXT_LIMIT = 256 * 1024;
/** @type {any[]} */
let pages = [];
/** @type {any} */
let bundle = null;
/** @type {any} */
let graph = null;

/** 休眠 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 造一个约定 §3.1 形状的 Page（不依赖真实文件）。
 * @param {any} input
 */
function makePage(input) {
  const body = normalizeBody(input.body ?? '');
  const page = {
    id: input.id,
    path: `${input.id}.md`,
    type: input.type ?? 'Concept',
    title: input.title ?? input.id,
    description: `${input.title ?? input.id} 的说明`,
    tags: input.tags ?? [],
    status: input.status ?? null,
    staleAfter: input.staleAfter ?? null,
    frontmatter: { type: input.type ?? 'Concept', title: input.title ?? input.id },
    body,
    links: extractLinks(body, { path: `${input.id}.md` }),
    footnotes: {},
    sources: input.sources ?? [],
    generated: input.generated ?? [],
    verified: input.verified ?? [],
    conflicts: input.conflicts ?? [],
    contentHash: null,
    hashMatches: false,
    trust: { tier: 'unverified', lamp: 'yellow', label: '未复核', reason: '' },
  };
  const actual = computeContentHash(body);
  if (input.contentHash === 'match') {
    page.contentHash = actual;
    page.hashMatches = true;
    page.trust = {
      tier: 'human-reviewed',
      lamp: 'green',
      label: '已复核',
      reason: '由 human:demo 于 2026-12-02T00:00:00+08:00 复核',
    };
  } else if (typeof input.contentHash === 'string') {
    page.contentHash = input.contentHash;
    page.hashMatches = false;
    page.trust = {
      tier: 'unverified',
      lamp: 'red',
      label: '正文被手工修改',
      reason: '内容哈希与记录不符',
    };
  }
  return page;
}

function buildData(root) {
  const pageA = makePage({
    id: 'concept/kv-cache-full',
    type: 'Concept',
    title: '显存打满',
    body: [
      '# 显存打满',
      '',
      '按 [案例](../case/incident-2026-0412.md) 处理。',
      '',
      '另见 [缺失页](./missing.md) 与 [外部](https://example.com/doc)。',
      '',
      '[^manual]: 推理服务运维说明 第4章 3.2',
      '',
    ].join('\n'),
    tags: ['推理', '打满'],
    sources: [
      { id: 'manual', resource: '/raw/manual.md', title: '运维说明' },
      { id: 'wo', resource: '/case/incident-2026-0412.md', title: '案例' },
      { id: 'gone', resource: '/raw/none.md', title: '缺文件' },
    ],
    generated: [{ by: 'agent:wiki-brain/test', at: '2026-12-01T00:00:00+08:00' }],
    verified: [{ by: 'human:demo', at: '2026-12-02T00:00:00+08:00' }],
    contentHash: 'match',
  });
  const pageB = makePage({
    id: 'case/incident-2026-0412',
    type: 'Case',
    title: '案例 2026-0412',
    body: '# 案例 2026-0412\n\n回看 [显存打满](../concept/kv-cache-full.md)。\n',
    sources: [{ id: 'manual', resource: '/raw/manual.md', title: '运维说明' }],
  });
  const pageC = makePage({
    id: 'source/brake-manual',
    type: 'Source',
    title: '批处理说明',
    body: '# 批处理说明\n',
    contentHash: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
  });

  const list = [pageA, pageB, pageC];
  const byId = new Map(list.map((page) => [page.id, page]));
  const stats = {
    pages: list.length,
    edges: 3,
    sources: 4,
    byType: { Source: 1, Entity: 0, Concept: 1, Procedure: 0, Case: 1, Overview: 0 },
    byLamp: { green: 1, yellow: 1, red: 1 },
    conflicts: 0,
    stale: 0,
    hashMismatch: 1,
    verified: 1,
    unverified: 2,
    scaleLimit: 500,
    scaleWarning: false,
  };
  const b = {
    root,
    index: {
      okf_version: '0.3',
      title: '演示库',
      description: '示例',
    },
    pages: list,
    byId,
    edges: [
      { source: 'concept/kv-cache-full', target: 'case/incident-2026-0412', kind: 'link' },
      { source: 'case/incident-2026-0412', target: 'concept/kv-cache-full', kind: 'link' },
      // 同一对页面的 source 边：backlinks 必须按来源去重
      { source: 'concept/kv-cache-full', target: 'case/incident-2026-0412', kind: 'source' },
    ],
    stats,
    problems: [],
  };
  const g = {
    kb: '演示库',
    title: '演示库',
    generatedAt: '2026-12-09T12:00:00+08:00',
    stats,
    hubs: { Concept: 'concept/kv-cache-full' },
    nodes: list.map((page) => ({
      id: page.id,
      title: page.title,
      type: page.type,
      lamp: page.trust.lamp,
      x: 0,
      y: 0,
      z: 0,
    })),
    edges: b.edges.map(({ source, target, kind }) => ({ source, target, kind })),
  };
  return { list, bundle: b, graph: g };
}

test.before(async () => {
  await fs.mkdir(TMP_ROOT, { recursive: true });
  workDir = await fs.mkdtemp(path.join(TMP_ROOT, 'I1a-'));
  kbRoot = path.join(workDir, 'kb');
  await fs.mkdir(path.join(kbRoot, 'raw', 'sub'), { recursive: true });
  await fs.writeFile(path.join(kbRoot, 'raw', 'manual.md'), '# 运维说明\n');
  await fs.writeFile(path.join(kbRoot, 'raw', 'note.md'), '随手记\n');
  await fs.writeFile(path.join(kbRoot, 'raw', 'sub', 'nested.txt'), '嵌套\n');
  await fs.writeFile(path.join(kbRoot, 'raw', 'pic.png'), PNG_BYTES);
  await fs.writeFile(path.join(kbRoot, 'raw', 'diagram.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>\n');
  emptyRoot = path.join(workDir, 'empty');
  await fs.mkdir(emptyRoot, { recursive: true });

  // /raw/file 的夹具：自己的知识库根，文本 / 超长 / 多字节截断 / 二进制 / 越界符号链接。
  rawFileRoot = path.join(workDir, 'kb-rawfile');
  await fs.mkdir(path.join(rawFileRoot, 'raw', 'sub'), { recursive: true });
  await fs.writeFile(path.join(rawFileRoot, 'raw', 'readme.md'), '# 资料说明\n\n正文。\n');
  await fs.writeFile(path.join(rawFileRoot, 'raw', 'sub', 'nested.txt'), '嵌套文本\n');
  rawBigLogBytes = RAW_FILE_TEXT_LIMIT + 4096;
  await fs.writeFile(path.join(rawFileRoot, 'raw', 'big.log'), 'x'.repeat(rawBigLogBytes));
  rawBigMdChars = Math.ceil((RAW_FILE_TEXT_LIMIT + 8) / 3);
  await fs.writeFile(path.join(rawFileRoot, 'raw', 'big.md'), '中'.repeat(rawBigMdChars));
  await fs.writeFile(path.join(rawFileRoot, 'raw', 'doc.pdf'), Buffer.from('%PDF-1.4\nfakepdf\n'));
  await fs.writeFile(path.join(rawFileRoot, 'raw', 'sheet.xlsx'), Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  try {
    await fs.symlink('/etc/hostname', path.join(rawFileRoot, 'raw', 'escape.md'));
  } catch {
    /* 某些文件系统不允许建符号链接：对应的用例会跳过 */
  }

  askSessionsRoot = path.join(workDir, 'kb-ask-sessions');
  await fs.mkdir(askSessionsRoot, { recursive: true });

  const data = buildData(kbRoot);
  pages = data.list;
  bundle = data.bundle;
  graph = data.graph;
});

test.after(async () => {
  // 只清理本次测试自己建的子目录
  if (workDir) await fs.rm(workDir, { recursive: true, force: true });
});

/** 默认 kb 桩（可覆盖）。 */
function makeKb(overrides = {}) {
  const kb = {
    name: 'demo',
    root: kbRoot,
    title: '演示库',
    load: async () => {},
    reindex: async () => graph,
    graph: () => graph,
    bundle: () => bundle,
    page: (id) => bundle.byId.get(id) ?? null,
    writePage: async () => {},
    status: () => ({
      name: 'demo',
      root: kbRoot,
      title: '演示库',
      counts: {
        pages: 3,
        edges: 3,
        sources: 4,
        verified: 1,
        unverified: 2,
        stale: 0,
        conflicts: 0,
        hashMismatch: 1,
      },
      scale: { pages: 3, limit: 500, warning: false },
      lastIndexedAt: '2026-12-09T12:00:00+08:00',
      lastError: null,
    }),
  };
  return Object.assign(kb, overrides);
}

/**
 * 造一套 deps 桩 + api 实例。
 * @param {{ kbOverrides?: any, depsOverrides?: any, config?: any }} [options]
 */
function makeEnv({ kbOverrides = {}, depsOverrides = {}, config } = {}) {
  /** @type {any} */
  const calls = {
    getKb: [],
    queueLabels: [],
    search: null,
    ask: null,
    verify: null,
    retire: null,
    remove: null,
    restore: null,
    rollback: null,
    saveLint: 0,
    deepLintArgs: null,
    errors: [],
    ingestRun: null,
  };
  let savedLint = null;

  const kb = makeKb(kbOverrides);

  /** @type {any} */
  const state = {
    ingestStatus: null,
    ingestDelayMs: 0,
    ingestError: null,
    ingestResult: null,
    ingestStatusOverride: null,
    historyVersions: {
      'concept/kv-cache-full': [
        { at: '20261209T040000000Z', size: 120, current: true },
        { at: '20261208T040000000Z', size: 118, current: false },
      ],
    },
    historyError: null,
  };

  const searchHits = [
    {
      pageId: 'concept/kv-cache-full',
      anchor: '显存打满',
      sectionTitle: '显存打满',
      snippet: '按 ‹推理› 打满处理',
      score: 3.5,
    },
  ];

  const askResult = {
    verdict: 'ok',
    steps: [{ text: '先核对现象。', cite: ['concept/kv-cache-full'] }],
    used: ['concept/kv-cache-full'],
    basis: [
      {
        id: 'concept/kv-cache-full',
        title: '显存打满',
        type: 'Concept',
        lamp: 'green',
        label: '已复核',
        sections: ['显存打满'],
      },
    ],
    tokens: { input: 12, output: 5 },
  };

  const ingest = {
    async run(rawPath, options = {}) {
      calls.ingestRun = { path: rawPath, ...options };
      if (state.ingestError) throw state.ingestError;
      if (state.ingestStatusOverride) state.ingestStatus = { ...state.ingestStatusOverride };
      if (state.ingestDelayMs > 0) {
        if (!state.ingestStatusOverride) {
          state.ingestStatus = {
            done: 1,
            total: 2,
            pageId: 'concept/kv-cache-full',
            tokens: { input: 3, output: 1 },
          };
        }
        await sleep(state.ingestDelayMs);
      }
      if (state.ingestResult) return { ...state.ingestResult, runId: 'run-1', path: rawPath };
      return {
        runId: 'run-1',
        path: rawPath,
        skipped: false,
        plan: { create: [], update: [], conflicts: [] },
        written: [],
        errors: [],
        tokens: { input: 9, output: 2 },
        resumed: false,
      };
    },
    status(runId) {
      if (runId != null && runId !== 'run-1') return null;
      return state.ingestStatus;
    },
  };

  const lifecycle = {
    async verify(id, by) {
      calls.verify = { id, by };
      return {
        ok: true,
        id,
        verified: { by, at: '2026-12-09T12:00:00+08:00' },
        trust: { tier: 'human-reviewed', lamp: 'green', label: '已复核', reason: '' },
      };
    },
    async retire(id, options) {
      calls.retire = { id, options };
      return { ok: true, id, status: 'deprecated' };
    },
    async remove(id) {
      calls.remove = { id };
      return { ok: true, id, trashAt: '20261209T040000000Z' };
    },
    async restore(id, at) {
      calls.restore = { id, at };
      return { ok: true, id };
    },
    async rollback(id, at) {
      calls.rollback = { id, at };
      return { ok: true, id, at };
    },
  };

  const history = {
    async list(id) {
      if (state.historyError) throw state.historyError;
      return state.historyVersions[id] ?? [];
    },
    async read(id, at) {
      if (state.historyError) throw state.historyError;
      return `# 历史版本 ${id} @ ${at}\n`;
    },
    async listTrash() {
      return [
        { id: 'concept/b', at: '20261209T010000000Z' },
        { id: 'concept/a', at: '20261208T010000000Z' },
      ];
    },
  };

  const deps = {
    config: config ?? { kb: 'demo', searchLimit: 8 },
    getKb(name) {
      calls.getKb.push(name);
      if (name === 'nope') {
        throw Object.assign(new Error('知识库不存在：nope'), { code: 'KB_NOT_FOUND' });
      }
      return kb;
    },
    listKbs: () => [{ name: 'demo', title: '演示库' }],
    getSearch: () => ({
      query(q, options) {
        calls.search = { q, options };
        return searchHits;
      },
    }),
    getAsk: () => ({
      async ask(question, options = {}) {
        calls.ask = { question, options };
        if (typeof options.emit === 'function') {
          options.emit('basis', { pages: askResult.basis, rewritten: false });
          options.emit('answer', askResult);
        }
        return askResult;
      },
    }),
    getIngest: () => ingest,
    getLifecycle: () => lifecycle,
    getHistory: () => history,
    lint: {
      async lintBundle() {
        return { at: '2026-12-09T12:00:00+08:00', findings: [], summary: { errors: 0, todos: 0, hints: 0 } };
      },
      async deepLint(args) {
        calls.deepLintArgs = args;
        return { suggestions: [{ kind: 'missing', pages: ['concept/x'], topic: '缺失', detail: '缺一页' }] };
      },
    },
    llm: { marker: 'llm' },
    queue: {
      async run(fn, options = {}) {
        calls.queueLabels.push(options);
        return await fn();
      },
      status: () => ({ busy: false, pending: 0, running: null, completed: 0, failed: 0 }),
    },
    watcher: { status: () => ({ mode: 'ok', lastEventAt: '2026-12-09T11:59:00+08:00', errors: 0 }) },
    getModel: () => ({ provider: 'deepseek', model: 'deepseek-v4.1-flash', source: 'default' }),
    listModels: async () => [
      {
        id: 'deepseek',
        name: 'DeepSeek',
        models: [
          { id: 'deepseek-v4.1-flash', name: 'V4.1 Flash' },
          { id: 'deepseek-v4.1-pro', name: 'V4.1 Pro' },
        ],
      },
      { id: 'gw', name: '自建网关', models: [{ id: 'gw-model', name: 'GW Model' }] },
    ],
    getPrefs: async () => ({ historyRounds: 16 }),
    savePrefs: async (kb, patch) => {
      calls.savePrefs = { kb, patch };
      return { historyRounds: Number(patch.historyRounds) || 16 };
    },
    saveModelPref: async (kb, pref) => {
      calls.saveModelPref = { kb, pref };
      return pref;
    },
    readManifest: async () => ({ files: { 'manual.md': { hash: 'x', ingestedAt: '2026-12-01T00:00:00+08:00' } } }),
    saveLint: async (_kb, result) => {
      calls.saveLint += 1;
      savedLint = result;
    },
    loadLint: async () => savedLint,
    diagnostics: () => ({
      version: '0.2.1-rc.5',
      routes: ['/status', '/graph'],
      watcher: { mode: 'ok', lastEventAt: null, errors: 0 },
      queue: { busy: false, pending: 0, running: null, completed: 0, failed: 0 },
      kb: { name: 'demo', root: kbRoot, exists: true },
      lastError: null,
    }),
    logger: {
      info() {},
      warn() {},
      error(entry) {
        calls.errors.push(entry);
      },
    },
    now: () => new Date('2026-12-09T12:00:00+08:00'),
  };
  Object.assign(deps, depsOverrides);

  return { api: createApi(deps), deps, kb, calls, state };
}

/** 发一个请求（body 默认序列化成字符串）。 */
async function request(api, method, pathWithQuery, body) {
  let payload;
  if (body === undefined) payload = undefined;
  else if (typeof body === 'string') payload = body;
  else payload = JSON.stringify(body);
  return api.handle({ method, url: `${API_BASE}${pathWithQuery}`, body: payload });
}

/** 发请求并解析 JSON。 */
async function requestJson(api, method, pathWithQuery, body) {
  const res = await request(api, method, pathWithQuery, body);
  const json = await res.json();
  return { res, json };
}

/** 把 SSE 响应体切成帧。 */
async function readFrames(res) {
  const text = await res.text();
  return text
    .split('\n\n')
    .filter((chunk) => chunk.trim() !== '')
    .map((chunk) => {
      let event = 'message';
      const dataLines = [];
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      return { event, data: dataLines.length > 0 ? JSON.parse(dataLines.join('\n')) : null };
    });
}

// ───────────────────────── /status ─────────────────────────

test('GET /status：kb / counts / scale / watcher / queue / model / kbList', async () => {
  const { api, calls } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/status');
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.deepEqual(json.kb, { name: 'demo', root: kbRoot, title: '演示库' });
  assert.equal(json.counts.pages, 3);
  assert.equal(json.counts.hashMismatch, 1);
  assert.deepEqual(json.scale, { pages: 3, limit: 500, warning: false });
  assert.deepEqual(json.watcher, { mode: 'ok', lastEventAt: '2026-12-09T11:59:00+08:00' });
  assert.deepEqual(json.queue, { busy: false, pending: 0, running: null });
  assert.deepEqual(json.model, { provider: 'deepseek', model: 'deepseek-v4.1-flash', source: 'default' });
  assert.deepEqual(json.kbList, [{ name: 'demo', title: '演示库' }]);
  assert.deepEqual(json.notices, []);
  assert.deepEqual(calls.getKb, ['demo']);
});

test('GET /status：规模超限 / watcher 降级各产生一条中文提示，队列忙只进 queue 字段', async () => {
  const { api } = makeEnv({
    kbOverrides: {
      status: () => ({
        name: 'demo',
        root: kbRoot,
        title: '演示库',
        counts: { pages: 900, edges: 3, sources: 1, verified: 0, unverified: 900, stale: 0, conflicts: 0, hashMismatch: 0 },
        scale: { pages: 900, limit: 500, warning: true },
      }),
    },
    depsOverrides: {
      watcher: { status: () => ({ mode: 'degraded', lastEventAt: '2026-12-09T11:00:00+08:00', errors: 2 }) },
      queue: {
        run: async (fn) => fn(),
        status: () => ({ busy: true, pending: 2, running: 'ingest', completed: 4, failed: 0 }),
      },
    },
  });
  const { json } = await requestJson(api, 'GET', '/status');
  // 队列忙是正常的后台状态（批量复核 / 重建），不是需要浮到顶部状态条的错误告警。
  assert.equal(json.notices.length, 2);
  assert.match(json.notices[0], /900.*500/);
  assert.match(json.notices[1], /轮询/);
  assert(json.queue.busy === true, '队列状态本身仍应通过 queue 字段暴露');
});

test('GET /status：没有 watcher 时 mode=off 且不产生"已降级"提示', async () => {
  const { api } = makeEnv({ depsOverrides: { watcher: null } });
  const { json } = await requestJson(api, 'GET', '/status');
  assert.deepEqual(json.watcher, { mode: 'off', lastEventAt: null });
  assert.deepEqual(json.notices, []);
});

test('GET /status：kb.status() 缺 counts 时从 bundle.stats 派生', async () => {
  const { api } = makeEnv({ kbOverrides: { status: () => ({ name: 'demo', root: kbRoot, title: '演示库' }) } });
  const { json } = await requestJson(api, 'GET', '/status');
  assert.equal(json.counts.pages, 3);
  assert.equal(json.counts.sources, 4);
  assert.equal(json.scale.pages, 3);
});

// ───────────────────────── /graph ─────────────────────────

test('GET /graph：返回内存快照并带 ok', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/graph');
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.kb, '演示库');
  assert.equal(json.nodes.length, 3);
  assert.equal(json.edges.length, 3);
});

test('GET /graph：graph() 为 null 时先 load() 再取', async () => {
  let loaded = false;
  const { api } = makeEnv({
    kbOverrides: {
      load: async () => {
        loaded = true;
      },
      graph: () => (loaded ? graph : null),
    },
  });
  const { res, json } = await requestJson(api, 'GET', '/graph');
  assert.equal(loaded, true);
  assert.equal(res.status, 200);
  assert.equal(json.stats.pages, 3);
});

test('GET /graph：load 后仍没有图谱 → 500', async () => {
  const { api } = makeEnv({ kbOverrides: { graph: () => null } });
  const { res, json } = await requestJson(api, 'GET', '/graph');
  assert.equal(res.status, 500);
  assert.equal(json.error.code, 'INTERNAL');
});

// ───────────────────────── /page ─────────────────────────

test('GET /page：links.exists / backlinks / sources.exists / hash / historyCount', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/page?id=concept%2Fkv-cache-full');
  assert.equal(res.status, 200);
  const page = json.page;
  assert.equal(page.id, 'concept/kv-cache-full');
  assert.equal(page.title, '显存打满');
  assert.deepEqual(page.tags, ['推理', '打满']);
  // 主题退役：/page 响应不再有 domain
  assert.equal('domain' in page, false);

  const byTarget = new Map(page.links.map((link) => [link.target, link.exists]));
  assert.equal(byTarget.get('case/incident-2026-0412'), true);
  assert.equal(byTarget.get('concept/missing'), false);
  assert.equal(byTarget.get(null), false);

  assert.equal(page.backlinks.length, 1);
  assert.deepEqual(page.backlinks[0], {
    id: 'case/incident-2026-0412',
    title: '案例 2026-0412',
    type: 'Case',
    lamp: 'yellow',
  });

  const sourceById = new Map(page.sources.map((source) => [source.id, source.exists]));
  assert.equal(sourceById.get('manual'), true); // /raw/manual.md 在磁盘上
  assert.equal(sourceById.get('wo'), true); // 指向 bundle 内页面
  assert.equal(sourceById.get('gone'), false); // /raw/none.md 不存在

  assert.equal(page.hash.recorded, page.hash.actual);
  assert.equal(page.hash.matches, true);
  assert.equal(page.historyCount, 2);
  assert.equal(page.trust.lamp, 'green');
  assert.deepEqual(page.generated, [{ by: 'agent:wiki-brain/test', at: '2026-12-01T00:00:00+08:00' }]);
});

test('GET /page：backlinks 按来源页去重（同一对页面的 link + source 两条边）', async () => {
  const { api } = makeEnv();
  const { json } = await requestJson(api, 'GET', '/page?id=case%2Fincident-2026-0412');
  assert.equal(json.page.backlinks.length, 1);
  assert.equal(json.page.backlinks[0].id, 'concept/kv-cache-full');
});

test('GET /page：哈希不符的页面 hash.matches=false', async () => {
  const { api } = makeEnv();
  const { json } = await requestJson(api, 'GET', '/page?id=source%2Fbrake-manual');
  assert.equal(json.page.hash.matches, false);
  assert.notEqual(json.page.hash.recorded, json.page.hash.actual);
});

test('GET /page：缺 id → 400', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/page');
  assert.equal(res.status, 400);
  assert.equal(json.error.code, 'BAD_REQUEST');
});

test('GET /page：页面不存在 → 404 WIKI_NOT_FOUND', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/page?id=concept%2Fnope');
  assert.equal(res.status, 404);
  assert.equal(json.error.code, 'WIKI_NOT_FOUND');
});

// ───────────────────────── /page/history ─────────────────────────

test('GET /page/history：默认返回版本列表', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/page/history?id=concept%2Fkv-cache-full');
  assert.equal(res.status, 200);
  assert.equal(json.id, 'concept/kv-cache-full');
  assert.equal(json.versions.length, 2);
  assert.equal(json.versions[0].current, true);
});

test('GET /page/history：带 at 返回历史原文', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(
    api,
    'GET',
    '/page/history?id=concept%2Fkv-cache-full&at=20261209T040000000Z'
  );
  assert.equal(res.status, 200);
  assert.equal(json.at, '20261209T040000000Z');
  assert.match(json.raw, /历史版本 concept\/kv-cache-full/);
});

test('GET /page/history：缺 id → 400', async () => {
  const { api } = makeEnv();
  const { res } = await requestJson(api, 'GET', '/page/history');
  assert.equal(res.status, 400);
});

// ───────────────────────── /asset ─────────────────────────

test('GET /asset：正常图片返回字节与 content-type', async () => {
  const { api } = makeEnv();
  const res = await request(api, 'GET', '/asset?path=raw%2Fpic.png');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.length, PNG_BYTES.length);
  assert.deepEqual(bytes, PNG_BYTES);
});

test('GET /asset：svgs 也按图片返回', async () => {
  const { api } = makeEnv();
  const res = await request(api, 'GET', '/asset?path=raw%2Fdiagram.svg');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/svg+xml');
});

test('GET /asset：../x.png 越界 → 403', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/asset?path=..%2Fx.png');
  assert.equal(res.status, 403);
  assert.equal(json.error.code, 'WIKI_BAD_PATH');
});

test('GET /asset：绝对路径 /etc/passwd → 403', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/asset?path=%2Fetc%2Fpasswd');
  assert.equal(res.status, 403);
  assert.equal(json.error.code, 'WIKI_BAD_PATH');
});

test('GET /asset：非图片扩展名 → 400', async () => {
  const { api } = makeEnv();
  const { res } = await requestJson(api, 'GET', '/asset?path=raw%2Fnote.md');
  assert.equal(res.status, 400);
});

test('GET /asset：文件不存在 → 404', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/asset?path=raw%2Fnope.png');
  assert.equal(res.status, 404);
  assert.equal(json.error.code, 'WIKI_NOT_FOUND');
});

test('GET /asset：缺 path → 400', async () => {
  const { api } = makeEnv();
  const { res } = await requestJson(api, 'GET', '/asset');
  assert.equal(res.status, 400);
});

// ───────────────────────── /search ─────────────────────────

test('GET /search：空 q 返回空结果且不调检索', async () => {
  const { api, calls } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/search?q=%20%20');
  assert.equal(res.status, 200);
  assert.deepEqual(json, { ok: true, q: '', keywords: [], hits: [] });
  assert.equal(calls.search, null);
});

test('GET /search：命中拼上页面标题 / 类型 / 信任', async () => {
  const { api, calls } = makeEnv();
  const { json } = await requestJson(api, 'GET', '/search?q=%E6%8E%A8%E7%90%86');
  assert.equal(json.q, '推理');
  assert.equal(json.hits.length, 1);
  assert.deepEqual(json.hits[0], {
    pageId: 'concept/kv-cache-full',
    title: '显存打满',
    type: 'Concept',
    lamp: 'green',
    label: '已复核',
    anchor: '显存打满',
    sectionTitle: '显存打满',
    snippet: '按 ‹推理› 打满处理',
    score: 3.5,
  });
  assert.equal(calls.search.q, '推理');
  assert.equal(calls.search.options.limit, 8);
  assert.deepEqual(json.keywords, []);
});

test('GET /search：limit 上限 50', async () => {
  const { api, calls } = makeEnv();
  const { json } = await requestJson(api, 'GET', '/search?q=x&limit=999');
  assert.equal(calls.search.options.limit, 50);
  assert.equal(json.ok, true);
});

test('GET /search：limit 缺省取 config.searchLimit，非法值回落', async () => {
  const env = makeEnv({ config: { kb: 'demo', searchLimit: 5 } });
  await requestJson(env.api, 'GET', '/search?q=x');
  assert.equal(env.calls.search.options.limit, 5);

  const env2 = makeEnv();
  await requestJson(env2.api, 'GET', '/search?q=x&limit=abc');
  assert.equal(env2.calls.search.options.limit, 8);
});

// ───────────────────────── /ask ─────────────────────────

test('POST /ask：stream:false 返回 { ok, basis, answer }，answer 不带 basis', async () => {
  const { api, calls } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/ask', { question: '显存打满怎么处理', stream: false });
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.basis.length, 1);
  assert.equal(json.answer.verdict, 'ok');
  assert.equal('basis' in json.answer, false);
  assert.equal(calls.ask.question, '显存打满怎么处理');
  assert.deepEqual(calls.ask.options.focus, []);
});

test('POST /ask：focus 透传，非字符串项被剔除', async () => {
  const { api, calls } = makeEnv();
  await requestJson(api, 'POST', '/ask', { question: 'q', focus: ['concept/a', 3, ''], stream: false });
  assert.deepEqual(calls.ask.options.focus, ['concept/a']);
});

test('POST /ask：SSE 帧序列 basis → answer', async () => {
  const { api } = makeEnv();
  const res = await request(api, 'POST', '/ask', { question: '怎么处理' });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  const frames = await readFrames(res);
  assert.deepEqual(frames.map((frame) => frame.event), ['basis', 'answer']);
  assert.deepEqual(frames[0].data, {
    pages: [
      {
        id: 'concept/kv-cache-full',
        title: '显存打满',
        type: 'Concept',
        lamp: 'green',
        label: '已复核',
        sections: ['显存打满'],
      },
    ],
    rewritten: false,
  });
  assert.equal(frames[1].data.verdict, 'ok');
  assert.equal('basis' in frames[1].data, false);
});

test('POST /ask：模型抛 LLM_TIMEOUT → error 帧带 code / retryable', async () => {
  const { api } = makeEnv({
    depsOverrides: {
      getAsk: () => ({
        async ask() {
          throw Object.assign(new Error('模型超时'), { code: 'LLM_TIMEOUT', retryable: true });
        },
      }),
    },
  });
  const res = await request(api, 'POST', '/ask', { question: 'q' });
  assert.equal(res.status, 200);
  const frames = await readFrames(res);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].event, 'error');
  // error 帧允许带排查用的 stack 字段；这里只校验契约字段。
  const frame = frames[0].data;
  assert.deepEqual(
    { message: frame.message, code: frame.code, retryable: frame.retryable },
    { message: '模型超时', code: 'LLM_TIMEOUT', retryable: true },
  );
  // 排查用：error 帧带堆栈（客户端「复制结果」会一并复制）。
  assert(typeof frame.stack === 'string' && frame.stack.length > 0, 'error 帧没有带 stack');
});

test('POST /ask：已经发过 answer 后抛错不再补 error 帧', async () => {
  const { api } = makeEnv({
    depsOverrides: {
      getAsk: () => ({
        async ask(_q, options = {}) {
          options.emit?.('basis', { pages: [], rewritten: false });
          options.emit?.('answer', { verdict: 'ok', steps: [], used: [], basis: [], tokens: { input: 0, output: 0 } });
          throw Object.assign(new Error('晚到的错误'), { code: 'LLM_FATAL' });
        },
      }),
    },
  });
  const frames = await readFrames(await request(api, 'POST', '/ask', { question: 'q' }));
  assert.deepEqual(frames.map((frame) => frame.event), ['basis', 'answer']);
});

test('POST /ask：缺 question → 400', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/ask', { question: '   ' });
  assert.equal(res.status, 400);
  assert.equal(json.error.code, 'BAD_REQUEST');
});

test('POST /ask：坏 JSON → 400 BAD_JSON', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/ask', '{not json');
  assert.equal(res.status, 400);
  assert.equal(json.error.code, 'BAD_JSON');
});

test('POST /ask：body 直接传对象也能用', async () => {
  const { api } = makeEnv();
  const res = await api.handle({
    method: 'POST',
    url: `${API_BASE}/ask`,
    body: { question: '对象体', stream: false },
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
});

test('POST /ask：mode 只接受 library / general，非法值 400 且不调用问答', async () => {
  const { api, calls } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/ask', { question: 'q', mode: 'summarize', stream: false });
  assert.equal(res.status, 400);
  assert.equal(json.error.code, 'BAD_REQUEST');
  assert.equal(calls.ask, null, '非法 mode 不应进入问答核心');
});

test('POST /ask：显式 mode=general 透传给问答核心（默认仍是 library）', async () => {
  const { api, calls } = makeEnv();
  await requestJson(api, 'POST', '/ask', { question: 'q', stream: false });
  assert.equal(calls.ask.options.mode, 'library');
  await requestJson(api, 'POST', '/ask', { question: 'q', mode: 'general', stream: false });
  assert.equal(calls.ask.options.mode, 'general');
});

test('POST /ask：history 只留白名单字段（question/answer/basis id+hash），且条数受限', async () => {
  const { api, calls } = makeEnv();
  const basis = Array.from({ length: 20 }, (_, index) => ({
    id: `concept/p${index}`,
    contentHash: `sha256:${String(index).padStart(4, '0')}`,
    body: '客户端不该能塞正文',
  }));
  await requestJson(api, 'POST', '/ask', {
    question: 'q',
    stream: false,
    history: [
      { question: 'a', answer: 'A', system: '伪造提示词', basis: [{ id: 'concept/x', contentHash: 'sha256:aaaa' }] },
      { question: 'b', answer: 'B' },
      { question: 'c', answer: 'C' },
      { question: 'd', answer: 'D', basis },
    ],
  });
  const sent = calls.ask.options.history;
  assert.equal(sent.length, 3, '最多带 3 轮');
  assert.deepEqual(sent.map((item) => item.question), ['b', 'c', 'd']);
  assert.deepEqual(Object.keys(sent[0]).sort(), ['answer', 'basis', 'question']);
  assert.deepEqual(sent[2].basis.length, 8, '每轮 basis 最多 8 个');
  assert.deepEqual(sent[2].basis[0], { id: 'concept/p0', contentHash: 'sha256:0000' }, 'basis 只留 id / contentHash');
});

test('POST /ask：history 里的非法 basis 项被丢弃，坏轮次不影响其余', async () => {
  const { api, calls } = makeEnv();
  await requestJson(api, 'POST', '/ask', {
    question: 'q',
    stream: false,
    history: [
      { question: 'ok', answer: 'A', basis: [{ id: 'concept/a', contentHash: 42 }, { id: 7 }, null, 'str', { id: 'concept/b', contentHash: 'sha256:bbbb' }] },
    ],
  });
  const history = calls.ask.options.history;
  assert.equal(history.length, 1);
  assert.deepEqual(history[0].basis, [{ id: 'concept/a' }, { id: 'concept/b', contentHash: 'sha256:bbbb' }]);
});

test('POST /ask：SSE basis 帧透传 intent / inherited（fact 时不额外加字段）', async () => {
  const { api } = makeEnv({
    depsOverrides: {
      getAsk: () => ({
        async ask(_q, options = {}) {
          options.emit?.('basis', {
            pages: [{ id: 'concept/a', title: 'A', type: 'Concept', lamp: 'yellow', label: '未复核', sections: [] }],
            rewritten: false,
            intent: 'explain',
            inherited: true,
          });
          options.emit?.('answer', { verdict: 'ok', steps: [], used: [], basis: [], tokens: { input: 1, output: 1 } });
          return { verdict: 'ok', steps: [], used: [], basis: [], tokens: { input: 1, output: 1 } };
        },
      }),
    },
  });
  const frames = await readFrames(await request(api, 'POST', '/ask', { question: 'q' }));
  assert.deepEqual(frames.map((frame) => frame.event), ['basis', 'answer']);
  assert.equal(frames[0].data.intent, 'explain');
  assert.equal(frames[0].data.inherited, true);

  const plain = makeEnv();
  const plainFrames = await readFrames(await request(plain.api, 'POST', '/ask', { question: 'q' }));
  assert.deepEqual(Object.keys(plainFrames[0].data).sort(), ['pages', 'rewritten'], '旧契约字段保持不变');
});

test('POST /ask：非流式保留 intent / explanation / catalog / generalText', async () => {
  const payload = {
    verdict: 'ok',
    intent: 'summarize',
    steps: [],
    explanation: [{ text: '本库围绕示例主题。', cite: ['concept/a'], kind: 'grounded' }],
    catalog: { title: '示例库', description: '', pages: 3, byType: { Concept: 3 } },
    generalText: '',
    used: ['concept/a'],
    basis: [{ id: 'concept/a', title: 'A', type: 'Concept', lamp: 'yellow', label: '未复核', sections: [] }],
    tokens: { input: 1, output: 1 },
  };
  const { api } = makeEnv({ depsOverrides: { getAsk: () => ({ async ask() { return payload; } }) } });
  const { json } = await requestJson(api, 'POST', '/ask', { question: '这个知识库是什么内容的', stream: false });
  assert.equal(json.answer.intent, 'summarize');
  assert.deepEqual(json.answer.explanation, payload.explanation);
  assert.deepEqual(json.answer.catalog, payload.catalog);
  assert.equal(json.basis.length, 1);
});

// ───────────────────────── /ingest ─────────────────────────

test('POST /ingest：stream:false 返回 IngestResult', async () => {
  const { api, calls } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/ingest', { path: 'raw/note.md', stream: false });
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.runId, 'run-1');
  assert.equal(json.path, 'raw/note.md');
  assert.deepEqual(json.tokens, { input: 9, output: 2 });
  assert.equal(calls.ingestRun.path, 'raw/note.md');
  assert.equal(calls.ingestRun.dryRun, false);
});

test('POST /ingest：缺 path → 400', async () => {
  const { api } = makeEnv();
  const { res } = await requestJson(api, 'POST', '/ingest', { stream: false });
  assert.equal(res.status, 400);
});

test('POST /ingest：SSE 有 progress 与 result 帧', async () => {
  const env = makeEnv();
  env.state.ingestDelayMs = 130;
  const res = await request(env.api, 'POST', '/ingest', { path: 'raw/note.md' });
  assert.equal(res.status, 200);
  const frames = await readFrames(res);
  const events = frames.map((frame) => frame.event);
  assert.ok(events.includes('progress'), `帧序列：${events.join(',')}`);
  assert.equal(events[events.length - 1], 'result');
  const progress = frames.find((frame) => frame.event === 'progress');
  assert.equal(progress.data.done, 1);
  assert.equal(progress.data.total, 2);
  assert.equal(progress.data.pageId, 'concept/kv-cache-full');
  const result = frames[frames.length - 1].data;
  assert.equal(result.runId, 'run-1');
  assert.equal(result.skipped, false);
});

test('POST /ingest：收尾补一条 progress，done 与 result 里的写入页数一致', async () => {
  const env = makeEnv();
  env.state.ingestDelayMs = 60;
  // 假 ingest：status 永远停在 1/4（模拟轮询没赶上最后一页），result 里写了 4 页。
  env.state.ingestStatusOverride = { done: 1, total: 4, pageId: 'concept/kv-cache-full', tokens: { input: 1, output: 1 } };
  env.state.ingestResult = {
    runId: 'run-1',
    path: 'raw/note.md',
    skipped: false,
    plan: { create: [], update: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }], conflicts: [] },
    written: [{ id: 'a', op: 'update' }, { id: 'b', op: 'update' }, { id: 'c', op: 'update' }, { id: 'd', op: 'update' }],
    errors: [],
    tokens: { input: 10, output: 5 },
  };
  const frames = await readFrames(await request(env.api, 'POST', '/ingest', { path: 'raw/note.md' }));
  const progress = frames.filter((frame) => frame.event === 'progress');
  assert.ok(progress.length >= 1, '没有 progress 帧');
  const last = progress[progress.length - 1].data;
  assert.equal(last.done, 4, '收尾进度没有补到 4');
  assert.equal(last.total, 4);
  assert.equal(frames[frames.length - 1].event, 'result');
});

test('POST /ingest：写页校验失败 → error 帧透传 pageId 与 details.errors', async () => {
  const env = makeEnv();
  env.state.ingestError = Object.assign(new Error('写页失败：overview/demo 连续两次未通过校验'), {
    code: 'INGEST_ABORTED',
    retryable: false,
    details: {
      id: 'overview/demo',
      errors: [
        { code: 'unknown-source-id', message: '脚注 [^a] 不在 sources[].id 里' },
        { code: 'missing-footnote-def', message: '脚注 [^a] 使用了但没有在文末定义' },
      ],
    },
  });
  const frames = await readFrames(await request(env.api, 'POST', '/ingest', { path: 'raw/note.md' }));
  assert.equal(frames[0].event, 'error');
  assert.equal(frames[0].data.pageId, 'overview/demo');
  assert.equal(frames[0].data.errors.length, 2);
  assert.equal(frames[0].data.errors[0].code, 'unknown-source-id');
  assert.match(frames[0].data.errors[1].message, /脚注/);
});

test('POST /ingest：运行抛错 → SSE error 帧', async () => {
  const env = makeEnv();
  env.state.ingestError = Object.assign(new Error('只接受 raw/ 内的文件'), {
    code: 'INGEST_INVALID_PATH',
    retryable: false,
  });
  const frames = await readFrames(await request(env.api, 'POST', '/ingest', { path: '../etc/passwd' }));
  assert.equal(frames.length, 1);
  assert.equal(frames[0].event, 'error');
  assert.equal(frames[0].data.code, 'INGEST_INVALID_PATH');
  assert.equal(frames[0].data.message, '只接受 raw/ 内的文件');
});

test('POST /ingest：stream:false 时错误走 HTTP 映射（403）', async () => {
  const env = makeEnv();
  env.state.ingestError = Object.assign(new Error('越界'), { code: 'INGEST_INVALID_PATH' });
  const { res, json } = await requestJson(env.api, 'POST', '/ingest', { path: '../x', stream: false });
  assert.equal(res.status, 403);
  assert.equal(json.error.code, 'INGEST_INVALID_PATH');
});

test('GET /ingest/status：命中返回进度', async () => {
  const env = makeEnv();
  env.state.ingestStatus = { done: 1, total: 3, tokens: { input: 7, output: 2 } };
  const { res, json } = await requestJson(env.api, 'GET', '/ingest/status?runId=run-1');
  assert.equal(res.status, 200);
  assert.deepEqual(json, {
    ok: true,
    runId: 'run-1',
    done: 1,
    total: 3,
    tokens: { input: 7, output: 2 },
  });
});

test('GET /ingest/status：未知 runId → 404', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/ingest/status?runId=nope');
  assert.equal(res.status, 404);
  assert.equal(json.error.code, 'WIKI_NOT_FOUND');
});

test('GET /ingest/status：缺 runId → 400', async () => {
  const { api } = makeEnv();
  const { res } = await requestJson(api, 'GET', '/ingest/status');
  assert.equal(res.status, 400);
});

// ───────────────────────── /raw ─────────────────────────

test('GET /raw：列出 raw/ 下文件并标出已导入', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/raw');
  assert.equal(res.status, 200);
  assert.deepEqual(
    json.files.map((file) => file.path),
    ['raw/diagram.svg', 'raw/manual.md', 'raw/note.md', 'raw/pic.png', 'raw/sub/nested.txt']
  );
  const byPath = new Map(json.files.map((file) => [file.path, file]));
  assert.equal(byPath.get('raw/manual.md').ingested, true);
  assert.equal(byPath.get('raw/note.md').ingested, false);
  assert.equal(byPath.get('raw/pic.png').ingested, false);
  assert.ok(byPath.get('raw/pic.png').size > 0);
  assert.match(byPath.get('raw/pic.png').mtime, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
});

test('GET /raw：没有 raw/ 目录时返回空数组', async () => {
  const { api } = makeEnv({ kbOverrides: { root: emptyRoot } });
  const { res, json } = await requestJson(api, 'GET', '/raw');
  assert.equal(res.status, 200);
  assert.deepEqual(json.files, []);
});

test('POST /raw/delete：删掉 raw 文件并清理 manifest 记录，页面不动', async () => {
  const root = path.join(workDir, 'kb-del');
  await fs.mkdir(path.join(root, 'raw'), { recursive: true });
  await fs.mkdir(path.join(root, '.wiki-brain'), { recursive: true });
  await fs.writeFile(path.join(root, 'raw', 'a.md'), '# A\n');
  await fs.writeFile(path.join(root, 'raw', 'b.md'), '# B\n');
  await fs.writeFile(
    path.join(root, '.wiki-brain', 'manifest.json'),
    JSON.stringify({ files: { 'raw/a.md': { hash: 'x' }, 'b.md': { hash: 'y' } } }),
  );
  const { api } = makeEnv({ kbOverrides: { root } });
  const { res, json } = await requestJson(api, 'POST', '/raw/delete', { paths: ['raw/a.md', 'raw/missing.md', '../etc/passwd'] });
  assert.equal(res.status, 200);
  assert.deepEqual(json.deleted, ['raw/a.md']);
  assert.equal(json.skipped.length, 2, '不存在的文件与越界路径应该跳过');
  assert.equal(json.manifestUpdated, 1, '只应清掉 raw/a.md 这一条记录');
  const left = await fs.readdir(path.join(root, 'raw'));
  assert.deepEqual(left, ['b.md']);
  const manifest = JSON.parse(await fs.readFile(path.join(root, '.wiki-brain', 'manifest.json'), 'utf8'));
  assert.equal(manifest.files['raw/a.md'], undefined);
  assert.deepEqual(manifest.files['b.md'], { hash: 'y' }, '其它资料的记录要保留');
});

test('POST /raw/delete：空列表 → 400', async () => {
  const { api } = makeEnv();
  const { res } = await requestJson(api, 'POST', '/raw/delete', { paths: [] });
  assert.equal(res.status, 400);
});

// ───────────────────────── /raw/file ─────────────────────────

/** 用 /raw/file 专用知识库根造 api。 */
function makeRawFileEnv(overrides = {}) {
  return makeEnv({ kbOverrides: { root: rawFileRoot, ...overrides.kbOverrides } });
}

test('GET /raw/file：文本文件返回 UTF-8 正文与字节数', async () => {
  const { api } = makeRawFileEnv();
  const { res, json } = await requestJson(api, 'GET', '/raw/file?path=raw%2Freadme.md');
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.data.path, 'raw/readme.md');
  assert.equal(json.data.kind, 'text');
  assert.equal(json.data.text, '# 资料说明\n\n正文。\n');
  assert.equal(json.data.bytes, Buffer.byteLength(json.data.text));
  assert.equal(json.data.truncated, false);
  assert.match(json.data.mtime, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
});

test('GET /raw/file：子目录里的文本文件也能读，前导斜杠容错', async () => {
  const { api } = makeRawFileEnv();
  const nested = await requestJson(api, 'GET', '/raw/file?path=raw%2Fsub%2Fnested.txt');
  assert.equal(nested.res.status, 200);
  assert.equal(nested.json.data.text, '嵌套文本\n');

  const leading = await requestJson(api, 'GET', '/raw/file?path=%2Fraw%2Freadme.md');
  assert.equal(leading.res.status, 200);
  assert.equal(leading.json.data.path, 'raw/readme.md');
});

test('GET /raw/file：超过 256KB 截断，truncated=true 且 bytes 是真实大小', async () => {
  const { api } = makeRawFileEnv();
  const { res, json } = await requestJson(api, 'GET', '/raw/file?path=raw%2Fbig.log');
  assert.equal(res.status, 200);
  assert.equal(json.data.kind, 'text');
  assert.equal(json.data.bytes, rawBigLogBytes);
  assert.equal(json.data.truncated, true);
  assert.equal(json.data.text.length, RAW_FILE_TEXT_LIMIT);
});

test('GET /raw/file：截断落在多字节字符中间时不产生乱码尾巴', async () => {
  const { api } = makeRawFileEnv();
  const { res, json } = await requestJson(api, 'GET', '/raw/file?path=raw%2Fbig.md');
  assert.equal(res.status, 200);
  assert.equal(json.data.truncated, true);
  const text = json.data.text;
  assert.ok(Buffer.byteLength(text) <= RAW_FILE_TEXT_LIMIT);
  assert.ok(Buffer.byteLength(text) > RAW_FILE_TEXT_LIMIT - 4);
  assert.equal(text.endsWith('\uFFFD'), false);
  assert.equal(text, '中'.repeat(text.length));
});

test('GET /raw/file：二进制类型只返回元信息', async () => {
  const { api } = makeRawFileEnv();
  const pdf = await requestJson(api, 'GET', '/raw/file?path=raw%2Fdoc.pdf');
  assert.equal(pdf.res.status, 200);
  assert.equal(pdf.json.data.kind, 'binary');
  assert.equal(pdf.json.data.text, '');
  assert.equal(pdf.json.data.truncated, false);
  assert.equal(pdf.json.data.bytes, Buffer.byteLength('%PDF-1.4\nfakepdf\n'));
  assert.equal(typeof pdf.json.data.note, 'string');

  const xlsx = await requestJson(api, 'GET', '/raw/file?path=raw%2Fsheet.xlsx');
  assert.equal(xlsx.res.status, 200);
  assert.equal(xlsx.json.data.kind, 'binary');
});

test('GET /raw/file：文件不存在 → 404 NOT_FOUND', async () => {
  const { api } = makeRawFileEnv();
  const { res, json } = await requestJson(api, 'GET', '/raw/file?path=raw%2Fnope.md');
  assert.equal(res.status, 404);
  assert.equal(json.ok, false);
  assert.equal(json.error.code, 'NOT_FOUND');
});

test('GET /raw/file：目录不是文件 → 404', async () => {
  const { api } = makeRawFileEnv();
  const { res, json } = await requestJson(api, 'GET', '/raw/file?path=raw%2Fsub');
  assert.equal(res.status, 404);
  assert.equal(json.error.code, 'NOT_FOUND');
});

test('GET /raw/file：缺 path → 400', async () => {
  const { api } = makeRawFileEnv();
  const { res, json } = await requestJson(api, 'GET', '/raw/file');
  assert.equal(res.status, 400);
  assert.equal(json.error.code, 'BAD_REQUEST');
});

test('GET /raw/file：.. 越界 → 403 WIKI_BAD_PATH', async () => {
  const { api } = makeRawFileEnv();
  const { res, json } = await requestJson(api, 'GET', '/raw/file?path=raw%2F..%2F..%2Fetc%2Fpasswd');
  assert.equal(res.status, 403);
  assert.equal(json.error.code, 'WIKI_BAD_PATH');
});

test('GET /raw/file：绝对路径被拒（只看 raw/ 下）', async () => {
  const { api } = makeRawFileEnv();
  const etc = await requestJson(api, 'GET', '/raw/file?path=%2Fetc%2Fpasswd');
  assert.equal(etc.res.status, 400);
  assert.equal(etc.json.error.code, 'BAD_REQUEST');

  // 就算路径在知识库里，不在 raw/ 下也不开放
  const outside = await requestJson(api, 'GET', '/raw/file?path=index.md');
  assert.equal(outside.res.status, 400);
  assert.match(outside.json.error.message, /raw\//);
});

test('GET /raw/file：符号链接逃出知识库 → 403', async (t) => {
  const link = path.join(rawFileRoot, 'raw', 'escape.md');
  let exists = true;
  try {
    await fs.lstat(link);
  } catch {
    exists = false;
  }
  if (!exists) {
    t.skip('文件系统不支持符号链接');
    return;
  }
  const { api } = makeRawFileEnv();
  const { res, json } = await requestJson(api, 'GET', '/raw/file?path=raw%2Fescape.md');
  assert.equal(res.status, 403);
  assert.equal(json.error.code, 'WIKI_BAD_PATH');
});

// ───────────────────────── /ask/sessions（会话记录） ─────────────────────────

let askSessionsSeq = 0;

/** 每个用例一个独立知识库根（会话文件写在自己的 .wiki-brain 下）。 */
async function makeAskSessionsEnv() {
  askSessionsSeq += 1;
  const root = path.join(askSessionsRoot, `s${askSessionsSeq}`);
  await fs.mkdir(root, { recursive: true });
  return makeEnv({ kbOverrides: { root } });
}

test('POST /ask/sessions：无 id 新建会话，返回 id / 标题 / 条数', async () => {
  const { api } = await makeAskSessionsEnv();
  const { res, json } = await requestJson(api, 'POST', '/ask/sessions', {
    messages: [
      { role: 'user', text: '显存打满怎么处理？' },
      { role: 'ai', answer: { verdict: 'ok', steps: [{ text: '先核对现象。', cite: ['concept/kv-cache-full'] }] } },
    ],
  });
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.session.created, true);
  assert.match(json.session.id, /^[A-Za-z0-9_-]{1,64}$/);
  assert.equal(json.session.title, '显存打满怎么处理？');
  assert.equal(json.session.count, 2);
  assert.match(json.session.createdAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(typeof json.session.updatedAt, 'string');
});

test('GET /ask/sessions：列表只给元信息（title / 时间 / 条数），按更新时间倒序', async () => {
  const { api } = await makeAskSessionsEnv();
  const first = await requestJson(api, 'POST', '/ask/sessions', {
    messages: [{ role: 'user', text: '第一个会话' }],
  });
  await new Promise((resolve) => setTimeout(resolve, 6));
  const second = await requestJson(api, 'POST', '/ask/sessions', {
    messages: [{ role: 'user', text: '第二个会话' }],
  });
  const { res, json } = await requestJson(api, 'GET', '/ask/sessions');
  assert.equal(res.status, 200);
  assert.deepEqual(
    json.sessions.map((item) => item.id),
    [second.json.session.id, first.json.session.id],
  );
  assert.deepEqual(Object.keys(json.sessions[0]).sort(), ['count', 'createdAt', 'id', 'title', 'updatedAt']);
  assert.equal(json.sessions[0].count, 1);
  assert.equal(json.sessions[0].title, '第二个会话');
});

test('GET /ask/sessions?id=：返回完整消息体', async () => {
  const { api } = await makeAskSessionsEnv();
  const created = await requestJson(api, 'POST', '/ask/sessions', {
    id: 'session-fixed-1',
    title: '固定 id 会话',
    messages: [
      { role: 'user', text: '问一句' },
      { role: 'ai', answer: { verdict: 'insufficient', note: '资料不足' } },
    ],
  });
  assert.equal(created.json.session.id, 'session-fixed-1');

  const { res, json } = await requestJson(api, 'GET', '/ask/sessions?id=session-fixed-1');
  assert.equal(res.status, 200);
  assert.equal(json.session.id, 'session-fixed-1');
  assert.equal(json.session.title, '固定 id 会话');
  assert.equal(json.session.messages.length, 2);
  assert.equal(json.session.messages[0].text, '问一句');
  assert.deepEqual(json.session.messages[1], { role: 'ai', answer: { verdict: 'insufficient', note: '资料不足' } });
});

test('GET /ask/sessions?id=：不存在 → 404 NOT_FOUND', async () => {
  const { api } = await makeAskSessionsEnv();
  const { res, json } = await requestJson(api, 'GET', '/ask/sessions?id=nope');
  assert.equal(res.status, 404);
  assert.equal(json.error.code, 'NOT_FOUND');
});

test('POST /ask/sessions：同 id 再存是更新（created:false、createdAt 不变、条数变化）', async () => {
  const { api } = await makeAskSessionsEnv();
  const first = await requestJson(api, 'POST', '/ask/sessions', {
    id: 'session-1',
    messages: [{ role: 'user', text: '第一问' }],
  });
  await new Promise((resolve) => setTimeout(resolve, 6));
  const updated = await requestJson(api, 'POST', '/ask/sessions', {
    id: 'session-1',
    messages: [
      { role: 'user', text: '第一问' },
      { role: 'ai', answer: { verdict: 'ok', steps: [] } },
      { role: 'user', text: '追问' },
    ],
  });
  assert.equal(updated.res.status, 200);
  assert.equal(updated.json.session.created, false);
  assert.equal(updated.json.session.createdAt, first.json.session.createdAt);
  assert.notEqual(updated.json.session.updatedAt, first.json.session.updatedAt);
  assert.equal(updated.json.session.count, 3);
});

test('POST /ask/sessions/delete：删掉后列表为空，缺 id → 400', async () => {
  const { api } = await makeAskSessionsEnv();
  await requestJson(api, 'POST', '/ask/sessions', { id: 'session-del', messages: [{ role: 'user', text: '删我' }] });
  const removed = await requestJson(api, 'POST', '/ask/sessions/delete', { id: 'session-del' });
  assert.equal(removed.res.status, 200);
  assert.equal(removed.json.ok, true);
  const list = await requestJson(api, 'GET', '/ask/sessions');
  assert.deepEqual(list.json.sessions, []);

  const missing = await requestJson(api, 'POST', '/ask/sessions/delete', {});
  assert.equal(missing.res.status, 400);
  assert.equal(missing.json.error.code, 'BAD_REQUEST');
});

test('POST /ask/sessions：messages 非数组 / 单条超 64KB → 400', async () => {
  const { api } = await makeAskSessionsEnv();
  const notArray = await requestJson(api, 'POST', '/ask/sessions', { messages: 'nope' });
  assert.equal(notArray.res.status, 400);
  assert.equal(notArray.json.error.code, 'BAD_REQUEST');

  const tooBig = await requestJson(api, 'POST', '/ask/sessions', {
    messages: [{ role: 'user', text: 'x'.repeat(64 * 1024 + 8) }],
  });
  assert.equal(tooBig.res.status, 400);
  assert.equal(tooBig.json.error.code, 'BAD_REQUEST');
  assert.match(tooBig.json.error.message, /64KB/);
});

test('GET /ask/sessions：会话文件坏掉时返回空列表（自愈，不 500）', async () => {
  const root = path.join(askSessionsRoot, 'broken');
  await fs.mkdir(path.join(root, '.wiki-brain'), { recursive: true });
  await fs.writeFile(path.join(root, '.wiki-brain', 'ask-sessions.json'), '{ 坏掉的 JSON', 'utf8');
  const { api } = makeEnv({ kbOverrides: { root } });
  const { res, json } = await requestJson(api, 'GET', '/ask/sessions');
  assert.equal(res.status, 200);
  assert.deepEqual(json.sessions, []);
});

test('GET /ask/sessions：kb 不存在 → 404 KB_NOT_FOUND', async () => {
  const { api } = await makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/ask/sessions?kb=nope');
  assert.equal(res.status, 404);
  assert.equal(json.error.code, 'KB_NOT_FOUND');
});

// ───────────────────────── 生命周期 ─────────────────────────

test('POST /verify：透传 id / by 并返回 trust', async () => {
  const { api, calls } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/verify', { id: 'concept/kv-cache-full', by: 'demo' });
  assert.equal(res.status, 200);
  assert.deepEqual(calls.verify, { id: 'concept/kv-cache-full', by: 'demo' });
  assert.equal(json.ok, true);
  assert.equal(json.id, 'concept/kv-cache-full');
  assert.equal(json.verified.by, 'demo');
  assert.equal(json.trust.lamp, 'green');
});

test('POST /verify：缺 id → 400', async () => {
  const { api } = makeEnv();
  const { res } = await requestJson(api, 'POST', '/verify', { by: 'demo' });
  assert.equal(res.status, 400);
});

test('POST /page/retire：superseded_by 映射为 supersededBy', async () => {
  const { api, calls } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/page/retire', {
    id: 'concept/kv-cache-full',
    superseded_by: 'concept/kv-cache-full-v2',
  });
  assert.equal(res.status, 200);
  assert.deepEqual(calls.retire, { id: 'concept/kv-cache-full', options: { supersededBy: 'concept/kv-cache-full-v2' } });
  assert.equal(json.status, 'deprecated');
});

test('POST /page/retire：不带 superseded_by 时传 undefined', async () => {
  const { api, calls } = makeEnv();
  await requestJson(api, 'POST', '/page/retire', { id: 'concept/kv-cache-full' });
  assert.equal(calls.retire.id, 'concept/kv-cache-full');
  assert.equal(calls.retire.options.supersededBy, undefined);
});

test('POST /page/delete：移入回收站并返回 trashAt', async () => {
  const { api, calls } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/page/delete', { id: 'concept/kv-cache-full' });
  assert.equal(res.status, 200);
  assert.deepEqual(calls.remove, { id: 'concept/kv-cache-full' });
  assert.equal(json.trashAt, '20261209T040000000Z');
});

test('POST /page/restore：at 原样透传', async () => {
  const { api, calls } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/page/restore', {
    id: 'concept/kv-cache-full',
    at: '20261209T040000000Z',
  });
  assert.equal(res.status, 200);
  assert.deepEqual(calls.restore, { id: 'concept/kv-cache-full', at: '20261209T040000000Z' });
  assert.equal(json.ok, true);
});

test('POST /page/restore：at 省略时传 undefined（取最近一次）', async () => {
  const { api, calls } = makeEnv();
  await requestJson(api, 'POST', '/page/restore', { id: 'concept/kv-cache-full' });
  assert.equal(calls.restore.at, undefined);
});

test('POST /page/rollback：id + at 透传', async () => {
  const { api, calls } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/page/rollback', {
    id: 'concept/kv-cache-full',
    at: '20261208T040000000Z',
  });
  assert.equal(res.status, 200);
  assert.deepEqual(calls.rollback, { id: 'concept/kv-cache-full', at: '20261208T040000000Z' });
  assert.equal(json.at, '20261208T040000000Z');
});

test('POST /page/rollback：缺 at → 400', async () => {
  const { api } = makeEnv();
  const { res } = await requestJson(api, 'POST', '/page/rollback', { id: 'concept/kv-cache-full' });
  assert.equal(res.status, 400);
});

test('POST /page/delete：缺 id → 400', async () => {
  const { api } = makeEnv();
  const { res } = await requestJson(api, 'POST', '/page/delete', {});
  assert.equal(res.status, 400);
});

// ───────────────────────── /lint ─────────────────────────

test('POST /lint：计算、保存并返回结果；GET /lint 返回上次结果', async () => {
  const { api, calls } = makeEnv();
  const empty = await requestJson(api, 'GET', '/lint');
  assert.equal(empty.res.status, 200);
  assert.equal(empty.json.result, null);

  const { res, json } = await requestJson(api, 'POST', '/lint', {});
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.deepEqual(json.summary, { errors: 0, todos: 0, hints: 0 });
  assert.equal(json.deep, undefined);
  assert.equal(calls.saveLint, 1);

  const cached = await requestJson(api, 'GET', '/lint');
  assert.equal(cached.json.result.at, '2026-12-09T12:00:00+08:00');
});

test('POST /lint：deep:true 时调用 deepLint 并把结果放进 result.deep', async () => {
  const { api, calls } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/lint', { deep: true });
  assert.equal(res.status, 200);
  assert.equal(json.deep.suggestions.length, 1);
  assert.equal(calls.deepLintArgs.sample, 12);
  assert.equal(calls.deepLintArgs.llm.marker, 'llm');
  assert.equal(calls.saveLint, 1);
});

// ───────────────────────── /reindex ─────────────────────────

test('POST /reindex：走写队列一次，默认 incremental', async () => {
  const { api, calls } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/reindex', {});
  assert.equal(res.status, 200);
  assert.deepEqual(json, { ok: true, pages: 3, edges: 3, layout: 'incremental' });
  assert.equal(calls.queueLabels.length, 1);
  assert.deepEqual(calls.queueLabels[0], { label: 'reindex' });
});

test('POST /reindex：layout:"full" 透传给 kb.reindex', async () => {
  let seenLayout = null;
  const env = makeEnv({
    kbOverrides: {
      reindex: async (options = {}) => {
        seenLayout = options.layout;
        return graph;
      },
    },
  });
  const { json } = await requestJson(env.api, 'POST', '/reindex', { layout: 'full' });
  assert.equal(seenLayout, 'full');
  assert.equal(json.layout, 'full');
});

test('POST /reindex：非法 layout → 400', async () => {
  const { api, calls } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/reindex', { layout: 'turbo' });
  assert.equal(res.status, 400);
  assert.equal(json.error.code, 'BAD_REQUEST');
  assert.equal(calls.queueLabels.length, 0);
});

// ───────────────────────── /diagnostics ─────────────────────────

test('GET /diagnostics：展开 diagnostics()', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/diagnostics');
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.version, '0.2.1-rc.5');
  assert.deepEqual(json.routes, ['/status', '/graph']);
  assert.equal(json.kb.exists, true);
});

// ───────────────────────── 分发 / 错误映射 ─────────────────────────

test('方法不匹配 → 405 且带 Allow', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'POST', '/status');
  assert.equal(res.status, 405);
  assert.equal(json.error.code, 'METHOD_NOT_ALLOWED');
  assert.equal(res.headers.get('allow'), 'GET');
});

test('未知路径 → 404 NOT_FOUND（含根路径）', async () => {
  const { api } = makeEnv();
  const unknown = await requestJson(api, 'GET', '/nope');
  assert.equal(unknown.res.status, 404);
  assert.equal(unknown.json.error.code, 'NOT_FOUND');
  const root = await requestJson(api, 'GET', '');
  assert.equal(root.res.status, 404);
  assert.equal(root.json.error.code, 'NOT_FOUND');
});

test('kb 参数透传：?kb=other 时 getKb 收到 "other"', async () => {
  const { api, calls } = makeEnv();
  await requestJson(api, 'GET', '/graph?kb=other');
  assert.deepEqual(calls.getKb, ['other']);
});

test('kb 参数缺省时回落 config.kb', async () => {
  const { api, calls } = makeEnv();
  await requestJson(api, 'GET', '/graph');
  assert.deepEqual(calls.getKb, ['demo']);
});

test('POST body 里的 kb 也能选库（URL 参数优先）', async () => {
  const { api, calls } = makeEnv();
  await requestJson(api, 'POST', '/reindex', { layout: 'full', kb: 'other' });
  assert.deepEqual(calls.getKb, ['other']);

  const env = makeEnv();
  await requestJson(env.api, 'POST', '/reindex?kb=from-url', { layout: 'full', kb: 'from-body' });
  assert.deepEqual(env.calls.getKb, ['from-url']);
});

test('getKb 抛 KB_NOT_FOUND → 404', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/status?kb=nope');
  assert.equal(res.status, 404);
  assert.equal(json.error.code, 'KB_NOT_FOUND');
});

test('错误映射：WIKI_BAD_PATH → 403', async () => {
  const { api } = makeEnv({
    depsOverrides: {
      getLifecycle: () => ({
        async verify() {
          throw Object.assign(new Error('非法页面 ID'), { code: 'WIKI_BAD_PATH' });
        },
      }),
    },
  });
  const { res, json } = await requestJson(api, 'POST', '/verify', { id: '../x', by: 'demo' });
  assert.equal(res.status, 403);
  assert.equal(json.error.code, 'WIKI_BAD_PATH');
});

test('错误映射：PARSE_TOO_LARGE → 413', async () => {
  const { api } = makeEnv({
    depsOverrides: {
      getIngest: () => ({
        async run() {
          throw Object.assign(new Error('文件超过 20MB'), { code: 'PARSE_TOO_LARGE' });
        },
        status: () => null,
      }),
    },
  });
  const { res, json } = await requestJson(api, 'POST', '/ingest', { path: 'raw/big.pdf', stream: false });
  assert.equal(res.status, 413);
  assert.equal(json.error.code, 'PARSE_TOO_LARGE');
});

test('错误映射：LLM_TIMEOUT → 504 且带 retryable', async () => {
  const { api } = makeEnv({
    depsOverrides: {
      getAsk: () => ({
        async ask() {
          throw Object.assign(new Error('模型超时'), { code: 'LLM_TIMEOUT' });
        },
      }),
    },
  });
  const { res, json } = await requestJson(api, 'POST', '/ask', { question: 'q', stream: false });
  assert.equal(res.status, 504);
  assert.equal(json.error.code, 'LLM_TIMEOUT');
  assert.equal(json.error.retryable, true);
});

test('错误映射：LLM_CHANNEL_BUSY → 503 且可重试', async () => {
  const { api } = makeEnv({
    depsOverrides: {
      getAsk: () => ({
        async ask() {
          throw Object.assign(new Error('DSH 会话正在进行中'), {
            code: 'LLM_CHANNEL_BUSY',
            retryable: true,
          });
        },
      }),
    },
  });
  const { res, json } = await requestJson(api, 'POST', '/ask', { question: 'q', stream: false });
  assert.equal(res.status, 503);
  assert.equal(json.error.code, 'LLM_CHANNEL_BUSY');
  assert.equal(json.error.retryable, true);
});

test('错误映射：未知异常 → 500，message 只含 err.message 不含堆栈', async () => {
  const { api, calls } = makeEnv({
    depsOverrides: {
      getLifecycle: () => ({
        async remove() {
          const err = new Error('内部爆炸');
          err.stack = 'Error: 内部爆炸\n    at secret-internal.js:1:1\n    at hidden.js:2:2';
          throw err;
        },
      }),
    },
  });
  const res = await request(api, 'POST', '/page/delete', { id: 'concept/kv-cache-full' });
  const text = await res.text();
  const json = JSON.parse(text);
  assert.equal(res.status, 500);
  assert.equal(json.error.code, 'INTERNAL');
  assert.equal(json.error.message, '内部爆炸');
  assert.equal(text.includes('secret-internal.js'), false);
  assert.equal(text.includes('at hidden.js'), false);
  assert.equal(calls.errors.length, 1);
  assert.equal(calls.errors[0].event, 'api.error');
});

test('错误映射：QUEUE_BUSY → 409', async () => {
  const { api } = makeEnv({
    depsOverrides: {
      queue: {
        async run() {
          throw Object.assign(new Error('队列忙'), { code: 'QUEUE_BUSY', retryable: true });
        },
        status: () => ({ busy: true, pending: 1, running: 'ingest' }),
      },
    },
  });
  const { res, json } = await requestJson(api, 'POST', '/reindex', {});
  assert.equal(res.status, 409);
  assert.equal(json.error.code, 'QUEUE_BUSY');
  assert.equal(json.error.retryable, true);
});

test('GET /page/history：历史模块抛 WIKI_NOT_FOUND → 404', async () => {
  const env = makeEnv();
  env.state.historyError = Object.assign(new Error('历史版本不存在'), { code: 'WIKI_NOT_FOUND' });
  const { res, json } = await requestJson(env.api, 'GET', '/page/history?id=concept%2Fkv-cache-full&at=20260101T000000000Z');
  assert.equal(res.status, 404);
  assert.equal(json.error.code, 'WIKI_NOT_FOUND');
});

test('GET /trash：回收站列表按 at 升序', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/trash');
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.deepEqual(json.items, [
    { id: 'concept/a', at: '20261208T010000000Z' },
    { id: 'concept/b', at: '20261209T010000000Z' },
  ]);
});

test('GET /trash：没有 getHistory 时 500 CONFIG_INVALID', async () => {
  const { api } = makeEnv({ depsOverrides: { getHistory: undefined } });
  const { res, json } = await requestJson(api, 'GET', '/trash');
  assert.equal(res.status, 500);
  assert.equal(json.error.code, 'CONFIG_INVALID');
});

// ───────────────────────── 知识库管理（/kb/*、/raw/import） ─────────────────────────

test('GET /kb/list：不依赖已有知识库，返回 root 下含 index.md 的子目录', async () => {
  const dir = await fs.mkdtemp(path.join(TMP_ROOT, 'api-kb-'));
  try {
    const { api } = makeEnv({ depsOverrides: { kbRoot: dir } });
    const empty = await requestJson(api, 'GET', '/kb/list');
    assert.equal(empty.res.status, 200);
    assert.equal(empty.json.root, dir);
    assert.deepEqual(empty.json.kbs, []);

    await fs.mkdir(path.join(dir, '我的库'));
    await fs.writeFile(path.join(dir, '我的库', 'index.md'), '---\ntitle: 我的库\ndescription: x\nx-wiki-brain-domains:\n  - id: 通用\n    name: 通用\n---\n');
    await fs.mkdir(path.join(dir, '不是库'));
    const listed = await requestJson(api, 'GET', '/kb/list');
    assert.deepEqual(listed.json.kbs, [{ name: '我的库', title: '我的库', hasIndex: true }]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('POST /kb/create：建库成功并调用 reloadKbs；不再有主题词表；重名 → 409', async () => {
  const dir = await fs.mkdtemp(path.join(TMP_ROOT, 'api-kb-'));
  try {
    let reloads = 0;
    const { api } = makeEnv({
      depsOverrides: {
        kbRoot: dir,
        reloadKbs: async () => {
          reloads += 1;
          return [];
        },
      },
    });
    const created = await requestJson(api, 'POST', '/kb/create', { name: '新库' });
    assert.equal(created.res.status, 200, JSON.stringify(created.json));
    assert.equal(created.json.name, '新库');
    assert.equal('domains' in created.json, false, '建库响应不再有 domains');
    assert.equal(reloads, 1);
    const indexText = await fs.readFile(path.join(dir, '新库', 'index.md'), 'utf8');
    assert.doesNotMatch(indexText, /x-wiki-brain-domain/);

    // 旧前端若还在传 domains：被忽略，index.md 不写主题词表。
    const noTopics = await requestJson(api, 'POST', '/kb/create', { name: '通用知识库', domains: '通用、批处理' });
    assert.equal(noTopics.res.status, 200, JSON.stringify(noTopics.json));
    assert.equal(noTopics.json.name, '通用知识库');
    assert.equal('domains' in noTopics.json, false);
    assert.equal(reloads, 2);
    const noTopicsIndex = await fs.readFile(path.join(dir, '通用知识库', 'index.md'), 'utf8');
    assert.doesNotMatch(noTopicsIndex, /x-wiki-brain-domain/);

    const dup = await requestJson(api, 'POST', '/kb/create', { name: '新库' });
    assert.equal(dup.res.status, 409);
    assert.equal(dup.json.error.code, 'WIKI_EXISTS');

    const bad = await requestJson(api, 'POST', '/kb/create', { name: '../逃逸' });
    assert.equal(bad.res.status, 400);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('POST /kb/delete：confirm 等于库名 → 200、目录被物理删除、调用 reloadKbs', async () => {
  const dir = await fs.mkdtemp(path.join(TMP_ROOT, 'api-kb-'));
  try {
    let reloads = 0;
    const { api } = makeEnv({
      depsOverrides: {
        kbRoot: dir,
        reloadKbs: async () => {
          reloads += 1;
          return [];
        },
      },
    });
    const created = await requestJson(api, 'POST', '/kb/create', { name: '待删库' });
    assert.equal(created.res.status, 200, JSON.stringify(created.json));
    const kbDir = path.join(dir, '待删库');
    await fs.writeFile(path.join(kbDir, 'raw', '资料.md'), '# 资料');
    const reloadsBefore = reloads;

    const deleted = await requestJson(api, 'POST', '/kb/delete', { name: '待删库', confirm: '待删库' });
    assert.equal(deleted.res.status, 200, JSON.stringify(deleted.json));
    assert.equal(deleted.json.ok, true);
    assert.equal(deleted.json.name, '待删库');
    assert.equal(deleted.json.path, kbDir);
    assert.equal(reloads, reloadsBefore + 1);
    assert.equal(await fs.stat(kbDir).then(() => true, () => false), false, '目录应被物理删除');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('POST /kb/delete：confirm 与库名不符 / 名字非法 → 400 且不删；库不存在 → 404', async () => {
  const dir = await fs.mkdtemp(path.join(TMP_ROOT, 'api-kb-'));
  try {
    const { api } = makeEnv({ depsOverrides: { kbRoot: dir } });
    await requestJson(api, 'POST', '/kb/create', { name: '待删库' });
    const kbDir = path.join(dir, '待删库');

    const mismatch = await requestJson(api, 'POST', '/kb/delete', { name: '待删库', confirm: '待删库2' });
    assert.equal(mismatch.res.status, 400);
    assert.equal(mismatch.json.error.code, 'BAD_REQUEST');
    assert.match(mismatch.json.error.message, /不一致/);
    assert.equal(await fs.stat(kbDir).then(() => true, () => false), true, '确认不符时不能删');

    const missingConfirm = await requestJson(api, 'POST', '/kb/delete', { name: '待删库' });
    assert.equal(missingConfirm.res.status, 400);

    const bad = await requestJson(api, 'POST', '/kb/delete', { name: '../逃逸', confirm: '../逃逸' });
    assert.equal(bad.res.status, 400);
    assert.equal(bad.json.error.code, 'BAD_REQUEST');

    const notFound = await requestJson(api, 'POST', '/kb/delete', { name: '没有这个库', confirm: '没有这个库' });
    assert.equal(notFound.res.status, 404);
    assert.equal(notFound.json.error.code, 'NOT_FOUND');
    assert.equal(await fs.stat(kbDir).then(() => true, () => false), true, '别的库不能被误删');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('POST /kb/delete：没有根目录配置 → 500 CONFIG_INVALID', async () => {
  const noRoot = makeEnv({ config: { kb: 'demo' }, depsOverrides: { kbRoot: '' } });
  const { res, json } = await requestJson(noRoot.api, 'POST', '/kb/delete', { name: 'x', confirm: 'x' });
  assert.equal(res.status, 500);
  assert.equal(json.error.code, 'CONFIG_INVALID');
});

test('POST /kb/create：没有根目录配置 → 500 CONFIG_INVALID', async () => {
  const noRoot = makeEnv({ config: { kb: 'demo' }, depsOverrides: { kbRoot: '' } });
  const { res, json } = await requestJson(noRoot.api, 'POST', '/kb/create', { name: 'x' });
  assert.equal(res.status, 500);
  assert.equal(json.error.code, 'CONFIG_INVALID');
});

test('POST /raw/import：写进 <kb>/raw/，同名跳过，返回 copied/skipped/rejected', async () => {
  const dir = await fs.mkdtemp(path.join(TMP_ROOT, 'api-kb-'));
  try {
    await fs.mkdir(path.join(dir, 'raw'), { recursive: true });
    const kb = { name: 'demo', root: dir, status: () => ({}) };
    const env = makeEnv({ depsOverrides: { kbRoot: dir, getKb: () => kb } });
    const body = {
      files: [
        { name: '新资料.md', content: Buffer.from('# 新资料\n\n正文').toString('base64') },
        { name: '新资料.md', content: Buffer.from('重复').toString('base64') },
        { name: 'x.rar', content: 'aGk=' },
      ],
    };
    const { res, json } = await requestJson(env.api, 'POST', '/raw/import', body);
    assert.equal(res.status, 200, JSON.stringify(json));
    assert.deepEqual(json.copied.map((item) => item.path), ['新资料.md']);
    assert.deepEqual(json.skipped.map((item) => item.path), ['新资料.md']);
    assert.equal(json.rejected.length, 1);
    assert.equal(await fs.readFile(path.join(dir, 'raw', '新资料.md'), 'utf8'), '# 新资料\n\n正文');

    const empty = await requestJson(env.api, 'POST', '/raw/import', { files: [] });
    assert.equal(empty.res.status, 400);
    assert.match(empty.json.error.message, /files/);

    const tooMany = await requestJson(env.api, 'POST', '/raw/import', {
      files: Array.from({ length: 201 }, (_, index) => ({ name: `a${index}.md`, content: 'aGk=' })),
    });
    assert.equal(tooMany.res.status, 400);
    assert.match(tooMany.json.error.message, /200/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('POST /raw/import：没有可用知识库 → 404 KB_NOT_FOUND', async () => {
  const dir = await fs.mkdtemp(path.join(TMP_ROOT, 'api-kb-'));
  try {
    const env = makeEnv({
      depsOverrides: {
        kbRoot: dir,
        getKb() {
          throw Object.assign(new Error('知识库不存在'), { code: 'KB_NOT_FOUND' });
        },
      },
    });
    const { res, json } = await requestJson(env.api, 'POST', '/raw/import', { files: [{ name: 'a.md', content: 'aGk=' }] });
    assert.equal(res.status, 404);
    assert.equal(json.error.code, 'KB_NOT_FOUND');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});


// ───────────────────────── 模型选择（/models、/model） ─────────────────────────

test('GET /models：列出租户配置的渠道与模型 + 当前生效模型', async () => {
  const { api } = makeEnv();
  const { res, json } = await requestJson(api, 'GET', '/models');
  assert.equal(res.status, 200);
  assert.deepEqual(json.current, { provider: 'deepseek', model: 'deepseek-v4.1-flash', source: 'default' });
  assert.equal(json.providers.length, 2);
  assert.deepEqual(json.providers[0].models.map((item) => item.id), ['deepseek-v4.1-flash', 'deepseek-v4.1-pro']);
});

test('POST /model：合法路由写偏好；未知渠道 / 空字段 / 未配置都拒绝', async () => {
  const env = makeEnv();
  const ok = await requestJson(env.api, 'POST', '/model', { provider: 'gw', model: 'gw-model' });
  assert.equal(ok.res.status, 200, JSON.stringify(ok.json));
  assert.deepEqual(env.calls.saveModelPref, { kb: 'demo', pref: { provider: 'gw', model: 'gw-model' } });

  const unknownProvider = await requestJson(env.api, 'POST', '/model', { provider: 'nope', model: 'gw-model' });
  assert.equal(unknownProvider.res.status, 400);
  assert.match(unknownProvider.json.error.message, /未知的渠道/);

  const unknownModel = await requestJson(env.api, 'POST', '/model', { provider: 'gw', model: 'nope' });
  assert.equal(unknownModel.res.status, 400);
  assert.match(unknownModel.json.error.message, /没有模型/);

  const empty = await requestJson(env.api, 'POST', '/model', { provider: '', model: '' });
  assert.equal(empty.res.status, 400);

  const reset = await requestJson(env.api, 'POST', '/model', { reset: true });
  assert.equal(reset.res.status, 200);
  assert.deepEqual(env.calls.saveModelPref, { kb: 'demo', pref: null });

  const noSave = makeEnv({ depsOverrides: { saveModelPref: undefined } });
  const unsupported = await requestJson(noSave.api, 'POST', '/model', { provider: 'gw', model: 'gw-model' });
  assert.equal(unsupported.res.status, 500);
  assert.equal(unsupported.json.error.code, 'CONFIG_INVALID');
});


// ───────────────────────── 对话记忆轮数 + 类型吸附系数（/settings） ─────────────────────────

test('GET /settings：返回记忆轮数、吸附系数、默认值与范围', async () => {
  const env = makeEnv({ depsOverrides: { getPrefs: async () => ({ historyRounds: 32, cohesion: 3 }) } });
  const { res, json } = await requestJson(env.api, 'GET', '/settings');
  assert.equal(res.status, 200);
  assert.equal(json.historyRounds, 32);
  assert.equal(json.cohesion, 3);
  assert.deepEqual(json.defaults, { historyRounds: 16, cohesion: 1.5 });
  assert.deepEqual(json.range, { min: 0, max: 4, step: 0.5 });
  assert.deepEqual(json.historyRange, { min: 8, max: 64 });

  // 没有偏好 / 运行时没有 cohesion() → 默认 1.5
  const plain = makeEnv();
  const fallback = await requestJson(plain.api, 'GET', '/settings');
  assert.equal(fallback.json.cohesion, 1.5);
});

test('POST /settings：改记忆轮数；缺字段 400', async () => {
  const env = makeEnv();
  const ok = await requestJson(env.api, 'POST', '/settings', { historyRounds: 24 });
  assert.equal(ok.res.status, 200, JSON.stringify(ok.json));
  assert.deepEqual(env.calls.savePrefs, { kb: 'demo', patch: { historyRounds: 24 } });
  assert.equal(env.calls.queueLabels.length, 0, '改轮数不应触发重排');

  const missing = await requestJson(env.api, 'POST', '/settings', {});
  assert.equal(missing.res.status, 400);

  const noSave = makeEnv({ depsOverrides: { savePrefs: undefined } });
  const unsupported = await requestJson(noSave.api, 'POST', '/settings', { historyRounds: 24 });
  assert.equal(unsupported.res.status, 500);
  assert.equal(unsupported.json.error.code, 'CONFIG_INVALID');
});

test('POST /settings：改吸附系数 → 存偏好 + setCohesion + 触发一次 full 重排，返回 pages/edges/layoutMs', async () => {
  const seen = { setCohesion: [], reindex: [] };
  const env = makeEnv({
    kbOverrides: {
      cohesion: () => 3,
      setCohesion(value) {
        seen.setCohesion.push(value);
        return value;
      },
      async reindex(options = {}) {
        seen.reindex.push(options);
        return {
          layoutCohesion: 3,
          stats: { pages: 9, edges: 13 },
          nodes: [],
          edges: [],
        };
      },
    },
  });
  const { res, json } = await requestJson(env.api, 'POST', '/settings', { cohesion: 3 });
  assert.equal(res.status, 200, JSON.stringify(json));
  assert.equal(json.cohesion, 3);
  assert.equal(json.pages, 9);
  assert.equal(json.edges, 13);
  assert.equal(typeof json.layoutMs, 'number');
  assert.deepEqual(env.calls.savePrefs, { kb: 'demo', patch: { cohesion: 3 } });
  assert.deepEqual(seen.setCohesion, [3]);
  assert.deepEqual(seen.reindex, [{ layout: 'full' }]);
  assert.deepEqual(env.calls.queueLabels, [{ label: 'reindex' }]);
});

test('POST /settings：吸附系数越界 / 非数字 → 400 且不落盘、不重排', async () => {
  for (const bad of [9, -1, 'abc', null, true]) {
    const seen = { reindex: 0 };
    const env = makeEnv({
      kbOverrides: {
        async reindex() {
          seen.reindex += 1;
          return { stats: { pages: 0, edges: 0 } };
        },
      },
    });
    const { res, json } = await requestJson(env.api, 'POST', '/settings', { cohesion: bad });
    assert.equal(res.status, 400, `cohesion=${String(bad)} 应 400`);
    assert.equal(json.error.code, 'BAD_REQUEST');
    assert.equal(env.calls.savePrefs, undefined, '校验失败不应写偏好');
    assert.equal(seen.reindex, 0, '校验失败不应触发重排');
  }
});

test('POST /settings：改吸附系数时队列忙 → 409 QUEUE_BUSY', async () => {
  const env = makeEnv({
    kbOverrides: { cohesion: () => 2, setCohesion: (value) => value },
    depsOverrides: {
      queue: {
        async run() {
          throw Object.assign(new Error('队列忙'), { code: 'QUEUE_BUSY', retryable: true });
        },
        status: () => ({ busy: true, pending: 1, running: 'ingest' }),
      },
    },
  });
  const { res, json } = await requestJson(env.api, 'POST', '/settings', { cohesion: 2 });
  assert.equal(res.status, 409);
  assert.equal(json.error.code, 'QUEUE_BUSY');
});

test('POST /settings：同时改轮数与系数 → 一次 savePrefs，且只重排一次', async () => {
  const seen = { reindex: 0 };
  const env = makeEnv({
    kbOverrides: {
      cohesion: () => 1,
      setCohesion: (value) => value,
      async reindex() {
        seen.reindex += 1;
        return { stats: { pages: 3, edges: 2 } };
      },
    },
  });
  const { res, json } = await requestJson(env.api, 'POST', '/settings', { historyRounds: 32, cohesion: 1 });
  assert.equal(res.status, 200, JSON.stringify(json));
  assert.deepEqual(env.calls.savePrefs, { kb: 'demo', patch: { historyRounds: 32, cohesion: 1 } });
  assert.equal(seen.reindex, 1);
  assert.equal(json.historyRounds, 32);
  assert.equal(json.cohesion, 1);
});

test('POST /ask：把本库的记忆轮数传给问答模块', async () => {
  const env = makeEnv({
    depsOverrides: {
      getPrefs: async () => ({ historyRounds: 24 }),
      getAsk: () => ({
        async ask(question, options = {}) {
          env.calls.ask = { question, options };
          return { verdict: 'ok', steps: [], basis: [] };
        },
      }),
    },
  });
  const { res } = await requestJson(env.api, 'POST', '/ask', { question: 'q', stream: false });
  assert.equal(res.status, 200);
  assert.equal(env.calls.ask.options.historyRounds, 24);
});
