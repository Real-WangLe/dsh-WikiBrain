/**
 * ingest.test.js — `lib/host/ingest.js` 的测试（约定 §5.13、开发任务 C2 的 15 条用例）。
 *
 * 桩：`llm` 按系统提示词区分「规划 / 写页」两次调用；`kb` 是临时目录上实现 §5.10 的
 * 最小对象（`bundle()` 走 `scanBundle`、`page(id)` 查 `byId`、`reindex` 重算 index.md）。
 * 临时知识库都建在 `.tmp-test/` 下，测试结束只删自己建的子目录。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { scanBundle, renderIndex } from '../lib/host/bundle.js';
import { createWriteQueue } from '../lib/host/queue.js';
import { createHistory } from '../lib/host/history.js';
import { createIngest, PLAN_SYSTEM_PROMPT, WRITE_SYSTEM_PROMPT, selectCatalogPages } from '../lib/host/ingest.js';
import * as parseModule from '../lib/host/parse.js';
import {
  ensureDir,
  listFilesRecursive,
  pathExists,
  readTextFile,
  resolveInRoot,
  writeFileAtomic,
} from '../lib/host/fsx.js';
import { KNOWN_KEYS, computeTrust, parsePage, serializePage } from '../lib/host/wiki.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const FIXTURE_KB = path.join(REPO, 'test', 'fixtures', 'kb-mini');
const INGEST_FIXTURES = path.join(REPO, 'test', 'fixtures', 'ingest');
const TMP_ROOT = path.join(REPO, '.tmp-test');
await fs.mkdir(TMP_ROOT, { recursive: true });

const NOW = () => new Date('2026-12-09T10:00:00+08:00');
const SILENT = { info() {}, warn() {}, error() {} };
const MODEL = 'stub/deepseek-v4.1-flash';
const SOURCE = { id: 'note', title: '显存打满补充说明（示例）', resource: '/raw/note.md' };

// ------------------------------------------------------------------ 夹具

/** 建一个临时知识库（kb-mini 的副本），返回根目录。 */
async function makeKb(t) {
  const dir = await fs.mkdtemp(path.join(TMP_ROOT, 'c2-'));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  const root = path.join(dir, 'kb');
  await fs.cp(FIXTURE_KB, root, { recursive: true });
  return root;
}

/** 把 test/fixtures/ingest 下的资料复制进 `<kb>/raw/`。 */
async function addRaw(root, name) {
  await ensureDir(path.join(root, 'raw'));
  await fs.copyFile(path.join(INGEST_FIXTURES, name), path.join(root, 'raw', name));
}

/** 目录快照（排除 .wiki-brain/history 与 staging，它们不进"字节级不变"的验收范围）。 */
async function snapshot(root) {
  const files = await listFilesRecursive(root, { ignore: ['history', 'staging'] });
  /** @type {Record<string, string|null>} */
  const out = {};
  for (const rel of files) {
    try {
      out[rel] = await readTextFile(path.join(root, rel));
    } catch {
      out[rel] = null;
    }
  }
  return out;
}

/** 实现约定 §5.10 的最小 kb。 */
function createTestKb(root) {
  /** @type {any} */
  let snap = null;
  return {
    root,
    async load() {
      snap = await scanBundle(root, { now: NOW });
      return snap;
    },
    bundle() {
      return snap;
    },
    page(id) {
      return snap?.byId.get(id) ?? null;
    },
    async writePage(page) {
      const abs = resolveInRoot(root, page.path);
      await ensureDir(path.dirname(abs));
      await writeFileAtomic(abs, serializePage(page));
    },
    async reindex() {
      snap = await scanBundle(root, { now: NOW });
      await writeFileAtomic(path.join(root, 'index.md'), renderIndex(snap));
      return { nodes: [], edges: [] };
    },
  };
}

/** 组装一次 ingest（真实 queue / history，桩 llm）；`parse` / `logger` 可覆盖。 */
function makeIngest({ root, kb, llm, reindex, transcribeImage, limits, parse, logger }) {
  const queue = createWriteQueue({});
  const history = createHistory({ root, now: NOW });
  const ingest = createIngest({
    kb,
    parse: parse ?? parseModule,
    llm,
    queue,
    history,
    reindex: reindex ?? ((opts) => kb.reindex(opts)),
    transcribeImage,
    logger: logger ?? SILENT,
    now: NOW,
    limits,
  });
  return { ingest, queue, history };
}

/**
 * 桩 llm：按系统提示词前缀区分 plan / write；spec 可以是数组（按调用序号取，越界复用最后一项）
 * 或函数 `({ system, messages, n, kind }) => json | Error`。
 */
function stubLlm({ plan, write, delayMs = 0 } = {}) {
  /** @type {{kind:string, n:number, system:string, messages:any[]}[]} */
  const calls = [];
  const counts = { plan: 0, write: 0 };
  const llm = {
    calls,
    counts,
    selection: () => ({ provider: 'stub', model: MODEL }),
    async call(opts) {
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      const kind = String(opts.system).startsWith(PLAN_SYSTEM_PROMPT) ? 'plan' : 'write';
      const n = counts[kind];
      counts[kind] += 1;
      calls.push({ kind, n, system: opts.system, messages: opts.messages, maxContinuations: opts.maxContinuations });
      const spec = kind === 'plan' ? plan : write;
      const item = typeof spec === 'function' ? await spec({ ...opts, n, kind }) : Array.isArray(spec) ? spec[Math.min(n, spec.length - 1)] : spec;
      if (item instanceof Error) throw item;
      return {
        text: JSON.stringify(item),
        json: item,
        usage: { input: 11, output: 22 },
        finishKind: 'stop',
        truncated: false,
        attempts: 1,
      };
    },
  };
  return llm;
}

// ------------------------------------------------------------------ 模型输出构造

const BODY_NEW =
  '# 显存打满复位前置条件\n\n复位前必须确认加速卡温度低于 60 ℃（示例阈值），并确认 MemQuota 配额已释放。[^note]\n\n' +
  '# 相关页面\n\n参考[显存打满](../concept/kv-cache-full.md)。\n\n[^note]: 显存打满补充说明（示例）第 5 章\n';

const BODY_UPDATE =
  '# 显存打满\n\n补充：复位前必须确认加速卡温度低于 60 ℃，并确认 MemQuota 配额已释放。[^note]\n\n' +
  '# 可能原因\n\nKV 缓存显存过载、缓存命中率偏差超限、MemQuota 未闭合。[^note]\n\n' +
  '# 排查入口\n\n按[显存打满排查流程](../procedure/sop-oom.md)逐项检查。\n\n' +
  '[^note]: 显存打满补充说明（示例）第 5 章\n';

/** @param {Record<string, any>} [overrides] */
function planPage(overrides = {}) {
  return {
    op: 'create',
    id: 'concept/kv-cache-full-note',
    type: 'Concept',
    title: '显存打满复位前置条件',
    description: '复位前必须确认加速卡温度低于 60 ℃ 且 MemQuota 配额已释放。',
    links: ['concept/kv-cache-full'],
    conflicts: [],
    ...overrides,
  };
}

/** @param {Record<string, any>[]} pages */
function planJson(pages, source = SOURCE) {
  return { source, pages };
}

/** @param {{ body:string, title?:string, tags?:string[], description?:string, status?:string }} opts */
function writeJson({ body, title = '显存打满复位前置条件', description = '复位前必须确认加速卡温度低于 60 ℃ 且 MemQuota 配额已释放。', tags = ['推理'], status = 'stable' }) {
  return {
    frontmatter: {
      type: 'Concept',
      title,
      description,
      tags,
      status,
      sources: [],
    },
    body,
  };
}

/** 从写页用户消息里抽出计划 JSON。 */
function planFromMessages(messages) {
  const content = messages.map((message) => String(message.content)).join('\n');
  const marker = '页面计划：\n';
  const start = content.indexOf(marker) + marker.length;
  assert.ok(start >= marker.length, '写页消息里应该有「页面计划：」块');
  const rest = content.slice(start);
  const end = rest.search(/\n\n(?:资料本身的来源|原文相关片段|本页已有内容|本页先前写好的内容|注意：)/);
  assert.ok(end > 0, '写页消息里的计划 JSON 应该可截断');
  return JSON.parse(rest.slice(0, end));
}

/** 按页面 ID 分派的写页桩。 */
function writeByPage(map, fallback) {
  return ({ messages }) => {
    const plan = planFromMessages(messages);
    const handler = map[plan.id] ?? fallback;
    return typeof handler === 'function' ? handler({ messages, plan }) : handler;
  };
}

// ------------------------------------------------------------------ 1. dry-run 零写入

test('1. dry-run 只规划，零写入、零 staging', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const before = await snapshot(root);
  const kb = createTestKb(root);
  await kb.load();
  const llm = stubLlm({ plan: [planJson([planPage()])], write: [writeJson({ body: BODY_NEW })] });
  const { ingest } = makeIngest({ root, kb, llm });

  const result = await ingest.run('raw/note.md', { dryRun: true });
  assert.equal(result.skipped, false);
  assert.equal(result.plan.create.length, 1);
  assert.equal(result.plan.create[0].id, 'concept/kv-cache-full-note');
  assert.deepEqual(result.written, []);
  assert.equal(result.tokens.input > 0, true);
  assert.equal(result.tokens.output > 0, true);
  assert.equal(llm.counts.write, 0);
  assert.deepEqual(await snapshot(root), before);
  assert.equal(await pathExists(path.join(root, '.wiki-brain', 'staging')), false);
});

// ------------------------------------------------------------------ 2. 正常写入

test('2. 正常写入：新页 + 更新页 + 冲突两边 + index/log/manifest', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  const updatePlan = planPage({
    op: 'update',
    id: 'concept/kv-cache-full',
    title: '显存打满',
    description: '分页 KV 缓存保护动作后拒绝推理输出的故障模式（补充复位前置条件）。',
    links: [],
    conflicts: [
      {
        with: 'case/incident-2026-0101.md',
        topic: '复位后是否需要重新自检',
        claim: '复位前必须确认加速卡温度低于 60 ℃。',
        theirs: '复位后未自检直接上线，当次未复发。',
      },
    ],
  });
  const llm = stubLlm({
    delayMs: 2,
    plan: [planJson([planPage(), updatePlan])],
    write: writeByPage({
      'concept/kv-cache-full': writeJson({ body: BODY_UPDATE, title: '显存打满' }),
      'concept/kv-cache-full-note': writeJson({ body: BODY_NEW }),
    }),
  });
  const { ingest } = makeIngest({ root, kb, llm });

  const result = await ingest.run('note.md');
  assert.equal(result.skipped, false);
  assert.equal(result.plan.create.length, 1);
  assert.equal(result.plan.update.length, 1);
  assert.equal(result.plan.conflicts.length, 1);
  assert.deepEqual(
    result.written.map((entry) => `${entry.op}:${entry.id}`).sort(),
    ['create:concept/kv-cache-full-note', 'update:case/incident-2026-0101', 'update:concept/kv-cache-full']
  );

  const newPage = parsePage(await readTextFile(path.join(root, 'concept/kv-cache-full-note.md')), {
    path: 'concept/kv-cache-full-note.md',
  });
  assert.equal(newPage.type, 'Concept');
  assert.equal(newPage.title, '显存打满复位前置条件');
  // 主题退役：写出来的页面不再有 domain，也不写 x-wiki-brain-domain
  assert.equal('domain' in newPage, false);
  assert.equal(Object.hasOwn(newPage.frontmatter, 'x-wiki-brain-domain'), false);
  assert.doesNotMatch(await readTextFile(path.join(root, 'concept/kv-cache-full-note.md')), /x-wiki-brain-domain/);
  assert.equal(newPage.sources[0].id, 'note');
  assert.equal(newPage.sources[0].resource, '/raw/note.md');
  assert.ok(newPage.generated.some((entry) => entry.by === `agent:wiki-brain/${MODEL.split('/').pop()}`));
  assert.equal(newPage.verified.length, 0, '工具不得写 verified');
  assert.equal(newPage.contentHash, newPage.hashMatches ? newPage.contentHash : null);
  assert.equal(newPage.hashMatches, true);

  const updated = parsePage(await readTextFile(path.join(root, 'concept/kv-cache-full.md')), {
    path: 'concept/kv-cache-full.md',
  });
  assert.equal(updated.conflicts.length, 1);
  assert.equal(updated.conflicts[0].with, 'case/incident-2026-0101.md');

  const counterpart = parsePage(await readTextFile(path.join(root, 'case/incident-2026-0101.md')), {
    path: 'case/incident-2026-0101.md',
  });
  assert.ok(counterpart.conflicts.length >= 2, '对方页面原有冲突保留 + 新增一条');
  const reverse = counterpart.conflicts.find((conflict) => conflict.with === '/concept/kv-cache-full.md');
  assert.ok(reverse, '对方页面必须写一条指向本页的冲突');
  assert.equal(reverse.topic, '复位后是否需要重新自检');

  const index = await readTextFile(path.join(root, 'index.md'));
  assert.match(index, /concept\/kv-cache-full-note\.md/);

  const log = await readTextFile(path.join(root, 'log.md'));
  assert.match(log, /\*\*Ingest\*\* note\.md：新增 1 页，更新 2 页，标记 1 处矛盾。/);

  const manifest = JSON.parse(await readTextFile(path.join(root, '.wiki-brain/manifest.json')));
  const entry = manifest.files['raw/note.md'];
  assert.ok(entry);
  assert.match(entry.hash, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(
    [...entry.pages].sort(),
    ['case/incident-2026-0101', 'concept/kv-cache-full', 'concept/kv-cache-full-note']
  );
  assert.equal(result.tokens.input, 33);
  assert.equal(result.tokens.output, 66);
  assert.deepEqual(result.performance.modelCalls, { planning: 1, writing: 2 });
  assert.deepEqual(result.performance.modelAttempts, { planning: 1, writing: 2 });
  assert.equal(result.performance.configuredConcurrency, 3);
  assert.ok(result.performance.maxConcurrentWritingCalls >= 1);
  assert.ok(result.performance.maxConcurrentWritingCalls <= result.performance.configuredConcurrency);
  assert.deepEqual(result.performance.model, { provider: 'stub', model: MODEL });
  assert.equal(result.performance.pagesPlanned, 2);
  assert.equal(result.performance.pagesWritten, 3);
  for (const duration of Object.values(result.performance.timingsMs)) assert.ok(Number.isFinite(duration) && duration >= 0);
  for (const stage of ['sourceRead', 'parse', 'prepare', 'planning', 'writing', 'counterpart', 'commit', 'reindex']) {
    assert.ok(result.performance.timingsMs[stage] > 0, `${stage} 应测到正耗时`);
  }
  assert.ok(result.performance.timingsMs.total >= result.performance.timingsMs.commit);
  assert.ok(result.performance.modelCallMs.planning > 0 && result.performance.modelCallMs.writing > 0);
});

// ------------------------------------------------------------------ 3. 哈希幂等

test('3. 同一文件哈希不变 → skipped，且不改任何文件', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  const llm = stubLlm({ plan: [planJson([planPage()])], write: [writeJson({ body: BODY_NEW })] });
  const { ingest } = makeIngest({ root, kb, llm });
  await ingest.run('note.md');
  const after = await snapshot(root);
  const writeCalls = llm.counts.write;

  const second = await ingest.run('raw/note.md');
  assert.equal(second.skipped, true);
  assert.equal(second.reason, 'hash-unchanged');
  assert.deepEqual(second.plan, { create: [], update: [], conflicts: [] });
  assert.deepEqual(second.written, []);
  assert.deepEqual(second.tokens, { input: 0, output: 0 });
  assert.equal(llm.counts.write, writeCalls, '跳过时不应再调模型');
  assert.deepEqual(await snapshot(root), after);
});

// ------------------------------------------------------------------ 4. 路径越界

test('4. raw/ 之外的路径一律 INGEST_INVALID_PATH，零写入', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const before = await snapshot(root);
  const kb = createTestKb(root);
  await kb.load();
  const llm = stubLlm({ plan: [planJson([planPage()])], write: [writeJson({ body: BODY_NEW })] });
  const { ingest } = makeIngest({ root, kb, llm });

  for (const bad of ['../x.md', '/etc/passwd', 'raw/../index.md', 'other/x.md']) {
    await assert.rejects(
      () => ingest.run(bad),
      /** @param {any} err */ (err) => {
        assert.equal(err.code, 'INGEST_INVALID_PATH', `${bad} 应被拒绝`);
        return true;
      }
    );
  }
  assert.equal(llm.calls.length, 0);
  assert.deepEqual(await snapshot(root), before);
});

// ------------------------------------------------------------------ 5. create 撞已有 ID → 降级 update

test('5. create 撞已有 ID → 降级为 update，并把已有内容给模型看', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  const llm = stubLlm({
    plan: [planJson([planPage({ op: 'create', id: 'concept/kv-cache-full', title: '显存打满', links: [] })])],
    write: [writeJson({ body: BODY_UPDATE, title: '显存打满' })],
  });
  const { ingest } = makeIngest({ root, kb, llm });

  const result = await ingest.run('note.md');
  assert.equal(result.plan.create.length, 0);
  assert.equal(result.plan.update.length, 1);
  assert.equal(result.plan.update[0].id, 'concept/kv-cache-full');
  assert.equal(result.written[0].op, 'update');
  const writeCall = llm.calls.find((call) => call.kind === 'write');
  assert.match(String(writeCall.messages[0].content), /控制台显示显存打满/, 'update 时用户消息要带已有正文');
});

// ------------------------------------------------------------------ 6. 类型不一致

test('6. 计划 type 与已有页面 type 不一致 → 该页进 errors，其余照写', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  // 造一个"目录与 type 不一致"的外部导入页：目录 concept，type Entity。
  await writeFileAtomic(
    path.join(root, 'concept', 'legacy-note.md'),
    '---\ntype: Entity\ntitle: 外部导入的旧页\ndescription: 类型与目录不一致的夹具页。\ntags:\n  - 夹具\n---\n\n# 说明\n\n类型写错了的旧页。\n'
  );
  const kb = createTestKb(root);
  await kb.load();
  const llm = stubLlm({
    plan: [
      planJson([
        planPage({ op: 'update', id: 'concept/legacy-note', type: 'Concept', title: '外部导入的旧页', links: [] }),
        planPage({ id: 'concept/other-note', title: '另一个页面' }),
      ]),
    ],
    write: writeByPage({
      'concept/other-note': writeJson({
        body: '# 另一个页面\n\n示例结论。[^note]\n\n[^note]: 显存打满补充说明（示例）第 6 章\n',
        title: '另一个页面',
      }),
    }),
  });
  const { ingest } = makeIngest({ root, kb, llm });
  const legacyBefore = await readTextFile(path.join(root, 'concept', 'legacy-note.md'));

  const result = await ingest.run('note.md');
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'type-mismatch');
  assert.equal(result.errors[0].id, 'concept/legacy-note');
  assert.deepEqual(
    result.written.map((entry) => entry.id),
    ['concept/other-note']
  );
  assert.equal(await readTextFile(path.join(root, 'concept', 'legacy-note.md')), legacyBefore, '被拒绝的页不得改动');
});

// ------------------------------------------------------------------ 7. 规划非法 → 重试一次 → 中止

test('7. 规划校验失败重试一次后 INGEST_ABORTED，零写入', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const before = await snapshot(root);
  const kb = createTestKb(root);
  await kb.load();
  const badPlan = planJson([planPage({ id: 'Concept/Bad Id', type: 'Nope' })]);
  const llm = stubLlm({ plan: [badPlan], write: [writeJson({ body: BODY_NEW })] });
  const { ingest } = makeIngest({ root, kb, llm });

  await assert.rejects(
    () => ingest.run('note.md'),
    /** @param {any} err */ (err) => {
      assert.equal(err.code, 'INGEST_ABORTED');
      assert.ok(Array.isArray(err.details) && err.details.length > 0, 'err.details 带错误列表');
      return true;
    }
  );
  assert.equal(llm.counts.plan, 2, '规划恰好重试一次');
  assert.equal(llm.counts.write, 0);
  assert.deepEqual(await snapshot(root), before);
  assert.equal(await pathExists(path.join(root, '.wiki-brain', 'staging')), false);
});

// ------------------------------------------------------------------ 8. 写页校验失败

test('8. 写页校验失败重试一次后中止，零写入、staging 保留', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const before = await snapshot(root);
  const kb = createTestKb(root);
  await kb.load();
  const llm = stubLlm({
    plan: [planJson([planPage()])],
    write: [writeJson({ body: '' })],
  });
  const { ingest } = makeIngest({ root, kb, llm });

  await assert.rejects(
    () => ingest.run('note.md'),
    /** @param {any} err */ (err) => {
      assert.equal(err.code, 'INGEST_ABORTED');
      assert.equal(err.details.id, 'concept/kv-cache-full-note');
      return true;
    }
  );
  assert.equal(llm.counts.write, 2, '写页恰好重试一次');
  assert.deepEqual(await snapshot(root), before);
  const staging = path.join(root, '.wiki-brain', 'staging');
  assert.equal(await pathExists(staging), true);
  const runDirs = await fs.readdir(staging);
  assert.equal(runDirs.length, 1);
});

// ------------------------------------------------------------------ 9. 提交失败回滚

test('9. 提交中途 reindex 抛错 → 回滚后目录字节级一致', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const before = await snapshot(root);
  const kb = createTestKb(root);
  await kb.load();
  const llm = stubLlm({
    plan: [planJson([planPage({ op: 'update', id: 'concept/kv-cache-full', title: '显存打满', links: [] })])],
    write: [writeJson({ body: BODY_UPDATE, title: '显存打满' })],
  });
  const boom = new Error('reindex 崩了');
  boom.code = 'KB_NOT_FOUND';
  const { ingest } = makeIngest({
    root,
    kb,
    llm,
    reindex: async () => {
      throw boom;
    },
  });

  await assert.rejects(() => ingest.run('note.md'), /reindex 崩了/);
  assert.deepEqual(await snapshot(root), before, '回滚后知识库必须字节级一致');
});

test('遥测：预检 abort 记录 0 次 provider attempt，失败事件带阶段耗时', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  const events = [];
  const logger = { info(event) { events.push(event); }, warn() {}, error() {} };
  const llm = {
    selection: () => ({ provider: 'stub', model: MODEL }),
    async call() {
      const error = new Error('aborted before provider request');
      error.attempts = 0;
      throw error;
    },
  };
  const { ingest } = makeIngest({ root, kb, llm, logger });
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(() => ingest.run('note.md', { signal: controller.signal }), /aborted before provider request/);

  const event = events.find((item) => item?.event === 'ingest.performance' && item.failed === true);
  assert.ok(event, '失败路径应输出 ingest.performance');
  assert.equal(event.modelCalls.planning, 1, 'modelCalls 表示 LLM adapter 调用数');
  assert.equal(event.modelAttempts.planning, 0, '预检 abort 不得算 provider 请求');
  assert.equal(event.modelAttemptsUnknown.planning, 0);
  assert.ok(event.timingsMs.planning >= 0);
});

// ------------------------------------------------------------------ 10. 历史快照

test('10. 覆盖前对已有页面做历史快照', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const original = await readTextFile(path.join(root, 'concept', 'kv-cache-full.md'));
  const kb = createTestKb(root);
  await kb.load();
  const llm = stubLlm({
    plan: [planJson([planPage({ op: 'update', id: 'concept/kv-cache-full', title: '显存打满', links: [] })])],
    write: [writeJson({ body: BODY_UPDATE, title: '显存打满' })],
  });
  const { ingest, history } = makeIngest({ root, kb, llm });

  const result = await ingest.run('note.md');
  const versions = await history.list('concept/kv-cache-full');
  assert.ok(versions.length >= 1);
  assert.ok(
    versions.some(async (version) => (await history.read('concept/kv-cache-full', version.at)) === original),
    '应该存在一份等于改动前原文的历史版本'
  );
  const stored = await Promise.all(versions.map((version) => history.read('concept/kv-cache-full', version.at)));
  assert.ok(stored.some((text) => text === original));
  const updateEntry = result.written.find((entry) => entry.id === 'concept/kv-cache-full');
  assert.ok(updateEntry.historyAt, 'written 里带 historyAt');
});

// ------------------------------------------------------------------ 11. 断点续跑

test('11. 断点续跑：staging 里指纹一致的页直接复用（模型少调一次）', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  const pagesPlan = planJson([
    planPage({ id: 'concept/page-a', title: '页面 A', links: [] }),
    planPage({ id: 'concept/page-b', title: '页面 B', links: [] }),
  ]);
  let firstRun = true;
  const llm = stubLlm({
    plan: () => pagesPlan,
    write: ({ messages }) => {
      const plan = planFromMessages(messages);
      if (plan.id === 'concept/page-a') {
        return writeJson({
          body: '# 页面 A\n\nA 的结论。[^note]\n\n[^note]: 显存打满补充说明（示例）第 5 章\n',
          title: '页面 A',
        });
      }
      if (firstRun) return writeJson({ body: '', title: '页面 B' });
      return writeJson({
        body: '# 页面 B\n\nB 的结论。[^note]\n\n[^note]: 显存打满补充说明（示例）第 6 章\n',
        title: '页面 B',
      });
    },
  });
  const { ingest } = makeIngest({ root, kb, llm });

  await assert.rejects(() => ingest.run('note.md'), /写页失败/);
  assert.equal(llm.counts.write, 3, '第一次：A 成功 + B 重试两次');
  firstRun = false;

  const result = await ingest.run('note.md');
  assert.equal(result.resumed, true);
  assert.equal(llm.counts.write, 4, '第二次只写 B，A 复用 staging');
  assert.deepEqual(
    result.written.map((entry) => entry.id).sort(),
    ['concept/page-a', 'concept/page-b']
  );
  assert.equal(await pathExists(path.join(root, 'concept', 'page-a.md')), true);
  assert.equal(await pathExists(path.join(root, 'concept', 'page-b.md')), true);
});

// ------------------------------------------------------------------ 12. 长文分块同页串行

test('12. 长文分块：同页两次写串行，后块为准，前块进历史', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'long.md');
  const original = await readTextFile(path.join(root, 'concept', 'kv-cache-full.md'));
  const kb = createTestKb(root);
  await kb.load();
  const pagePlan = planPage({
    op: 'update',
    id: 'concept/kv-cache-full',
    title: '显存打满',
    description: '显存打满的处置与后续跟踪。',
    links: [],
  });
  const llm = stubLlm({
    plan: () => planJson([pagePlan], { id: 'long', title: '显存打满补充资料', resource: '/raw/long.md' }),
    write: ({ messages }) => {
      const content = messages.map((message) => String(message.content)).join('\n');
      if (content.includes('@@SECOND@@')) {
        return writeJson({
          body: '# 显存打满\n\n@@SECOND@@ 第二段的后续跟踪。[^long]\n\n[^long]: 显存打满补充资料第二段\n',
          title: '显存打满',
        });
      }
      if (content.includes('@@FIRST@@')) {
        return writeJson({
          body: '# 显存打满\n\n@@FIRST@@ 第一段的现场处置。[^long]\n\n[^long]: 显存打满补充资料第一段\n',
          title: '显存打满',
        });
      }
      return writeJson({
        body: '# 显存打满\n\n@@SECOND@@ 第二段的后续跟踪。[^long]\n\n[^long]: 显存打满补充资料第二段\n',
        title: '显存打满',
      });
    },
  });
  const { ingest, history } = makeIngest({ root, kb, llm, limits: { maxChars: 400 } });

  const result = await ingest.run('long.md');
  assert.equal(llm.counts.write, 2, '同一页两段 → 两次写');
  const writes = llm.calls.filter((call) => call.kind === 'write');
  assert.match(String(writes[1].messages[0].content), /@@FIRST@@/, '第二次写要以前一次结果为输入');

  const finalText = await readTextFile(path.join(root, 'concept', 'kv-cache-full.md'));
  assert.match(finalText, /@@SECOND@@/);
  assert.doesNotMatch(finalText, /@@FIRST@@/);
  assert.equal(result.written[0].id, 'concept/kv-cache-full');

  const versions = await history.list('concept/kv-cache-full');
  const texts = await Promise.all(versions.map((version) => history.read('concept/kv-cache-full', version.at)));
  assert.ok(texts.includes(original), '改动前的原文在历史里');
  assert.ok(texts.some((text) => text.includes('@@FIRST@@')), '前一块的版本进历史');
});

// ------------------------------------------------------------------ 13. 图片

test('13a. 图片无转写 → 占位页 source/<slug>（draft），不调模型', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'photo.png');
  const kb = createTestKb(root);
  await kb.load();
  const llm = stubLlm({});
  const { ingest } = makeIngest({
    root,
    kb,
    llm,
    transcribeImage: async () => {
      await new Promise((resolve) => setTimeout(resolve, 8));
      return null;
    },
  });

  const result = await ingest.run('raw/photo.png');
  assert.equal(llm.calls.length, 0);
  assert.equal(result.written.length, 1);
  assert.equal(result.written[0].id, 'source/photo');
  assert.equal(result.written[0].op, 'create');
  assert.equal(result.performance.pagesPlanned, 1);
  assert.equal(result.performance.pagesWritten, 1);
  assert.deepEqual(result.performance.modelCalls, { planning: 0, writing: 0 });
  assert.deepEqual(result.performance.modelAttempts, { planning: 0, writing: 0 });
  assert.equal(result.performance.imageTranscriptionCallbacks, 1);
  assert.ok(result.performance.timingsMs.transcription >= 5);
  const page = parsePage(await readTextFile(path.join(root, 'source/photo.md')), { path: 'source/photo.md' });
  assert.equal(page.type, 'Source');
  assert.equal(page.status, 'draft');
  assert.match(page.body, /（图片，待补描述）/);
  assert.equal(page.sources[0].resource, '/raw/photo.png');
});

test('13b. 图片有转写 → 走正常流水线，并带「待人工核对」警告', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'photo.png');
  const kb = createTestKb(root);
  await kb.load();
  const transcript = '# 现场照片说明\n\nKV 缓存柜内积尘明显，散热风扇被遮挡。\n';
  const llm = stubLlm({
    plan: [
      planJson([planPage({ id: 'concept/dust-note', title: 'KV 缓存柜积尘', links: [] })], {
        id: 'photo',
        title: '现场照片',
        resource: '/raw/photo.png',
      }),
    ],
    write: [
      writeJson({
        body: '# KV 缓存柜积尘\n\nKV 缓存柜内积尘明显，散热风扇被遮挡。[^photo]\n\n[^photo]: 现场照片说明\n',
        title: 'KV 缓存柜积尘',
      }),
    ],
  });
  const { ingest } = makeIngest({
    root,
    kb,
    llm,
    transcribeImage: async () => {
      // 留出可观测的转写耗时：即时返回会四舍五入成 0.0ms，断言不稳定。
      await new Promise((resolve) => setTimeout(resolve, 8));
      return transcript;
    },
  });

  const result = await ingest.run('photo.png');
  assert.ok(result.warnings.includes('图片已转写，待人工核对'));
  assert.equal(llm.counts.plan, 1);
  assert.equal(result.written[0].id, 'concept/dust-note');
  assert.deepEqual(result.performance.modelCalls, { planning: 1, writing: 1 });
  assert.deepEqual(result.performance.modelAttempts, { planning: 1, writing: 1 });
  assert.equal(result.performance.imageTranscriptionCallbacks, 1);
  assert.ok(result.performance.timingsMs.transcription > 0);
  const page = parsePage(await readTextFile(path.join(root, 'concept', 'dust-note.md')), {
    path: 'concept/dust-note.md',
  });
  assert.equal(page.sources[0].resource, '/raw/photo.png');
});

// ------------------------------------------------------------------ 14. status / cleanupStaging

test('14. status(runId) 可查进度，cleanupStaging() 删遗留 run 目录', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const bytes = await fs.readFile(path.join(root, 'raw', 'note.md'));
  const runId = `run-${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}`;
  const kb = createTestKb(root);
  await kb.load();
  /** @type {any} */
  const seen = [];
  let ingest;
  const llm = stubLlm({
    plan: [
      planJson([
        planPage({ id: 'concept/page-a', title: '页面 A', links: [] }),
        planPage({ id: 'concept/page-b', title: '页面 B', links: [] }),
      ]),
    ],
    write: ({ messages }) => {
      const plan = planFromMessages(messages);
      if (plan.id === 'concept/page-b') seen.push(ingest.status(runId));
      return writeJson({
        body: `# ${plan.title}\n\n${plan.title} 的结论。[^note]\n\n[^note]: 显存打满补充说明（示例）第 5 章\n`,
        title: plan.title,
      });
    },
  });
  const harness = makeIngest({ root, kb, llm, limits: { concurrency: 1 } });
  ingest = harness.ingest;

  const result = await ingest.run('note.md');
  assert.equal(result.runId, runId);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].total, 2);
  assert.equal(seen[0].done, 1);
  assert.equal(ingest.status(runId).done, 2);
  assert.equal(ingest.status('run-nope'), null);

  const leftover = path.join(root, '.wiki-brain', 'staging', 'run-leftover');
  await ensureDir(leftover);
  await writeFileAtomic(path.join(leftover, 'x.md'), 'x');
  const removed = await ingest.cleanupStaging();
  assert.equal(removed, 1);
  assert.equal(await pathExists(path.join(root, '.wiki-brain', 'staging')), true);
  assert.deepEqual(await fs.readdir(path.join(root, '.wiki-brain', 'staging')), []);
});

// ------------------------------------------------------------------ 15. 并发上限

test('15. 不同页并发 ≤ concurrency，8 页时同时在跑不超过 3', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  const pages = Array.from({ length: 8 }, (_, index) =>
    planPage({ id: `concept/bulk-${index}`, title: `批量页 ${index}`, links: [] })
  );
  let active = 0;
  let maxActive = 0;
  const llm = stubLlm({
    plan: [planJson(pages)],
    write: async ({ messages }) => {
      const plan = planFromMessages(messages);
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      return writeJson({
        body: `# ${plan.title}\n\n${plan.title} 的结论。[^note]\n\n[^note]: 显存打满补充说明（示例）第 5 章\n`,
        title: plan.title,
      });
    },
  });
  const { ingest } = makeIngest({ root, kb, llm, limits: { concurrency: 3 } });

  const result = await ingest.run('note.md');
  assert.equal(result.written.length, 8);
  assert.equal(maxActive, 3, '同时进行的写页调用应恰好达到且不超过 3');
  assert.equal(result.performance.maxConcurrentWritingCalls, maxActive, '遥测并发值应与夹具实测一致');
  assert.ok(maxActive <= 3);
});

// ------------------------------------------------------------------ 16. LLM_BAD_JSON 也算规划校验失败

test('16. 规划返回非法 JSON → 带错误重试一次后成功', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  let planCalls = 0;
  const llm = stubLlm({
    plan: () => {
      planCalls += 1;
      if (planCalls === 1) {
        const err = new Error('模型输出不是 JSON');
        err.code = 'LLM_BAD_JSON';
        err.raw = '这不是 JSON';
        err.attempts = 1;
        return err;
      }
      return planJson([planPage()]);
    },
    write: [writeJson({ body: BODY_NEW })],
  });
  const { ingest } = makeIngest({ root, kb, llm });

  const result = await ingest.run('note.md');
  assert.equal(planCalls, 2, '非法 JSON 之后重试一次');
  assert.equal(result.written.length, 1);
  assert.equal(result.tokens.input, 22, '规划成功 11 + 写页 11，失败的那次没有 usage 不计入');
  assert.equal(result.performance.modelCalls.planning, 2);
  assert.equal(result.performance.modelAttempts.planning, 2, '两次规划 adapter 调用都各请求 provider 一次');
  assert.equal(result.performance.modelAttemptsUnknown.planning, 0);
});

// ------------------------------------------------------------------ 16b. 写页输出被截断

test('16b. 写页输出被输出上限截断 → 反馈里点名「截断」并要求压缩，重试一次后成功', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  let writeCalls = 0;
  const llm = stubLlm({
    plan: [planJson([planPage()])],
    write: () => {
      writeCalls += 1;
      if (writeCalls === 1) {
        const err = new Error('模型返回里没有完整的 JSON 对象或数组');
        err.code = 'LLM_BAD_JSON';
        err.truncated = true;
        err.outputTokens = 6000;
        err.maxTokens = 6000;
        err.attempts = 1;
        return err;
      }
      return writeJson({ body: BODY_NEW });
    },
  });
  const { ingest } = makeIngest({ root, kb, llm });

  const result = await ingest.run('note.md');
  assert.equal(writeCalls, 2, '截断后重试一次');
  assert.equal(result.written.length, 1);
  assert.equal(result.performance.truncated, 1, '遥测记一次截断');
  const writeCallsSeen = llm.calls.filter((call) => call.kind === 'write');
  assert.equal(writeCallsSeen[0].maxContinuations, 3, '写页调用开启自动续写');
  assert.equal(llm.calls.find((call) => call.kind === 'plan').maxContinuations, 3, '规划调用也开启自动续写');
  const retryUser = String(/** @type {any} */ (writeCallsSeen[1]).messages[0].content);
  assert.match(retryUser, /输出被模型输出上限截断/);
  assert.match(retryUser, /压缩/);
  assert.match(retryUser, /6000/);
});

// ------------------------------------------------------------------ 17. 空计划也记 manifest（幂等）

test('17. 规划不涉及任何页面：不写页面，但仍记 log/manifest，重跑即跳过', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const before = await snapshot(root);
  const kb = createTestKb(root);
  await kb.load();
  const llm = stubLlm({ plan: [planJson([])], write: [writeJson({ body: BODY_NEW })] });
  const { ingest } = makeIngest({ root, kb, llm });

  const result = await ingest.run('note.md');
  assert.deepEqual(result.written, []);
  assert.deepEqual(result.plan, { create: [], update: [], conflicts: [] });
  const after = await snapshot(root);
  assert.deepEqual(
    Object.keys(after).sort(),
    [...Object.keys(before), '.wiki-brain/manifest.json'].sort(),
    '只新增 manifest（log.md 内容追加，index.md 不变）'
  );
  assert.match(after['log.md'], /\*\*Ingest\*\* note\.md：新增 0 页，更新 0 页，标记 0 处矛盾。/);
  const second = await ingest.run('note.md');
  assert.equal(second.skipped, true);
});

// ------------------------------------------------------------------ 18. 超长原文裁剪

test('18. 超过 16000 字符的原文按相关段落裁剪，仍把目标段落喂给模型', async (t) => {
  const root = await makeKb(t);
  const filler = Array.from({ length: 400 }, (_, index) => `填充段落 ${index}：${'说明文字'.repeat(20)}`).join('\n\n');
  const relevant = '这段提到「显存打满复位前置条件」：加速卡温度低于 60 ℃ 才允许复位。';
  const far = '这段在很远的地方，与页面主题无关。';
  const content = `# 长资料（示例）\n\n${filler}\n\n${relevant}\n\n${far}\n`;
  assert.ok(content.length > 16000);
  await ensureDir(path.join(root, 'raw'));
  await fs.writeFile(path.join(root, 'raw', 'huge.md'), content, 'utf8');
  const kb = createTestKb(root);
  await kb.load();
  const llm = stubLlm({
    plan: [
      planJson(
        [
          planPage({
            id: 'concept/huge-note',
            title: '显存打满复位前置条件',
            description: '复位前必须确认加速卡温度低于 60 ℃。',
            links: [],
          }),
        ],
        { id: 'huge', title: '长资料（示例）', resource: '/raw/huge.md' }
      ),
    ],
    write: () =>
      writeJson({
        body: '# 显存打满复位前置条件\n\n加速卡温度低于 60 ℃ 才允许复位。[^huge]\n\n[^huge]: 长资料（示例）第 5 章\n',
      }),
  });
  const { ingest } = makeIngest({ root, kb, llm });
  const result = await ingest.run('huge.md');
  assert.equal(result.written.length, 1);
  const writeCall = llm.calls.find((call) => call.kind === 'write');
  const prompt = String(writeCall.messages[0].content);
  assert.match(prompt, /显存打满复位前置条件/);
  assert.match(prompt, /加速卡温度低于 60 ℃ 才允许复位/);
  assert.doesNotMatch(prompt, /与页面主题无关/);
});

// ------------------------------------------------------------------ 16. 规划输出的宽容规整

test('16. 规划输出宽容规整：.md 后缀 / 前导斜杠 / 小写 type / op 同义词', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  const messy = planPage({
    op: 'new',
    id: '/concept/kv-cache-full-note.md',
    type: 'concept',
    links: ['/concept/kv-cache-full.md', 'concept/kv-cache-full'],
    conflicts: [{ with: 'case/incident-2026-0101', topic: '复位后是否需要重新自检', claim: 'A', theirs: 'B' }],
  });
  const llm = stubLlm({ plan: [planJson([messy])], write: [writeJson({ body: BODY_NEW })] });
  const { ingest } = makeIngest({ root, kb, llm });

  const result = await ingest.run('raw/note.md', { dryRun: true });

  assert.equal(llm.counts.plan, 1, '规整后不应触发重试');
  assert.equal(result.plan.create.length, 1);
  const page = result.plan.create[0];
  assert.equal(page.id, 'concept/kv-cache-full-note');
  assert.equal(page.type, 'Concept');
  assert.equal(page.op, 'create');
  assert.equal('domain' in page, false, '计划不再有 domain 字段');
  assert.deepEqual(page.links, ['concept/kv-cache-full']);
  // 冲突的 with 最终统一成带 .md 的页面路径（写进 frontmatter 的格式）
  assert.equal(page.conflicts[0].with, 'case/incident-2026-0101.md');
});

// ------------------------------------------------------------------ 19. 更新页保留 verified 与未知键

/** 读一个页面的 Page 对象。 */
async function readPage(root, id) {
  return parsePage(await readTextFile(path.join(root, ...`${id}.md`.split('/'))), { path: `${id}.md` });
}

/** 带人工复核 + 两个未知 frontmatter 键的已有页面（未知键在文件里夹在已知键之间）。 */
const PAGE_WITH_VERIFIED = `---
type: Concept
title: 显存打满
description: 分页 KV 缓存保护动作后拒绝推理输出的故障模式。
tags:
  - 推理
  - 故障模式
x-wiki-brain-domain: INFER
status: stable
generated:
  by: agent:wiki-brain/deepseek-v4.1-flash
  at: 2026-12-01T10:00:00+08:00
verified:
  by: human:demo
  at: 2026-12-02T11:00:00+08:00
x-demo-note: 1
z-demo-second: keep
sources:
  - id: serving-notes
    resource: /raw/serving-notes.md
    title: 推理服务运维说明（示例）
---

# 现象

控制台显示显存打满，推理并发档位无效。[^serving-notes]

[^serving-notes]: 推理服务运维说明（示例）第 4 章 3.2
`;

test('19. 更新已有页保留 verified 与未知 frontmatter 键（顺序不变），新建页不受影响', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  await writeFileAtomic(path.join(root, 'concept', 'kv-cache-full.md'), PAGE_WITH_VERIFIED);
  const kb = createTestKb(root);
  await kb.load();
  assert.equal(kb.page('concept/kv-cache-full').verified.length, 1);
  const llm = stubLlm({
    plan: [
      planJson([
        planPage({ op: 'update', id: 'concept/kv-cache-full', title: '显存打满', links: [] }),
        planPage({ id: 'concept/kv-cache-full-note' }),
      ]),
    ],
    write: writeByPage({
      'concept/kv-cache-full': writeJson({ body: BODY_UPDATE, title: '显存打满' }),
      'concept/kv-cache-full-note': writeJson({ body: BODY_NEW }),
    }),
  });
  const { ingest } = makeIngest({ root, kb, llm });

  const result = await ingest.run('note.md');
  assert.deepEqual(result.errors, []);

  const updated = await readPage(root, 'concept/kv-cache-full');
  assert.equal(updated.verified.length, 1, '复核记录不能丢');
  assert.equal(updated.verified[0].by, 'human:demo');
  assert.equal(updated.frontmatter.verified.by, 'human:demo', 'verified 保持原对象形状');
  assert.equal(updated.frontmatter['x-demo-note'], 1, '未知键 x-demo-note 必须原值带回');
  assert.equal(updated.frontmatter['z-demo-second'], 'keep');
  // 旧格式页面里的主题键（x-wiki-brain-domain）重写时被丢弃，其余未知键保留
  assert.equal(Object.hasOwn(updated.frontmatter, 'x-wiki-brain-domain'), false);
  assert.doesNotMatch(await readTextFile(path.join(root, 'concept', 'kv-cache-full.md')), /x-wiki-brain-domain/);
  const keys = Object.keys(updated.frontmatter);
  assert.ok(keys.indexOf('x-demo-note') < keys.indexOf('z-demo-second'), '未知键相对顺序变了');
  const knownIndices = KNOWN_KEYS.map((key) => keys.indexOf(key)).filter((index) => index >= 0);
  assert.ok(
    keys.indexOf('x-demo-note') > Math.max(...knownIndices),
    '未知键必须排在已知键之后'
  );
  // 复核时间早于本次 generated.at + 哈希已更新 + 无冲突 → 「复核已失效」
  assert.ok(updated.generated.length >= 2, 'generated 保留历史 + 追加本次');
  assert.equal(computeTrust(updated, { now: NOW }).label, '复核已失效');

  const created = await readPage(root, 'concept/kv-cache-full-note');
  assert.equal(created.verified.length, 0, '新建页不应带 verified');
  assert.equal(Object.hasOwn(created.frontmatter, 'x-demo-note'), false, '新建页不应带未知键');
});

// ------------------------------------------------------------------ 20. 计划 source.id 与 sources 去重

test('20. 计划里的 source.id 优先，sources 按 resource 去重（资料本身排第一）', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  const plan = planJson(
    [planPage({ links: [] })],
    { id: 'incident-2026-0901', title: '案例-2026-0901', resource: '/raw/note.md' }
  );
  const write = writeJson({
    body: '# 复位前置\n\n补充说明。[^incident-2026-0901]\n\n[^incident-2026-0901]: 案例-2026-0901 处置记录\n',
  });
  write.frontmatter.sources = [
    { id: 'incident-2026-0901', resource: '/raw/note.md', title: '案例-2026-0901' },
    { id: 'note', resource: '/raw/note.md', title: '文件名 slug 同资料' },
    { id: 'serving-notes', resource: '/raw/serving-notes.md', title: '推理服务运维说明（示例）' },
  ];
  const llm = stubLlm({ plan: [plan], write: [write] });
  const { ingest } = makeIngest({ root, kb, llm });

  const result = await ingest.run('note.md');
  assert.deepEqual(result.errors, []);
  const page = await readPage(root, 'concept/kv-cache-full-note');
  assert.deepEqual(
    page.sources.map((source) => source.id),
    ['incident-2026-0901', 'serving-notes'],
    '同一 resource 只留一条，优先保留资料本身那条'
  );
  assert.equal(page.sources[0].resource, '/raw/note.md');
  assert.equal(page.sources[0].title, 'note.md', '留下的必须是工具写的那条（标题是文件名），不是模型给的那条');
});

test('21. 计划 source.id 不合法（非 kebab / 超 40 字符）→ 退回文件名 slug', async (t) => {
  const cases = [
    { label: '中文与空格', id: '案例 0901' },
    { label: '超长', id: `a-${'b'.repeat(50)}` },
  ];
  for (const spec of cases) {
    await t.test(spec.label, async (st) => {
      const root = await makeKb(st);
      await addRaw(root, 'note.md');
      const kb = createTestKb(root);
      await kb.load();
      const plan = planJson([planPage({ links: [] })], { id: spec.id, title: 'x', resource: '/raw/note.md' });
      const write = writeJson({
        body: '# 复位前置\n\n补充说明。[^note]\n\n[^note]: 显存打满补充说明（示例）第 5 章\n',
      });
      const llm = stubLlm({ plan: [plan], write: [write] });
      const { ingest } = makeIngest({ root, kb, llm });

      const result = await ingest.run('note.md');
      assert.deepEqual(result.errors, [], '不合法的 source.id 不触发重试');
      const page = await readPage(root, 'concept/kv-cache-full-note');
      assert.equal(page.sources[0].id, 'note', '退回文件名 slug');
    });
  }
});

// ------------------------------------------------------------------ 22. 规划：重复 ID 合并

test('22. 同一段规划里重复 ID → 合并成一条（links/conflicts 并集），不再中止', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  const first = planPage({ id: 'concept/kv-cache-full-note', links: ['concept/kv-cache-full'], conflicts: [] });
  const second = planPage({
    id: 'concept/kv-cache-full-note',
    links: ['procedure/sop-oom'],
    conflicts: [{ with: 'case/incident-2026-0101.md', topic: '复位后是否需要重新自检', claim: 'A', theirs: 'B' }],
  });
  const llm = stubLlm({ plan: [planJson([first, second])], write: [writeJson({ body: BODY_NEW })] });
  const { ingest } = makeIngest({ root, kb, llm });

  const result = await ingest.run('note.md');
  assert.equal(llm.counts.plan, 1, '重复 ID 不再触发重试');
  assert.equal(result.plan.create.length, 1, '重复 ID 只留一条计划');
  assert.deepEqual(result.plan.create[0].links, ['concept/kv-cache-full', 'procedure/sop-oom']);
  assert.equal(result.plan.create[0].conflicts.length, 1);
  assert.deepEqual(
    result.errors.map((error) => error.code),
    ['duplicate-merged'],
    '合并不进致命 errors，只记一条 pageErrors'
  );
  assert.deepEqual(
    result.written.map((entry) => `${entry.op}:${entry.id}`).sort(),
    ['create:concept/kv-cache-full-note', 'update:case/incident-2026-0101']
  );
});

// ------------------------------------------------------------------ 23. 规划：update 缺 title/description

test('23. update 已有页面但没给 title/description → 回落到已有页面的值，不再算错', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  const existing = kb.page('concept/kv-cache-full');
  const llm = stubLlm({
    plan: [planJson([planPage({ op: 'update', id: 'concept/kv-cache-full', title: '', description: '', links: [] })])],
    write: [writeJson({ body: BODY_UPDATE, title: existing.title })],
  });
  const { ingest } = makeIngest({ root, kb, llm });

  const result = await ingest.run('note.md');
  assert.equal(llm.counts.plan, 1, '缺 title/description 不再触发重试');
  assert.equal(result.plan.update.length, 1);
  assert.equal(result.plan.update[0].title, existing.title);
  assert.equal(result.plan.update[0].description, existing.description);
  assert.deepEqual(result.errors.map((error) => error.code).sort(), ['description-fallback', 'title-fallback']);
  assert.deepEqual(result.written.map((entry) => `${entry.op}:${entry.id}`), ['update:concept/kv-cache-full']);
});

// ------------------------------------------------------------------ 24. 规划：主题退役后多余的 domain 字段被忽略

test('24. 计划里带 domain（旧格式）→ 静默忽略，不写 x-wiki-brain-domain、不记错误', async (t) => {
  await t.test('旧计划的 domain 被忽略', async (st) => {
    const root = await makeKb(st);
    await addRaw(root, 'note.md');
    const kb = createTestKb(root);
    await kb.load();
    const llm = stubLlm({
      plan: [planJson([planPage({ domain: 'INFER', links: ['case/incident-2026-0101'] })])],
      write: [writeJson({ body: BODY_NEW })],
    });
    const { ingest } = makeIngest({ root, kb, llm });

    const result = await ingest.run('note.md');
    assert.equal(llm.counts.plan, 1, 'domain 不再参与校验，不触发重试');
    assert.equal('domain' in result.plan.create[0], false, '规划输出不再有 domain');
    assert.deepEqual(result.errors, [], '不再有 domain-fallback 之类的错误');
    const page = await readPage(root, 'concept/kv-cache-full-note');
    assert.equal('domain' in page, false);
    assert.equal(
      Object.hasOwn(page.frontmatter, 'x-wiki-brain-domain'),
      false,
      '写页不再写 x-wiki-brain-domain'
    );
  });

  await t.test('旧计划的不认识领域值也只是忽略', async (st) => {
    const root = await makeKb(st);
    await addRaw(root, 'note.md');
    const kb = createTestKb(root);
    await kb.load();
    const llm = stubLlm({
      plan: [planJson([planPage({ domain: 'NOPE', links: [] })])],
      write: [writeJson({ body: BODY_NEW })],
    });
    const { ingest } = makeIngest({ root, kb, llm });

    const result = await ingest.run('note.md');
    assert.deepEqual(result.errors, []);
    const page = await readPage(root, 'concept/kv-cache-full-note');
    assert.equal('domain' in page, false);
  });
});

// ------------------------------------------------------------------ 25–30. 模型补充来源的 raw 文件必须存在（F4）

/** 写一份原来是造的 raw 资料。 */
async function addRawText(root, name, text = '# 附件\n\n示例附件资料。\n') {
  await ensureDir(path.join(root, 'raw'));
  await writeFileAtomic(path.join(root, 'raw', name), text);
}

/**
 * 临时把 `fs.readdir` 包一层，只数「读 raw/ 目录」的次数（测「每次 ingest 只读一次」）。
 * @param {any} t
 */
function countRawReaddir(t) {
  const original = fs.readdir;
  const counter = { calls: 0 };
  fs.readdir = async (dir, ...rest) => {
    if (path.basename(String(dir)) === 'raw') counter.calls += 1;
    return original(dir, ...rest);
  };
  t.after(() => {
    fs.readdir = original;
  });
  return counter;
}

const MISSING_WO_RESOURCE = '/raw/案例-2026-0701-显存打满复发.md';

test('25. 模型补充的来源指向存在的 raw 文件 → 保留', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  await addRawText(root, '附件-2026-0701.md');
  const kb = createTestKb(root);
  await kb.load();
  const write = writeJson({ body: BODY_NEW });
  write.frontmatter.sources = [{ id: 'attach', resource: '/raw/附件-2026-0701.md', title: '附件' }];
  const llm = stubLlm({ plan: [planJson([planPage({ links: [] })])], write: [write] });
  const { ingest } = makeIngest({ root, kb, llm });

  const result = await ingest.run('note.md');
  assert.deepEqual(result.errors, []);
  const page = await readPage(root, 'concept/kv-cache-full-note');
  assert.deepEqual(page.sources.map((source) => source.id), ['note', 'attach']);
  assert.equal(page.sources[1].resource, '/raw/附件-2026-0701.md');
});

test('26. 指向不存在的 raw 文件且正文没引用 → 丢弃该来源，页面照写，errors 有非致命 source-dropped', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  const warned = [];
  const logger = { info() {}, warn(message) { warned.push(String(message)); }, error() {} };
  const write = writeJson({ body: BODY_NEW }); // 正文只引 [^note]，不引 incident-2026-0701
  write.frontmatter.sources = [{ id: 'incident-2026-0701', resource: MISSING_WO_RESOURCE }];
  const llm = stubLlm({ plan: [planJson([planPage({ links: [] })])], write: [write] });
  const { ingest } = makeIngest({ root, kb, llm, logger });

  const result = await ingest.run('note.md');
  assert.deepEqual(
    result.written.map((entry) => entry.id),
    ['concept/kv-cache-full-note'],
    '页面照常写入'
  );
  assert.deepEqual(result.errors.map((error) => error.code), ['source-dropped']);
  assert.equal(result.errors[0].id, 'concept/kv-cache-full-note');
  assert.match(result.errors[0].message, /案例-2026-0701-显存打满复发\.md/);
  const page = await readPage(root, 'concept/kv-cache-full-note');
  assert.deepEqual(page.sources.map((source) => source.id), ['note'], '死引用被丢弃');
  assert.ok(
    warned.some((message) => message.includes('已丢弃') && message.includes(MISSING_WO_RESOURCE)),
    '丢弃时要 log.warn 一条'
  );
});

test('27. 更新已有页面：原有 sources 指向已删除的 raw 文件 → 仍然保留，不记 source-dropped', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  await writeFileAtomic(
    path.join(root, 'concept', 'kv-cache-full.md'),
    '---\ntype: Concept\ntitle: 显存打满\ndescription: 分页 KV 缓存保护动作后拒绝推理输出的故障模式。\ntags:\n  - 推理\nx-wiki-brain-domain: INFER\nstatus: stable\nsources:\n  - id: gone-manual\n    resource: /raw/已删除的资料.md\n    title: 已删除的资料\n---\n\n# 现象\n\n控制台显示显存打满，推理并发档位无效。[^gone-manual]\n\n[^gone-manual]: 已删除的资料 第 4 章\n'
  );
  const kb = createTestKb(root);
  await kb.load();
  const llm = stubLlm({
    plan: [planJson([planPage({ op: 'update', id: 'concept/kv-cache-full', title: '显存打满', links: [] })])],
    write: [writeJson({ body: BODY_UPDATE, title: '显存打满' })],
  });
  const { ingest } = makeIngest({ root, kb, llm });

  const result = await ingest.run('note.md');
  assert.deepEqual(result.errors, [], '已有页面原有的死来源不进 errors');
  const page = await readPage(root, 'concept/kv-cache-full');
  assert.ok(
    page.sources.some((source) => source.id === 'gone-manual'),
    '已有页面原有的死来源必须保留（交给 /lint）'
  );
  assert.equal(page.sources.find((source) => source.id === 'gone-manual').resource, '/raw/已删除的资料.md');
  assert.ok(page.sources.some((source) => source.id === 'note'));
});

test('28. 指向不存在的 raw 文件且正文引用了它 → bad-source-resource 反馈给模型重试一次', async (t) => {
  await t.test('第二次给出合法来源 → 页面写入成功，最终没有死引用', async (st) => {
    const root = await makeKb(st);
    await addRaw(root, 'note.md');
    for (let i = 1; i <= 14; i += 1) await addRawText(root, `附件-${String(i).padStart(2, '0')}.md`);
    const kb = createTestKb(root);
    await kb.load();
    const bad = writeJson({ body: BODY_NEW }); // BODY_NEW 正文里写了 [^note]
    bad.frontmatter.sources = [{ id: 'note', resource: MISSING_WO_RESOURCE, title: '案例' }];
    const good = writeJson({ body: BODY_NEW });
    good.frontmatter.sources = [{ id: 'attach', resource: '/raw/附件-01.md', title: '附件 01' }];
    const llm = stubLlm({
      plan: [planJson([planPage({ links: [] })])],
      write: ({ n }) => (n === 0 ? bad : good),
    });
    const { ingest } = makeIngest({ root, kb, llm });

    const result = await ingest.run('note.md');
    assert.equal(llm.counts.write, 2, '写页恰好重试一次');
    const feedback = String(llm.calls.find((call) => call.kind === 'write' && call.n === 1).messages[0].content);
    assert.match(feedback, /上次输出有以下问题/);
    assert.match(feedback, /bad-source-resource/);
    assert.ok(feedback.includes(MISSING_WO_RESOURCE), '错误文案要带模型给的那个 resource');
    assert.match(feedback, /附件-01\.md/, '错误文案要列 raw/ 现有文件名');
    assert.match(feedback, /等 \d+ 个/, '超过 12 个要写「等 N 个」');
    assert.match(feedback, /本次导入的资料本身已作为 sources 第一条记录，无需重复添加/);
    assert.deepEqual(result.errors, []);
    const page = await readPage(root, 'concept/kv-cache-full-note');
    assert.deepEqual(page.sources.map((source) => source.id), ['note', 'attach'], '最终没有死引用');
    assert.equal(page.sources.some((source) => source.resource === MISSING_WO_RESOURCE), false);
  });

  await t.test('两次都指向不存在 → INGEST_ABORTED，错误里带 raw/ 现有文件名', async (st) => {
    const root = await makeKb(st);
    await addRaw(root, 'note.md');
    const kb = createTestKb(root);
    await kb.load();
    const bad = writeJson({ body: BODY_NEW });
    bad.frontmatter.sources = [{ id: 'note', resource: MISSING_WO_RESOURCE, title: '案例' }];
    const llm = stubLlm({ plan: [planJson([planPage({ links: [] })])], write: [bad] });
    const { ingest } = makeIngest({ root, kb, llm });

    await assert.rejects(
      () => ingest.run('note.md'),
      /** @param {any} err */ (err) => {
        assert.equal(err.code, 'INGEST_ABORTED');
        assert.equal(err.details.id, 'concept/kv-cache-full-note');
        const hit = err.details.errors.find((error) => error.code === 'bad-source-resource');
        assert.ok(hit, '错误码是 bad-source-resource');
        assert.ok(hit.message.includes(MISSING_WO_RESOURCE), '文案要带模型给的那个 resource');
        assert.match(hit.message, /note\.md/, '文案要列 raw/ 现有文件名');
        return true;
      }
    );
    assert.equal(llm.counts.write, 2, '写页恰好重试一次');
  });
});

test('29. /raw/ 下的路径：.. 越界被拒绝；子目录里的文件算存在；目录本身不算', async (t) => {
  await t.test('.. 越界（即使规整后能命中真实文件）→ bad-source-resource，重试两次后中止', async (st) => {
    const root = await makeKb(st);
    await addRaw(root, 'note.md');
    const kb = createTestKb(root);
    await kb.load();
    const counter = countRawReaddir(st);
    const bad = writeJson({ body: `${BODY_NEW}另见[^esc]。\n`, title: '显存打满复位前置条件' });
    bad.frontmatter.sources = [{ id: 'esc', resource: '/raw/../serving-notes.md', title: '越界' }];
    const llm = stubLlm({ plan: [planJson([planPage({ links: [] })])], write: [bad] });
    const { ingest } = makeIngest({ root, kb, llm });

    await assert.rejects(
      () => ingest.run('note.md'),
      /** @param {any} err */ (err) => {
        assert.equal(err.code, 'INGEST_ABORTED');
        assert.equal(err.details.id, 'concept/kv-cache-full-note');
        assert.ok(err.details.errors.some((error) => error.code === 'bad-source-resource'));
        assert.ok(err.details.errors.some((error) => String(error.message).includes('/raw/../serving-notes.md')));
        return true;
      }
    );
    assert.equal(llm.counts.write, 2);
    assert.equal(counter.calls, 1, 'raw/ 清单每次 ingest 只读一次');
  });

  await t.test('子目录里的文件 → 保留（GET /raw 与 resolveSource 都支持子目录）；目录本身 → 丢弃', async (st) => {
    const root = await makeKb(st);
    await addRaw(root, 'note.md');
    await addRawText(root, '子目录/内页.md', '# 子目录资料\n\n内容。\n');
    const kb = createTestKb(root);
    await kb.load();
    const write = writeJson({ body: BODY_NEW });
    write.frontmatter.sources = [
      { id: 'nested', resource: '/raw/子目录/内页.md', title: '子目录文件' },
      { id: 'dir', resource: '/raw/子目录', title: '目录本身' },
    ];
    const llm = stubLlm({ plan: [planJson([planPage({ links: [] })])], write: [write] });
    const { ingest } = makeIngest({ root, kb, llm });

    const result = await ingest.run('note.md');
    assert.deepEqual(result.errors.map((error) => error.code), ['source-dropped']);
    assert.match(result.errors[0].message, /\/raw\/子目录/);
    const page = await readPage(root, 'concept/kv-cache-full-note');
    assert.deepEqual(page.sources.map((source) => source.id), ['note', 'nested']);
    assert.equal(page.sources[1].resource, '/raw/子目录/内页.md');
  });

  await t.test('文件名原样比较：大小写不同按不存在处理', async (st) => {
    const root = await makeKb(st);
    await addRaw(root, 'note.md');
    await addRawText(root, 'Break-Case.md');
    const kb = createTestKb(root);
    await kb.load();
    const write = writeJson({ body: BODY_NEW });
    write.frontmatter.sources = [{ id: 'case', resource: '/raw/break-case.md', title: '大小写不同' }];
    const llm = stubLlm({ plan: [planJson([planPage({ links: [] })])], write: [write] });
    const { ingest } = makeIngest({ root, kb, llm });

    const result = await ingest.run('note.md');
    assert.deepEqual(result.errors.map((error) => error.code), ['source-dropped']);
    assert.equal((await readPage(root, 'concept/kv-cache-full-note')).sources.some((source) => source.id === 'case'), false);
  });
});

test('30. raw/ 目录不存在 → 不抛错（按空清单），资料本身那条来源照写', async (t) => {
  const root = await makeKb(t);
  await fs.rm(path.join(root, 'raw'), { recursive: true, force: true });
  assert.equal(await pathExists(path.join(root, 'raw')), false);
  // 资料路径要能过 resolveSource / 读文件（raw/ 目录确实不存在）。
  const realStat = fs.stat;
  const realReadFile = fs.readFile;
  fs.stat = async () => ({ isFile: () => true });
  fs.readFile = async () => Buffer.from('# 导入说明\n\n正文内容。\n', 'utf8');
  const kb = createTestKb(root);
  await kb.load();
  const counter = countRawReaddir(t);
  const parseStub = {
    ...parseModule,
    async parseFile() {
      return { kind: 'text', text: '# 导入说明\n\n正文内容。\n', warnings: [], meta: {} };
    },
  };
  // raw/ 目录已被删：scanner 统计 raw 时也会 readdir 一次，所以 ingest 读清单必须排在它之前。
  const llm = stubLlm({ plan: [planJson([planPage({ links: [] })])], write: [writeJson({ body: BODY_NEW })] });
  const { ingest } = makeIngest({ root, kb, llm, parse: parseStub });
  t.after(() => {
    fs.stat = realStat;
    fs.readFile = realReadFile;
  });

  const before = counter.calls;
  const result = await ingest.run('raw/note.txt');
  fs.stat = realStat;
  fs.readFile = realReadFile;
  assert.deepEqual(result.errors, []);
  const page = await readPage(root, 'concept/kv-cache-full-note');
  assert.equal(page.sources.length, 1);
  assert.equal(page.sources[0].resource, '/raw/note.txt');
  const runCalls = counter.calls - before;
  assert.ok(runCalls >= 1, 'ingest 必须读一次 raw/ 清单');
  assert.ok(
    counter.calls <= 3,
    `raw/ 清单不能被每页读一次（这次共 ${counter.calls} 次 readdir('raw')，含 scanner 的 1 次）`
  );
});

test('31. 模型给同一份资料另起 id 且正文引用了它 → 脚注统一到保留下来的 id（非致命，不重试）', async (t) => {
  await t.test('计划 source.id 不合法退回 slug，模型用自己的 id 写脚注', async (st) => {
    const root = await makeKb(st);
    await addRaw(root, 'note.md');
    const kb = createTestKb(root);
    await kb.load();
    const plan = planJson([planPage({ links: [] })], { id: '案例 0901', title: '案例-2026-0901', resource: '/raw/note.md' });
    const write = writeJson({
      body: '# 复位前置\n\n补充说明。[^incident-2026-0901]\n\n[^incident-2026-0901]: 案例-2026-0901 处置记录\n',
    });
    write.frontmatter.sources = [{ id: 'incident-2026-0901', resource: '/raw/note.md', title: '案例-2026-0901' }];
    const llm = stubLlm({ plan: [plan], write: [write] });
    const { ingest } = makeIngest({ root, kb, llm });

    const result = await ingest.run('note.md');
    assert.equal(llm.counts.write, 1, '不应触发重试');
    assert.deepEqual(result.errors.map((error) => error.code), ['source-id-merged']);
    const page = await readPage(root, 'concept/kv-cache-full-note');
    assert.deepEqual(page.sources.map((source) => source.id), ['note']);
    assert.match(page.body, /\[\^note\]/);
    assert.doesNotMatch(page.body, /\[\^incident-2026-0901\]/);
    assert.match(page.body, /^\[\^note\]: 案例-2026-0901 处置记录$/m);
  });

  await t.test('正文同时引用两个 id → 引用都统一，定义只留一条', async (st) => {
    const root = await makeKb(st);
    await addRaw(root, 'note.md');
    const kb = createTestKb(root);
    await kb.load();
    const plan = planJson([planPage({ links: [] })], { id: '案例 0901', title: '案例-2026-0901', resource: '/raw/note.md' });
    const write = writeJson({
      body:
        '# 复位前置\n\n甲。[^incident-2026-0901]\n\n乙。[^note]\n\n' +
        '[^incident-2026-0901]: 案例-2026-0901 处置记录\n\n[^note]: 案例-2026-0901 处置记录（另一条定义）\n',
    });
    write.frontmatter.sources = [{ id: 'incident-2026-0901', resource: '/raw/note.md', title: '案例-2026-0901' }];
    const llm = stubLlm({ plan: [plan], write: [write] });
    const { ingest } = makeIngest({ root, kb, llm });

    const result = await ingest.run('note.md');
    assert.deepEqual(result.errors.map((error) => error.code), ['source-id-merged']);
    const page = await readPage(root, 'concept/kv-cache-full-note');
    assert.equal((page.body.match(/\[\^note\]/g) || []).length, 3, '两处引用 + 一条定义，统一成 [^note]');
    assert.equal((page.body.match(/^\[\^note\]:/gm) || []).length, 1, '重复的定义行只留第一条');
    assert.match(page.body, /^\[\^note\]: 案例-2026-0901 处置记录$/m, '留下的是文档顺序里的第一条定义');
    assert.doesNotMatch(page.body, /\[\^incident-2026-0901\]/);
  });

  await t.test('更新已有页：原有来源被模型同 resource 的新 id 顶掉、正文引用原 id → 统一到新 id', async (st) => {
    const root = await makeKb(st);
    await addRaw(root, 'note.md');
    const kb = createTestKb(root);
    await kb.load();
    const plan = planJson([
      planPage({ op: 'update', id: 'concept/kv-cache-full', title: '显存打满', description: '显存打满的故障模式与排查入口。', links: [] }),
    ]);
    const write = writeJson({
      title: '显存打满',
      description: '显存打满的故障模式与排查入口。',
      body:
        '# 显存打满\n\n补充：复位前确认加速卡温度。[^note][^serving-notes]\n\n' +
        '# 可能原因\n\nKV 缓存显存过载。[^serving-notes]\n\n' +
        '# 排查入口\n\n按[显存打满排查流程](../procedure/sop-oom.md)逐项检查。\n\n' +
        '[^note]: 显存打满补充说明（示例）第 5 章\n\n[^serving-notes]: 推理服务运维说明 第 4 章\n',
    });
    write.frontmatter.sources = [{ id: 'serving-notes-2', resource: '/raw/serving-notes.md', title: '推理服务运维说明' }];
    const llm = stubLlm({ plan: [plan], write: [write] });
    const { ingest } = makeIngest({ root, kb, llm });

    const result = await ingest.run('note.md');
    assert.equal(llm.counts.write, 1, '不应触发重试');
    assert.deepEqual(result.errors.map((error) => error.code), ['source-id-merged']);
    const page = await readPage(root, 'concept/kv-cache-full');
    assert.deepEqual(page.sources.map((source) => source.id), ['note', 'serving-notes-2']);
    assert.match(page.body, /\[\^serving-notes-2\]/);
    assert.doesNotMatch(page.body, /\[\^serving-notes\]/);
  });
});

test('32. 写页提示词带上资料本身那条来源的规范 id（模型脚注要用它）', async (t) => {
  const root = await makeKb(t);
  await addRaw(root, 'note.md');
  const kb = createTestKb(root);
  await kb.load();
  const llm = stubLlm({ plan: [planJson([planPage({ links: [] })])], write: [writeJson({ body: BODY_NEW })] });
  const { ingest } = makeIngest({ root, kb, llm });

  await ingest.run('note.md');
  const writeCall = llm.calls.find((call) => call.kind === 'write');
  assert.ok(writeCall, '应该有一次写页调用');
  const user = String(writeCall.messages[0].content);
  assert.match(user, /资料本身的来源/);
  assert.match(user, /"id":"note"/);
  assert.match(user, /"resource":"\/raw\/note\.md"/);
  // 计划 JSON 仍然能被测试辅助函数截出来（sourceBlock 排在它后面）
  assert.equal(planFromMessages(writeCall.messages).id, 'concept/kv-cache-full-note');
});


test('33. 页面目录超预算时按页面类型均分，不按字典序砍尾巴', () => {
  // 600 页：Case 300、Concept 200、Entity 100，字典序上 case/* 全部排在前面。
  const pages = [];
  for (let i = 0; i < 300; i += 1) pages.push({ id: `case/wo-${String(i).padStart(4, '0')}`, type: 'Case' });
  for (let i = 0; i < 200; i += 1) pages.push({ id: `concept/c-${String(i).padStart(4, '0')}`, type: 'Concept' });
  for (let i = 0; i < 100; i += 1) pages.push({ id: `entity/e-${String(i).padStart(4, '0')}`, type: 'Entity' });
  pages.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const picked = selectCatalogPages(pages, 500);
  assert.equal(picked.length, 500);
  const byType = picked.reduce((map, page) => map.set(page.type, (map.get(page.type) || 0) + 1), new Map());
  // 轮转取 = 先保证每种类型都有名额（水填平），小类型取尽后名额才回流给大类型：
  // Entity 只有 100 页 → 全取；剩下 400 个名额由 Case / Concept 轮转各再拿 100。
  assert.equal(byType.get('Entity'), 100, '小类型应该被全部带上');
  assert.equal(byType.get('Case'), 200);
  assert.equal(byType.get('Concept'), 200);
  // 关键回归：不能出现「只有 case/*、其它类型一个都没有」的旧行为。
  for (const type of ['Case', 'Concept', 'Entity']) assert.ok((byType.get(type) || 0) > 0, `${type} 一个都没进目录`);
  // 顺序仍按 id 稳定排序
  const ids = picked.map((page) => page.id);
  assert.deepEqual(ids, [...ids].sort());

  // 不超预算时原样返回
  assert.equal(selectCatalogPages(pages.slice(0, 10), 500).length, 10);
  assert.equal(selectCatalogPages(pages, 0).length, 0);
});
