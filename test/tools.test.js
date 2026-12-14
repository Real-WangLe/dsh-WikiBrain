// tools.js 单元测试：六个 wiki_* 工具的定义形状、返回形状、截断与错误转换。
import test from 'node:test';
import assert from 'node:assert/strict';

import { registerTools } from '../lib/host/tools.js';

const MAX_JSON = 6000;

/** 收集 register 调用的假 ctx。 */
function makeToolsCtx({ failNames = [] } = {}) {
  /** @type {any[]} */
  const registered = [];
  /** @type {string[]} */
  const disposed = [];
  return {
    registered,
    disposed,
    ctx: {
      tools: {
        register(definition) {
          if (failNames.includes(definition.name)) throw new Error(`reserved name: ${definition.name}`);
          registered.push(definition);
          return () => disposed.push(definition.name);
        },
      },
    },
  };
}

function makeKb() {
  const page = {
    id: 'concept/kv-cache-full',
    title: '显存打满',
    type: 'Concept',
    body: `# 显存打满\n\n分页 KV 缓存保护动作后拒绝输出。\n\n[^serving-notes]: 推理运维说明 第4章 3.2\n`,
    trust: { tier: 'unverified', lamp: 'yellow', label: '未复核', reason: '' },
    links: [{ text: '分页 KV 缓存', href: '../entity/paged-kv.md', target: 'entity/paged-kv' }],
    sources: [{ id: 'serving-notes', resource: '/raw/serving-notes.md', title: '推理运维说明（示例）' }],
  };
  const byId = new Map([[page.id, page]]);
  return {
    name: 'kb-mini',
    root: '/tmp/kb-mini',
    page: (id) => byId.get(id) ?? null,
    bundle: () => ({ pages: [...byId.values()], byId }),
    status: () => ({
      name: 'kb-mini',
      root: '/tmp/kb-mini',
      title: 'kb-mini 测试知识库',
      counts: { pages: 1, edges: 0, sources: 1, verified: 0, unverified: 1, stale: 0, conflicts: 0, hashMismatch: 0 },
      scale: { pages: 1, limit: 500, warning: false },
      lastIndexedAt: '2026-12-09T00:00:00+08:00',
      lastError: null,
    }),
  };
}

/** @param {Record<string, any>} [overrides] */
function makeDeps(overrides = {}) {
  const kb = makeKb();
  const calls = { queryLimit: null, askArgs: null, ingestArgs: null, deepLint: false };
  const hits = Array.from({ length: 25 }, (_, index) => ({
    pageId: 'concept/kv-cache-full',
    anchor: `sec-${index}`,
    sectionTitle: `小节 ${index}`,
    snippet: `摘录 ${index}`,
    score: 1 / (index + 1),
  }));
  const deps = {
    ctx: null,
    getKb: () => kb,
    getSearch: () => ({
      query(q, options) {
        calls.queryLimit = options?.limit;
        return hits;
      },
    }),
    getAsk: () => ({
      async ask(question, options) {
        calls.askArgs = { question, options };
        return {
          verdict: 'ok',
          steps: [{ text: '先确认错误码', cite: ['concept/kv-cache-full'] }],
          note: '示例备注',
          used: ['concept/kv-cache-full'],
          basis: [
            { id: 'concept/kv-cache-full', title: '显存打满', type: 'Concept', lamp: 'yellow', label: '未复核', sections: ['现象'] },
          ],
          tokens: { input: 10, output: 20 },
        };
      },
    }),
    getIngest: () => ({
      async run(rawPath, options) {
        calls.ingestArgs = { rawPath, options };
        return {
          runId: 'run-1',
          path: rawPath,
          skipped: false,
          plan: {
            create: [{ id: 'concept/batch-backlog', op: 'create', title: '批处理队列水位异常', description: 'x', type: 'Concept' }],
            update: [{ id: 'concept/kv-cache-full', op: 'update', title: '显存打满', links: ['x'] }],
            conflicts: [{ a: 'concept/a', b: 'concept/b', topic: 't' }],
          },
          written: [{ id: 'concept/batch-backlog', op: 'create', historyAt: '20261209T000000000Z' }],
          errors: [{ id: 'concept/bad', code: 'WIKI_INVALID_PAGE', message: '类型不一致' }],
          tokens: { input: 100, output: 200 },
          resumed: false,
          performance: { timingsMs: { total: 12 }, modelCalls: { planning: 1, writing: 2 } },
        };
      },
    }),
    lint: {
      async lintBundle() {
        return {
          at: '2026-12-09T00:00:00+08:00',
          findings: Array.from({ length: 60 }, (_, index) => ({
            check: 'unverified',
            level: 'todo',
            id: `concept/p${index}`,
            message: '未复核',
          })),
          summary: { errors: 0, todos: 60, hints: 0 },
        };
      },
      async deepLint() {
        calls.deepLint = true;
        return { suggestions: [{ kind: 'missing', pages: ['concept/kv-cache-full'], topic: '缺出处', detail: '…' }] };
      },
    },
    queue: { status: () => ({ busy: true, pending: 2, running: 'reindex' }) },
    watcher: { status: () => ({ mode: 'ok', lastEventAt: '2026-12-09T00:00:00.000Z', errors: 0, skipped: 1 }) },
    getModel: () => ({ provider: 'deepseek', model: 'deepseek/deepseek-v4.1-flash' }),
    config: {},
    logger: { info() {}, warn() {}, error() {} },
    ...overrides,
  };
  return { deps, calls, kb };
}

/** @param {any[]} definitions @param {string} name */
function toolOf(definitions, name) {
  const found = definitions.find((item) => item.name === name);
  assert.ok(found, `缺少工具 ${name}`);
  return found;
}

/** 断言 parameters 是合法 JSON Schema（约定 §5.19 的形状）。 */
function assertValidParameters(definition) {
  const schema = definition.parameters;
  assert.equal(schema.type, 'object', `${definition.name}: type`);
  assert.equal(schema.additionalProperties, false, `${definition.name}: additionalProperties`);
  assert.equal(typeof schema.properties, 'object', `${definition.name}: properties`);
  assert.ok(!Array.isArray(schema.properties), `${definition.name}: properties`);
  assert.ok(Array.isArray(schema.required), `${definition.name}: required`);
  for (const key of schema.required) {
    assert.ok(Object.hasOwn(schema.properties, key), `${definition.name}: required ${key} 不在 properties 里`);
  }
  for (const [key, value] of Object.entries(schema.properties)) {
    assert.equal(typeof value, 'object', `${definition.name}.${key}: schema`);
    assert.equal(typeof value.type, 'string', `${definition.name}.${key}: type`);
    if (value.type === 'array') assert.equal(typeof value.items, 'object', `${definition.name}.${key}: items`);
  }
  assert.doesNotThrow(() => JSON.stringify(schema), `${definition.name}: 可序列化`);
}

test('注册六个 wiki_* 工具，没有 wiki_verify', () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps } = makeDeps();
  const dispose = registerTools({ ...deps, ctx });
  assert.equal(registered.length, 6);
  assert.deepEqual(
    registered.map((item) => item.name).sort(),
    ['wiki_ask', 'wiki_ingest', 'wiki_lint', 'wiki_read', 'wiki_search', 'wiki_status'],
  );
  assert.equal(registered.some((item) => item.name === 'wiki_verify'), false);
  dispose();
});

test('每个工具的定义形状合法，output.render 返回 text 段', () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps } = makeDeps();
  const dispose = registerTools({ ...deps, ctx });
  for (const definition of registered) {
    assert.equal(typeof definition.description, 'string');
    assert.ok(definition.description.length > 0);
    assert.equal(typeof definition.execute, 'function');
    assertValidParameters(definition);
    assert.equal(definition.output.schema.type, 'object');
    assert.equal(definition.output.schema.additionalProperties, true);
    const blocks = definition.output.render({}, { ok: true });
    assert.deepEqual(blocks, [{ type: 'text', text: '{"ok":true}' }]);
  }
  dispose();
});

test('dispose 注销全部工具，可重复调用', () => {
  const { ctx, registered, disposed } = makeToolsCtx();
  const { deps } = makeDeps();
  const dispose = registerTools({ ...deps, ctx });
  dispose();
  dispose();
  assert.equal(disposed.length, registered.length);
});

test('ctx.tools 不可用时不抛错，返回空 dispose', () => {
  const { deps } = makeDeps();
  const dispose = registerTools({ ...deps, ctx: {} });
  assert.equal(typeof dispose, 'function');
  assert.doesNotThrow(() => dispose());
});

test('单个工具注册失败只记日志，其余仍注册', () => {
  const { ctx, registered } = makeToolsCtx({ failNames: ['wiki_ask'] });
  const errors = [];
  const { deps } = makeDeps({ logger: { info() {}, warn() {}, error: (...args) => errors.push(args) } });
  assert.doesNotThrow(() => registerTools({ ...deps, ctx }));
  assert.equal(registered.length, 5);
  assert.equal(registered.some((item) => item.name === 'wiki_ask'), false);
  assert.equal(errors.length, 1);
});

test('wiki_status 返回 kb / counts / scale / watcher / queue / model', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps } = makeDeps();
  const dispose = registerTools({ ...deps, ctx });
  const value = await toolOf(registered, 'wiki_status').execute({}, {});
  assert.equal(value.kb.name, 'kb-mini');
  assert.equal(value.kb.title, 'kb-mini 测试知识库');
  assert.equal(value.counts.pages, 1);
  assert.equal(value.scale.limit, 500);
  assert.equal(value.watcher.mode, 'ok');
  assert.deepEqual(value.queue, { busy: true, pending: 2, running: 'reindex' });
  assert.deepEqual(value.model, { provider: 'deepseek', model: 'deepseek/deepseek-v4.1-flash' });
  dispose();
});

test('wiki_search 命中字段拼装，limit 上限 20、条数上限 20', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps, calls } = makeDeps();
  const dispose = registerTools({ ...deps, ctx });
  const value = await toolOf(registered, 'wiki_search').execute({ q: '显存打满', limit: 100 }, {});
  assert.equal(calls.queryLimit, 20);
  assert.equal(value.hits.length, 20);
  assert.deepEqual(Object.keys(value.hits[0]).sort(), ['id', 'label', 'lamp', 'section', 'snippet', 'title', 'type']);
  assert.equal(value.hits[0].id, 'concept/kv-cache-full');
  assert.equal(value.hits[0].title, '显存打满');
  assert.equal(value.hits[0].section, '小节 0');
  dispose();
});

test('wiki_search: limit 默认 8，q 为空或检索模块缺失 → 中文 Error', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps, calls } = makeDeps();
  const dispose = registerTools({ ...deps, ctx });
  await toolOf(registered, 'wiki_search').execute({ q: 'x' }, {});
  assert.equal(calls.queryLimit, 8);
  await assert.rejects(toolOf(registered, 'wiki_search').execute({ q: '  ' }, {}), /检索知识库失败/);
  dispose();

  const empty = makeToolsCtx();
  const missing = makeDeps();
  const dispose2 = registerTools({ ...missing.deps, ctx: empty.ctx, getSearch: null });
  await assert.rejects(toolOf(empty.registered, 'wiki_search').execute({ q: 'x' }, {}), /检索模块未装配/);
  dispose2();
});

test('wiki_read 返回正文/链接/来源，超长截断并标 truncated', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps, kb } = makeDeps();
  const dispose = registerTools({ ...deps, ctx });
  const value = await toolOf(registered, 'wiki_read').execute({ id: 'concept/kv-cache-full' }, {});
  assert.equal(value.id, 'concept/kv-cache-full');
  assert.equal(value.title, '显存打满');
  assert.equal(value.type, 'Concept');
  assert.equal(value.trust.lamp, 'yellow');
  assert.match(value.body, /分页 KV 缓存/);
  assert.equal(value.truncated, false);
  assert.deepEqual(value.links, [{ text: '分页 KV 缓存', target: 'entity/paged-kv' }]);
  assert.deepEqual(value.sources, [{ id: 'serving-notes', resource: '/raw/serving-notes.md', title: '推理运维说明（示例）' }]);

  const longPage = {
    id: 'concept/long',
    title: '长页',
    type: 'Concept',
    body: 'a'.repeat(MAX_JSON + 500),
    trust: { lamp: 'green', label: '已复核', tier: 'human-reviewed', reason: '' },
    links: [],
    sources: [],
  };
  kb.page = (id) => (id === longPage.id ? longPage : null);
  const truncated = await toolOf(registered, 'wiki_read').execute({ id: 'concept/long' }, {});
  assert.equal(truncated.truncated, true);
  assert.equal(truncated.id, 'concept/long');
  // 正文先截到 6000，再按整体 JSON ≤ 6000 的预算继续压缩（保住其它字段）。
  assert.ok(truncated.body.length > 0);
  assert.ok(truncated.body.length <= MAX_JSON);
  assert.ok(JSON.stringify(truncated).length <= MAX_JSON);
  dispose();
});

test('wiki_read：页面不存在 → 中文 Error（带 WIKI_NOT_FOUND，不含堆栈）', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps } = makeDeps();
  const dispose = registerTools({ ...deps, ctx });
  let thrown = null;
  try {
    await toolOf(registered, 'wiki_read').execute({ id: 'concept/missing' }, {});
  } catch (err) {
    thrown = err;
  }
  assert.ok(thrown instanceof Error);
  assert.match(thrown.message, /读取页面失败/);
  assert.match(thrown.message, /WIKI_NOT_FOUND/);
  assert.doesNotMatch(thrown.message, /\n\s+at /);
  dispose();
});

test('wiki_ask 精简结果：basis 只留 id/title/lamp', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps, calls } = makeDeps();
  const dispose = registerTools({ ...deps, ctx });
  const value = await toolOf(registered, 'wiki_ask').execute({ question: '显存打满怎么排查？', focus: ['concept/kv-cache-full'] }, {});
  assert.equal(value.verdict, 'ok');
  assert.deepEqual(value.basis, [{ id: 'concept/kv-cache-full', title: '显存打满', lamp: 'yellow' }]);
  assert.deepEqual(value.used, ['concept/kv-cache-full']);
  assert.deepEqual(value.steps, [{ text: '先确认错误码', cite: ['concept/kv-cache-full'] }]);
  assert.deepEqual(calls.askArgs.options.focus, ['concept/kv-cache-full']);
  assert.equal(calls.askArgs.question, '显存打满怎么排查？');
  dispose();
});

test('wiki_ingest 精简计划只留 id/op/title，errors 完整', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps, calls } = makeDeps();
  const dispose = registerTools({ ...deps, ctx });
  const value = await toolOf(registered, 'wiki_ingest').execute({ path: 'raw/案例.md', dryRun: true }, {});
  assert.equal(value.runId, 'run-1');
  assert.deepEqual(value.plan.create, [{ id: 'concept/batch-backlog', op: 'create', title: '批处理队列水位异常' }]);
  assert.deepEqual(value.plan.update, [{ id: 'concept/kv-cache-full', op: 'update', title: '显存打满' }]);
  assert.deepEqual(value.plan.conflicts, [{ a: 'concept/a', b: 'concept/b', topic: 't' }]);
  assert.deepEqual(value.errors, [{ id: 'concept/bad', code: 'WIKI_INVALID_PAGE', message: '类型不一致' }]);
  assert.deepEqual(value.performance, { timingsMs: { total: 12 }, modelCalls: { planning: 1, writing: 2 } });
  assert.equal(calls.ingestArgs.rawPath, 'raw/案例.md');
  assert.equal(calls.ingestArgs.options.dryRun, true);
  dispose();
});

test('wiki_lint：findings 截到 50 条，deep 时附带 deep', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps, calls } = makeDeps();
  const dispose = registerTools({ ...deps, ctx });
  const plain = await toolOf(registered, 'wiki_lint').execute({}, {});
  assert.equal(plain.totalFindings, 60);
  assert.equal(plain.findings.length, 50);
  assert.deepEqual(plain.summary, { errors: 0, todos: 60, hints: 0 });
  assert.equal(plain.deep, undefined);
  assert.equal(calls.deepLint, false);

  const deep = await toolOf(registered, 'wiki_lint').execute({ deep: true }, {});
  assert.equal(deep.findings.length, 50);
  assert.ok(Array.isArray(deep.deep.suggestions));
  assert.equal(calls.deepLint, true);
  dispose();
});

test('wiki_lint：bundle 尚未加载 → 中文 Error', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps, kb } = makeDeps();
  kb.bundle = () => null;
  const dispose = registerTools({ ...deps, ctx });
  await assert.rejects(toolOf(registered, 'wiki_lint').execute({}, {}), /知识库尚未加载完成/);
  dispose();
});

test('getKb 抛错 → 每个工具都转成中文 Error 且带 code', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps } = makeDeps({
    getKb: () => {
      const err = new Error('没有可用的知识库');
      err.code = 'KB_NOT_FOUND';
      throw err;
    },
  });
  const dispose = registerTools({ ...deps, ctx });
  for (const name of ['wiki_status', 'wiki_search', 'wiki_read', 'wiki_ask', 'wiki_ingest', 'wiki_lint']) {
    const definition = toolOf(registered, name);
    await assert.rejects(definition.execute({ id: 'x', q: 'x', question: 'x', path: 'raw/x.md' }, {}), (err) => {
      assert.ok(err instanceof Error, `${name}: Error`);
      assert.match(err.message, /KB_NOT_FOUND/, `${name}: code`);
      assert.match(err.message, /失败/, `${name}: 中文说明`);
      assert.doesNotMatch(err.message, /\n\s+at /, `${name}: 不泄露堆栈`);
      return true;
    });
  }
  dispose();
});

test('返回 JSON 超过 6000 字符时截断并标注', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps, kb } = makeDeps();
  // 20 条命中，每条摘录 400 字符 → 序列化明显超过 6000
  const longHits = Array.from({ length: 20 }, (_, index) => ({
    pageId: `concept/p${index}`,
    anchor: 'a',
    sectionTitle: '小节',
    snippet: '摘'.repeat(400),
    score: index,
  }));
  const dispose = registerTools({
    ...deps,
    ctx,
    getSearch: () => ({ query: () => longHits }),
  });
  const value = await toolOf(registered, 'wiki_search').execute({ q: 'x', limit: 20 }, {});
  assert.equal(value.truncated, true);
  assert.equal(typeof value.json, 'string');
  assert.ok(JSON.stringify(value).length <= MAX_JSON);
  assert.equal(kb.name, 'kb-mini');
  dispose();
});

test('getKb / getSearch / getAsk / getIngest 支持 async', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps } = makeDeps();
  const dispose = registerTools({
    ...deps,
    ctx,
    getKb: async () => deps.getKb(),
    getSearch: async () => deps.getSearch(),
  });
  const value = await toolOf(registered, 'wiki_search').execute({ q: 'x' }, {});
  assert.ok(Array.isArray(value.hits));
  dispose();
});

// ───────────────────────── lossless JSON（宿主的硬要求） ─────────────────────────
//
// 宿主（`@deepseek-ai/dsh-tools` → `dsh-util-values` 的 `isJsonValue`）只接受 lossless JSON：
// null / 布尔 / 字符串 / 有限且非 -0 的数 / 稠密数组 / 纯对象；`undefined`、NaN、Infinity、
// 类实例、稀疏数组一律拒绝，整次工具调用会报 `value is not lossless JSON`。
// 2026-12-10 开发实例实测：wiki_ask 因可选字段是 undefined 而必失败，wiki_ingest / wiki_lint 同理。
// 下面镜像同一套规则（不静态 import 宿主包，约定 §2）。

/** @param {unknown} value @param {Set<object>} [seen] */
function isLosslessJson(value, seen = new Set()) {
  if (value === null) return true;
  const type = typeof value;
  if (type === 'boolean' || type === 'string') return true;
  if (type === 'number') return Number.isFinite(value) && !Object.is(value, -0);
  if (type !== 'object') return false; // undefined / function / symbol / bigint
  if (seen.has(value)) return false; // 环
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        if (!(index in value)) return false; // 稀疏数组
        if (!isLosslessJson(value[index], seen)) return false;
      }
      return true;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return false; // Date / Map / Error 等类实例
    if (Object.getOwnPropertySymbols(value).length > 0) return false;
    for (const key of Object.keys(value)) {
      if (!isLosslessJson(value[key], seen)) return false;
    }
    return true;
  } finally {
    seen.delete(value);
  }
}

test('六个工具的返回值都是 lossless JSON', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps } = makeDeps();
  const dispose = registerTools({ ...deps, ctx });
  const args = { q: 'x', id: 'concept/kv-cache-full', question: 'x', path: 'raw/x.md' };
  for (const name of ['wiki_status', 'wiki_search', 'wiki_read', 'wiki_ask', 'wiki_ingest', 'wiki_lint']) {
    const value = await toolOf(registered, name).execute(args, {});
    assert.ok(isLosslessJson(value), `${name} 的返回值不是 lossless JSON：${JSON.stringify(value)}`);
  }
  dispose();
});

test('wiki_ask：ask.js 只在有值时带 note / conflicts / missing，输出不能带 undefined', async () => {
  const shapes = {
    ok: { verdict: 'ok', steps: [{ text: '步骤', cite: ['concept/kv-cache-full'] }], used: ['concept/kv-cache-full'], basis: [], tokens: { input: 1, output: 2 } },
    insufficient: { verdict: 'insufficient', steps: [], missing: ['缺规范规定值'], used: [], basis: [], tokens: { input: 1, output: 2 } },
    conflict: { verdict: 'conflict', steps: [], conflicts: [{ topic: 't', a: { id: 'x', quote: 'q' }, b: { id: 'y', quote: 'q' } }], used: [], basis: [], tokens: { input: 1, output: 2 } },
    not_found: { verdict: 'not_found', steps: [], note: '没检索到', missing: ['请换个说法'], used: [], basis: [], tokens: { input: 0, output: 0 } },
  };
  for (const [verdict, result] of Object.entries(shapes)) {
    const { ctx, registered } = makeToolsCtx();
    const { deps } = makeDeps({ getAsk: () => ({ ask: async () => result }) });
    const dispose = registerTools({ ...deps, ctx });
    const value = await toolOf(registered, 'wiki_ask').execute({ question: 'q' }, {});
    assert.ok(isLosslessJson(value), `verdict=${verdict} 的返回值不是 lossless JSON`);
    assert.equal(value.verdict, verdict);
    // 缺省的可选字段直接不出现（而不是 undefined）
    for (const key of ['note', 'conflicts', 'missing']) {
      assert.equal(Object.hasOwn(value, key), key in result, `verdict=${verdict}: ${key} 是否存在`);
    }
    dispose();
  }
});

test('wiki_ingest：reason / historyAt / errors[].id 缺省时输出仍是 lossless JSON', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps } = makeDeps({
    getIngest: () => ({
      run: async (rawPath) => ({
        runId: 'run-1',
        path: rawPath,
        skipped: false,
        plan: { create: [{ id: 'concept/a', op: 'create', title: 'A' }], update: [], conflicts: [] },
        written: [{ id: 'concept/a', op: 'create' }],
        errors: [{ code: 'X', id: undefined, message: 'm' }],
        tokens: { input: 1, output: 2 },
        resumed: false,
      }),
    }),
  });
  const dispose = registerTools({ ...deps, ctx });
  const value = await toolOf(registered, 'wiki_ingest').execute({ path: 'raw/x.md' }, {});
  assert.ok(isLosslessJson(value));
  assert.equal(Object.hasOwn(value, 'reason'), false);
  assert.equal(Object.hasOwn(value.written[0], 'historyAt'), false);
  assert.deepEqual(value.errors, [{ code: 'X', message: 'm' }]);
  dispose();
});

test('wiki_lint：findings 里的 undefined 字段被丢掉', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps } = makeDeps({
    lint: {
      async lintBundle() {
        return {
          findings: [{ check: 'unverified', level: 'todo', id: 'concept/kv-cache-full', message: '未复核', detail: undefined }],
          summary: { errors: 0, todos: 1, hints: 0 },
        };
      },
    },
  });
  const dispose = registerTools({ ...deps, ctx });
  const value = await toolOf(registered, 'wiki_lint').execute({}, {});
  assert.ok(isLosslessJson(value));
  assert.deepEqual(value.findings, [{ check: 'unverified', level: 'todo', id: 'concept/kv-cache-full', message: '未复核' }]);
  dispose();
});

test('净化：NaN / Infinity / -0 / Date / 稀疏数组都变成 lossless JSON', async () => {
  const { ctx, registered } = makeToolsCtx();
  const { deps, kb } = makeDeps();
  const sparse = [1, 2, 3];
  delete sparse[1];
  kb.status = () => ({
    name: 'kb-mini',
    root: '/tmp/kb-mini',
    title: 'kb-mini',
    counts: { pages: 1, ratio: NaN, big: Infinity, zero: -0, at: new Date('2026-12-09T00:00:00Z'), sparse },
    scale: { pages: 1, limit: 500, warning: false },
    lastIndexedAt: null,
    lastError: undefined,
  });
  const dispose = registerTools({ ...deps, ctx });
  const value = await toolOf(registered, 'wiki_status').execute({}, {});
  assert.ok(isLosslessJson(value), JSON.stringify(value));
  assert.equal(value.counts.ratio, null);
  assert.equal(value.counts.big, null);
  assert.equal(Object.is(value.counts.zero, 0), true);
  assert.equal(value.counts.at, '2026-12-09T00:00:00.000Z');
  assert.deepEqual(value.counts.sparse, [1, null, 3]);
  assert.equal(value.lastError, null); // 工具里是 `?? null`，不是 undefined
  dispose();
});

test('无法序列化的结果（BigInt / 环）→ { ok:false, truncated:true, message }', async () => {
  const circular = { name: 'kb-mini' };
  circular.self = circular;
  for (const counts of [{ pages: 1n }, circular]) {
    const { ctx, registered } = makeToolsCtx();
    const { deps, kb } = makeDeps();
    kb.status = () => ({ name: 'kb-mini', root: '/tmp/kb-mini', title: 'kb-mini', counts, scale: null });
    const dispose = registerTools({ ...deps, ctx });
    const value = await toolOf(registered, 'wiki_status').execute({}, {});
    assert.ok(isLosslessJson(value));
    assert.deepEqual(value, { ok: false, truncated: true, message: '结果无法序列化成 JSON' });
    dispose();
  }
});
