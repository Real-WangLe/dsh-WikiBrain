// plugin.test.js —— lib/index.js 的装配冒烟测试（假 ctx + 真实 host 模块 + kb-mini 夹具）。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { apply } from '../lib/index.js';

const REPO = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.join(REPO, 'test', 'fixtures', 'kb-mini');
const TMP_ROOT = path.join(REPO, '.tmp-test');
const API_ROOT = '/api/wiki-brain';
const STATIC_PREFIX = '/wiki-brain';

/** 约定 §6 的路由（测试独立列出，防实现与自身表互相印证）。 */
const EXPECTED_ROUTES = [
  ['POST', '/ask'],
  ['GET', '/ask/sessions'],
  ['POST', '/ask/sessions'],
  ['POST', '/ask/sessions/delete'],
  ['POST', '/ingest'],
  ['POST', '/lint'],
  ['POST', '/page/delete'],
  ['POST', '/page/restore'],
  ['POST', '/page/retire'],
  ['POST', '/page/rollback'],
  ['POST', '/reindex'],
  ['POST', '/verify'],
  ['GET', '/asset'],
  ['GET', '/diagnostics'],
  ['GET', '/graph'],
  ['GET', '/ingest/status'],
  ['GET', '/lint'],
  ['GET', '/page'],
  ['GET', '/page/history'],
  ['GET', '/raw'],
  ['GET', '/raw/file'],
  ['GET', '/search'],
  ['GET', '/status'],
  ['GET', '/trash'],
  // 知识库管理（干净安装的「开始使用」引导 + 删除知识库 + 从本机导入 raw）
  ['GET', '/kb/list'],
  ['POST', '/kb/create'],
  ['POST', '/kb/delete'],
  ['GET', '/settings'],
  ['POST', '/settings'],
  ['GET', '/models'],
  ['POST', '/model'],
  ['POST', '/raw/import'],
];

/** 宿主以 path 为唯一键注册路由：同一路径的多个方法合并成一条，所以注册条数 = 唯一路径数。 */
const EXPECTED_PATH_COUNT = new Set(EXPECTED_ROUTES.map(([, routePath]) => routePath)).size;

const FAKE_LLM_SELECTION = { provider: 'deepseek', model: 'deepseek/deepseek-v4.1-flash', source: 'default' };

const tmpDirs = [];
const contexts = [];

after(async () => {
  for (const ctx of contexts) {
    for (const item of [...ctx.disposers].reverse()) {
      try {
        await item.disposer();
      } catch {
        /* 已卸载 */
      }
    }
  }
  for (const dir of tmpDirs) await fs.rm(dir, { recursive: true, force: true });
});

async function makeTmpDir(prefix = 'I1b-plugin-') {
  await fs.mkdir(TMP_ROOT, { recursive: true });
  const dir = await fs.mkdtemp(path.join(TMP_ROOT, prefix));
  tmpDirs.push(dir);
  return dir;
}

/** root 里放一份 kb-mini 副本（root 的每个含 index.md 子目录 = 一个知识库）。 */
async function makeRoot() {
  const root = await makeTmpDir();
  await fs.cp(FIXTURE, path.join(root, 'kb-mini'), { recursive: true });
  return root;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createLogger(record) {
  const entry = (level) => (...args) => record.logs.push({ level, args });
  return { info: entry('info'), warn: entry('warn'), error: entry('error') };
}

/**
 * 假 Cordis ctx：`inject(deps, fn)` 用带这些服务的子 ctx 立即调用（缺服务则跳过，
 * 与 Cordis 语义一致）；`effect(fn)` 立即执行并收集 disposer。
 */
function createFakeCtx({ services, record }) {
  return {
    // Cordis 的子 ctx 会把注入的服务直接暴露成属性（`c.connection` / `c.tools`）。
    ...services,
    logger: record.logger,
    get: (name) => (Object.hasOwn(services, name) ? services[name] : undefined),
    inject(deps, fn) {
      /** @type {Record<string, any>} */
      const childServices = {};
      for (const dep of deps) {
        if (!Object.hasOwn(services, dep)) return;
        childServices[dep] = services[dep];
      }
      fn(createFakeCtx({ services: childServices, record }));
    },
    effect(fn, label) {
      const disposer = fn();
      if (typeof disposer === 'function') record.disposers.push({ label, disposer });
      return () => {};
    },
  };
}

/** 造一套宿主服务 + 记录容器。 */
function makeHost({ failPath = null, llmText = 'OK', agents = null } = {}) {
  const record = {
    logs: [],
    apiRoutes: [],
    staticRoutes: [],
    tools: [],
    disposers: [],
    disposed: [],
    llmCalls: 0,
  };
  record.logger = createLogger(record);

  const services = {
    connection: {
      fetch: {
        register(route) {
          if (failPath !== null && route.path === failPath) throw new Error(`boom: ${route.path}`);
          record.apiRoutes.push(route);
          return async () => record.disposed.push(`api:${route.path}`);
        },
      },
    },
    webServer: {
      register(route) {
        record.staticRoutes.push(route);
        return () => record.disposed.push(`static:${route.path}`);
      },
    },
    tools: {
      register(definition) {
        record.tools.push(definition);
        return () => record.disposed.push(`tool:${definition.name}`);
      },
    },
    llm: {
      async *stream() {
        record.llmCalls += 1;
        yield { type: 'text-delta', text: llmText };
        yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
      async resolveModelInfo() {
        return { inputModalities: ['text', 'image'] };
      },
    },
    agentDefaultModel: { currentSelection: () => FAKE_LLM_SELECTION },
    dshHomePath: (segment) => path.join(TMP_ROOT, 'dsh-home', segment),
  };
  if (agents) services.agents = agents;

  const ctx = createFakeCtx({ services, record });
  contexts.push({ record, get disposers() { return record.disposers; } });
  return { ctx, record, services };
}

function routeOf(record, routePath) {
  const route = record.apiRoutes.find((item) => item.path === `${API_ROOT}${routePath}`);
  assert.ok(route, `没有注册 ${API_ROOT}${routePath}`);
  return route;
}

async function call(record, routePath, url, init) {
  const route = routeOf(record, routePath);
  return route.fetch(new Request(`http://dsh.invalid${API_ROOT}${url}`, init));
}

async function callJson(record, routePath, url, init) {
  const response = await call(record, routePath, url, init);
  const text = await response.text();
  /** @type {any} */
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { response, body };
}

/** 等后台 `kb.load()`：轮询 /status 直到 counts.pages > 0。 */
async function waitForLoad(record, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const { response, body } = await callJson(record, '/status', '/status');
    assert.equal(response.status, 200);
    last = body;
    if ((body?.counts?.pages ?? 0) > 0) return body;
    await sleep(50);
  }
  throw new Error(`等待 kb.load() 超时，最后一次 /status = ${JSON.stringify(last)}`);
}

test('装配：方法合并成唯一路径 /api 路由、静态前缀、6 个工具（没有 wiki_verify）', async () => {
  const root = await makeRoot();
  const { ctx, record } = makeHost();
  assert.doesNotThrow(() => apply(ctx, { seedExample: false, root, kb: 'kb-mini' }));

  assert.equal(record.apiRoutes.length, EXPECTED_PATH_COUNT);
  const actual = record.apiRoutes.flatMap((item) => item.methods.map((method) => `${method} ${item.path}`)).sort();
  const expected = EXPECTED_ROUTES.map(([method, routePath]) => `${method} ${API_ROOT}${routePath}`).sort();
  assert.deepEqual(actual, expected);
  for (const route of record.apiRoutes) {
    assert.ok(route.path.startsWith(`${API_ROOT}/`), `路由必须带 ${API_ROOT} 前缀：${route.path}`);
    assert.ok(route.methods.length >= 1 && route.methods.length <= 2);
    assert.ok(route.methods.every((method) => ['GET', 'POST'].includes(method)));
    assert.equal(new Set(route.methods).size, route.methods.length, '同一路由的方法不能重复');
    assert.equal(route.requestBody, 'buffered');
    assert.equal(typeof route.fetch, 'function');
  }
  // 同一路径不能注册两次（宿主会抛 already registered）
  assert.equal(new Set(record.apiRoutes.map((item) => item.path)).size, record.apiRoutes.length);
  const lintRoute = record.apiRoutes.find((item) => item.path === `${API_ROOT}/lint`);
  assert.deepEqual([...lintRoute.methods].sort(), ['GET', 'POST']);

  assert.equal(record.staticRoutes.length, 1);
  assert.equal(record.staticRoutes[0].kind, 'prefix');
  assert.equal(record.staticRoutes[0].path, STATIC_PREFIX);
  assert.equal(typeof record.staticRoutes[0].handler, 'function');

  assert.equal(record.tools.length, 6);
  assert.deepEqual(
    record.tools.map((item) => item.name).sort(),
    ['wiki_ask', 'wiki_ingest', 'wiki_lint', 'wiki_read', 'wiki_search', 'wiki_status'],
  );
  assert.equal(record.tools.some((item) => item.name === 'wiki_verify'), false);

  // 正常装配不应有 error 级日志
  const errors = record.logs.filter((item) => item.level === 'error');
  assert.deepEqual(errors, []);
});

test('route.register 抛错：logger.error 被调用且 apply 不抛，其余路由照常注册', async () => {
  const root = await makeRoot();
  const failing = `${API_ROOT}/ask`;
  const { ctx, record } = makeHost({ failPath: failing });
  assert.doesNotThrow(() => apply(ctx, { seedExample: false, root, kb: 'kb-mini' }));

  assert.equal(record.apiRoutes.length, EXPECTED_PATH_COUNT - 1);
  assert.equal(record.apiRoutes.some((item) => item.path === failing), false);
  const errors = record.logs.filter((item) => item.level === 'error');
  assert.ok(errors.length >= 1);
  assert.ok(errors.some((item) => JSON.stringify(item.args).includes(failing)));
  // 静态路由与工具不受影响
  assert.equal(record.staticRoutes.length, 1);
  assert.equal(record.tools.length, 6);
});

test('GET /status：200 + counts.pages 正确 + model/kbList', async () => {
  const root = await makeRoot();
  const { ctx, record } = makeHost();
  apply(ctx, { seedExample: false, root, kb: 'kb-mini' });
  const body = await waitForLoad(record);

  assert.equal(body.ok, true);
  assert.equal(body.kb.name, 'kb-mini');
  assert.equal(body.kb.title, 'kb-mini 测试知识库');
  assert.equal(body.counts.pages, 9);
  assert.ok(body.counts.edges > 0);
  assert.equal(body.scale.limit, 500);
  assert.equal(body.scale.warning, false);
  assert.ok(['ok', 'polling'].includes(body.watcher.mode));
  assert.equal(typeof body.queue.busy, 'boolean');
  assert.deepEqual(body.model, FAKE_LLM_SELECTION);
  assert.deepEqual(body.kbList, [{ name: 'kb-mini', title: 'kb-mini 测试知识库' }]);
  assert.deepEqual(body.notices, []);
});

test('GET /graph：200 + nodes.length 正确', async () => {
  const root = await makeRoot();
  const { ctx, record } = makeHost();
  apply(ctx, { seedExample: false, root, kb: 'kb-mini' });
  await waitForLoad(record);

  const { response, body } = await callJson(record, '/graph', '/graph');
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.kb, 'kb-mini');
  assert.equal(body.nodes.length, 9);
  assert.equal(body.nodes.length, body.stats.pages);
  assert.ok(body.edges.length > 0);
  // 主题（领域）退役：payload 与 nodes[] 都不再有 domain(s)
  assert.equal('domains' in body, false);
  assert.equal('domains' in body.stats, false);
  for (const node of body.nodes) {
    assert.equal(typeof node.id, 'string');
    assert.equal(typeof node.title, 'string');
    assert.equal(typeof node.lamp, 'string');
    assert.equal(typeof node.x, 'number');
    assert.equal('domain' in node, false);
  }
});

test('GET /diagnostics：版本、路由表、队列与 kb 信息', async () => {
  const root = await makeRoot();
  const { ctx, record } = makeHost();
  apply(ctx, { seedExample: false, root, kb: 'kb-mini' });

  const { response, body } = await callJson(record, '/diagnostics', '/diagnostics');
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.match(body.version, /^\d+\.\d+\.\d+/);
  assert.deepEqual(
    [...body.routes].sort(),
    EXPECTED_ROUTES.map(([method, routePath]) => `${method} ${API_ROOT}${routePath}`).sort(),
  );
  assert.equal(body.kb.name, 'kb-mini');
  assert.equal(body.kb.root, path.join(root, 'kb-mini'));
  assert.equal(body.kb.exists, true);
  assert.equal(body.lastError, null);
  assert.ok(['ok', 'polling'].includes(body.watcher.mode));
  assert.equal(typeof body.queue.busy, 'boolean');
});

test('GET /page 与 /raw：deps 接线正确（历史、来源、raw 清单）', async () => {
  const root = await makeRoot();
  const { ctx, record } = makeHost();
  apply(ctx, { seedExample: false, root, kb: 'kb-mini' });
  await waitForLoad(record);

  const page = await callJson(record, '/page', '/page?id=concept/kv-cache-full');
  assert.equal(page.response.status, 200);
  assert.equal(page.body.page.id, 'concept/kv-cache-full');
  assert.equal(page.body.page.historyCount, 0);
  assert.equal(typeof page.body.page.trust.lamp, 'string');
  assert.ok(Array.isArray(page.body.page.sources));

  const raw = await callJson(record, '/raw', '/raw');
  assert.equal(raw.response.status, 200);
  assert.equal(raw.body.files.length, 2);
  assert.deepEqual(raw.body.files.map((item) => item.path), ['raw/batch-notes.md', 'raw/serving-notes.md']);
  assert.equal(raw.body.files.every((item) => item.ingested === false), true);

  const search = await callJson(record, '/search', '/search?q=显存打满&limit=5');
  assert.equal(search.response.status, 200);
  assert.ok(Array.isArray(search.body.hits));
  assert.ok(search.body.hits.length > 0);
});

test('POST /ask：SSE basis → answer（验证 getAsk 与 llm 代理接线）', async () => {
  const answerJson = JSON.stringify({
    verdict: 'ok',
    steps: [{ text: '先读错误码，再查散热与命中率。', cite: ['concept/kv-cache-full'] }],
    note: '示例备注',
  });
  const root = await makeRoot();
  const { ctx, record } = makeHost({ llmText: answerJson });
  apply(ctx, { seedExample: false, root, kb: 'kb-mini' });
  await waitForLoad(record);

  const response = await call(record, '/ask', '/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: '显存打满怎么排查？' }),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/);
  const text = await response.text();
  const frames = text
    .split('\n\n')
    .filter((frame) => frame.trim() !== '')
    .map((frame) => {
      const event = /^event: (.+)$/m.exec(frame)?.[1] ?? '';
      const data = /^data: (.+)$/m.exec(frame)?.[1] ?? '';
      return { event, data: JSON.parse(data) };
    });
  const events = frames.map((frame) => frame.event);
  assert.ok(events.includes('basis'));
  assert.ok(events.includes('answer'));
  const basis = frames.find((frame) => frame.event === 'basis').data;
  assert.ok(basis.pages.length > 0);
  assert.equal(basis.pages[0].id, 'concept/kv-cache-full');
  const answer = frames.find((frame) => frame.event === 'answer').data;
  assert.equal(answer.verdict, 'ok');
  assert.deepEqual(answer.steps[0].cite, ['concept/kv-cache-full']);
  assert.equal(answer.basis, undefined); // answer 事件里不含 basis
});

test('POST /ask stream:false：一次 JSON 返回', async () => {
  const answerJson = JSON.stringify({
    verdict: 'ok',
    steps: [{ text: '先读错误码。', cite: ['concept/kv-cache-full'] }],
  });
  const root = await makeRoot();
  const { ctx, record } = makeHost({ llmText: answerJson });
  apply(ctx, { seedExample: false, root, kb: 'kb-mini' });
  await waitForLoad(record);

  const { response, body } = await callJson(record, '/ask', '/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: '显存打满怎么排查？', stream: false }),
  });
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.ok(Array.isArray(body.basis));
  assert.equal(body.answer.verdict, 'ok');
  assert.equal(body.answer.basis, undefined);
});

test('POST /ingest dryRun：返回规划（验证 getIngest / parse / 队列接线）', async () => {
  const planJson = JSON.stringify({
    source: { id: 'short', title: '示例资料', resource: '/raw/short.md' },
    pages: [
      {
        op: 'create',
        id: 'concept/batch-backlog-2',
        type: 'Concept',
        title: '批处理队列水位补充',
        description: '示例说明',
        links: ['concept/batch-backlog'],
        conflicts: [],
      },
    ],
  });
  const root = await makeRoot();
  const { ctx, record } = makeHost({ llmText: planJson });
  apply(ctx, { seedExample: false, root, kb: 'kb-mini' });
  await waitForLoad(record);
  // 短资料 → 只有一个规划块（模型桩只返回一份计划）
  await fs.writeFile(path.join(root, 'kb-mini', 'raw', 'short.md'), '# 短资料\n\n批处理队列水位示例。\n');

  const { response, body } = await callJson(record, '/ingest', '/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: 'raw/short.md', dryRun: true, stream: false }),
  });
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.path, 'raw/short.md');
  assert.equal(body.skipped, false);
  assert.deepEqual(body.plan.create.map((item) => item.id), ['concept/batch-backlog-2']);
  assert.equal(body.plan.create[0].op, 'create');
  assert.deepEqual(body.written, []);
  // dryRun 不落盘
  await assert.rejects(fs.stat(path.join(root, 'kb-mini', 'concept', 'batch-press-2.md')));
});

test('405 / 404 / KB_NOT_FOUND 都走 api.js 的错误映射', async () => {
  const root = await makeRoot();
  const { ctx, record } = makeHost();
  apply(ctx, { seedExample: false, root, kb: 'kb-mini' });
  await waitForLoad(record);

  const wrongMethod = await callJson(record, '/status', '/status', { method: 'POST', body: '{}' });
  assert.equal(wrongMethod.response.status, 405);
  assert.equal(wrongMethod.body.error.code, 'METHOD_NOT_ALLOWED');

  const unknown = await call(record, '/status', '/nope');
  assert.equal(unknown.status, 404);
  const unknownBody = await unknown.json();
  assert.equal(unknownBody.error.code, 'NOT_FOUND');

  const missingKb = await callJson(record, '/status', '/status?kb=nope');
  assert.equal(missingKb.response.status, 404);
  assert.equal(missingKb.body.error.code, 'KB_NOT_FOUND');
});

test('工具 execute 走同一批依赖：wiki_status / wiki_read', async () => {
  const root = await makeRoot();
  const { ctx, record } = makeHost();
  apply(ctx, { seedExample: false, root, kb: 'kb-mini' });
  await waitForLoad(record);

  const statusTool = record.tools.find((item) => item.name === 'wiki_status');
  const status = await statusTool.execute({}, {});
  assert.equal(status.kb.name, 'kb-mini');
  assert.equal(status.counts.pages, 9);
  assert.deepEqual(status.model, FAKE_LLM_SELECTION);

  const readTool = record.tools.find((item) => item.name === 'wiki_read');
  const page = await readTool.execute({ id: 'concept/kv-cache-full' }, {});
  assert.equal(page.id, 'concept/kv-cache-full');
  assert.match(page.body, /推理/);
});

test('dispose：所有 disposer 逆序执行不抛错，之后 /status 仍可读', async () => {
  const root = await makeRoot();
  const { ctx, record } = makeHost();
  apply(ctx, { seedExample: false, root, kb: 'kb-mini' });
  await waitForLoad(record);

  assert.ok(record.disposers.length >= 1 + 1 + 6 + 1); // 静态 + 工具 + 路由 + dispose
  for (const item of [...record.disposers].reverse()) {
    assert.doesNotThrow(() => item.disposer());
  }

  // 路由 disposer 已逐个调用（async 的 await 一下）
  await sleep(10);
  assert.equal(record.disposed.filter((item) => item.startsWith('api:')).length, EXPECTED_PATH_COUNT);
  assert.equal(record.disposed.filter((item) => item.startsWith('tool:')).length, 6);
  assert.equal(record.disposed.filter((item) => item.startsWith('static:')).length, 1);

  // watcher 已停、search 已关：状态接口不再抛错
  const status = await callJson(record, '/status', '/status');
  assert.equal(status.response.status, 200);
  assert.equal(status.body.kb.name, 'kb-mini');
});

test('一个知识库都没有：warn + 路由照常注册 + /status 报 KB_NOT_FOUND', async () => {
  const emptyRoot = await makeTmpDir();
  const { ctx, record } = makeHost();
  assert.doesNotThrow(() => apply(ctx, { seedExample: false, root: emptyRoot, kb: 'missing-kb' }));

  assert.equal(record.apiRoutes.length, EXPECTED_PATH_COUNT);
  assert.equal(record.staticRoutes.length, 1);
  assert.equal(record.tools.length, 6);
  assert.ok(record.logs.some((item) => item.level === 'warn' && JSON.stringify(item.args).includes('没有找到知识库')));

  const { response, body } = await callJson(record, '/status', '/status');
  assert.equal(response.status, 404);
  assert.equal(body.error.code, 'KB_NOT_FOUND');

  const graph = await callJson(record, '/graph', '/graph');
  assert.equal(graph.response.status, 404);
  assert.equal(graph.body.error.code, 'KB_NOT_FOUND');
});

test('配置无效（root 缺失）也以兜底 root 装配，不抛错', async () => {
  const { ctx, record } = makeHost();
  // 不传 root：resolveRoot 走 dshHomePath 兜底（假 ctx 提供），目录不存在 → 0 个知识库。
  // 注意：这个假 home 是固定路径（TMP_ROOT/dsh-home），别的用例可能已经把示例库播到这里，
  // 所以先清一次，保证「目录里没有知识库」这个前提成立。
  await fs.rm(path.join(TMP_ROOT, 'dsh-home', 'wiki-brain', 'LLM通用知识库'), { recursive: true, force: true });
  await fs.rm(path.join(TMP_ROOT, 'dsh-home', 'wiki-brain', '.wiki-brain'), { recursive: true, force: true });
  assert.doesNotThrow(() => apply(ctx, { seedExample: false }));
  assert.equal(record.apiRoutes.length, EXPECTED_PATH_COUNT);
  const { response, body } = await callJson(record, '/status', '/status');
  assert.equal(response.status, 404);
  assert.equal(body.error.code, 'KB_NOT_FOUND');
});

test('连接服务缺失：/api 路由不注册，但静态与工具仍装配', async () => {
  const root = await makeRoot();
  const { record } = makeHost();
  /** @type {any} */
  const services = {
    webServer: {
      register(route) {
        record.staticRoutes.push(route);
        return () => record.disposed.push(`static:${route.path}`);
      },
    },
    tools: {
      register(definition) {
        record.tools.push(definition);
        return () => record.disposed.push(`tool:${definition.name}`);
      },
    },
  };
  const ctx = createFakeCtx({ services, record });
  contexts.push({ record, get disposers() { return record.disposers; } });
  assert.doesNotThrow(() => apply(ctx, { seedExample: false, root, kb: 'kb-mini' }));
  assert.equal(record.apiRoutes.length, 0);
  assert.equal(record.staticRoutes.length, 1);
  assert.equal(record.tools.length, 6);
});


test('POST /ask：DSH Agent 正在跑时，星图交互式问答立即让行且不调用模型', async () => {
  const root = await makeRoot();
  const { ctx, record } = makeHost({ agents: { list: () => [{ status: 'running' }] } });
  apply(ctx, { seedExample: false, root, kb: 'kb-mini' });
  await waitForLoad(record);

  const response = await call(record, '/ask', '/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: '显存打满怎么排查？' }),
  });
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.match(text, /event: error/);
  assert.match(text, /LLM_CHANNEL_BUSY/);
  assert.match(text, /不抢占模型通道/);
  assert.equal(record.llmCalls, 0, '让行时不应发起模型调用');
});

test('POST /ask：DSH Agent 自己通过 wiki_ask 提问时不被让行规则锁死', async () => {
  const answerJson = JSON.stringify({
    verdict: 'ok',
    steps: [{ text: '先读错误码，再查散热与命中率。', cite: ['concept/kv-cache-full'] }],
  });
  const root = await makeRoot();
  const agents = {
    list: () => [{ status: 'running' }],
    currentInitiator: () => ({ id: 'agent-1' }),
  };
  const { ctx, record } = makeHost({ llmText: answerJson, agents });
  apply(ctx, { seedExample: false, root, kb: 'kb-mini' });
  await waitForLoad(record);

  const response = await call(record, '/ask', '/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: '显存打满怎么排查？' }),
  });
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.match(text, /event: answer/);
  assert.equal(record.llmCalls, 1, 'Agent 工具调用应绕过让行规则并正常调模型');
});
