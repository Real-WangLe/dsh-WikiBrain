/**
 * harness.mjs — 评测的装配层：LLM（真实 / mock）、临时知识库、用例记录器。
 *
 * 只在 `evals/**` 内工作；临时知识库建在仓库内 `.tmp-test/eval-<suite>-*`（已 gitignore），
 * 每次跑完删除。评测跑的是**真实流水线**（`createKb` / `createSearch` / `createWriteQueue` /
 * `createHistory` / `createIngest` / `createAsk`），不另写提示词。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createKb } from '../lib/host/kb.js';
import { createSearch } from '../lib/host/search.js';
import { createHistory } from '../lib/host/history.js';
import { createWriteQueue } from '../lib/host/queue.js';
import { createIngest } from '../lib/host/ingest.js';
import { createAsk } from '../lib/host/ask.js';
import { createLlm } from '../lib/host/llm.js';
import { computeContentHash } from '../lib/host/wiki.js';
import * as parse from '../lib/host/parse.js';
import { createEvalClient } from './llm-client.mjs';
import { createMockLlm } from './mock-llm.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const REPO_ROOT = path.resolve(HERE, '..');
export const EVALS_DIR = HERE;
export const OUT_DIR = path.join(HERE, 'out');
export const TMP_DIR = path.join(REPO_ROOT, '.tmp-test');
export const SAMPLE_KB_DIR = path.join(REPO_ROOT, 'examples', 'sample-kb');
export const FIXTURE_INGEST_DIR = path.join(HERE, 'fixtures', 'ingest');
export const FIXTURE_IMAGES_DIR = path.join(HERE, 'fixtures', 'images');

/** 三份 ingest 夹具（文件名同时决定 source id 与断言里的期望页）。 */
export const INGEST_FIXTURES = [
  { file: '案例-2026-0703.md', kind: 'conflict-case', expectConflict: true },
  { file: '推理服务运维说明-第6章-摘录.md', kind: 'manual-excerpt', expectConflict: false },
  { file: '检查记录-2026-1128.md', kind: 'inspection-table', expectConflict: false }
];

const QUIET_LOGGER = Object.freeze({ info() {}, warn() {}, error() {} });

/** @param {unknown} logger */
function normalizeLogger(logger) {
  if (!logger || typeof logger !== 'object') return QUIET_LOGGER;
  const noop = () => {};
  return {
    info: typeof logger.info === 'function' ? logger.info.bind(logger) : noop,
    warn: typeof logger.warn === 'function' ? logger.warn.bind(logger) : noop,
    error: typeof logger.error === 'function' ? logger.error.bind(logger) : noop
  };
}

/**
 * 创建评测用 LLM。
 * - `mock:true` → 桩（形状与 createLlm 的返回一致，不是模型能力）；
 * - 否则 → `createLlm({ llm: createEvalClient(...) })`，model 取 `WIKI_BRAIN_EVAL_MODEL`。
 *
 * 返回的对象额外提供 `usage()` / `resetUsage()`，用于按套件统计 token。
 *
 * @param {{ mock?: boolean, logger?: object }} [options]
 */
export function createEvalLlm({ mock = false, logger } = {}) {
  const log = normalizeLogger(logger);
  const state = { input: 0, output: 0, calls: 0 };

  /** @type {any} */
  let base;
  let mode = 'real';
  let modelName = '';

  if (mock) {
    base = createMockLlm();
    mode = 'mock';
    modelName = 'mock';
  } else {
    modelName = process.env.WIKI_BRAIN_EVAL_MODEL ?? 'deepseek/deepseek-v4.1-flash';
    /** @type {Record<string, unknown>} */
    const clientOptions = {
      apiKey: process.env.WIKI_BRAIN_EVAL_API_KEY,
      model: modelName
    };
    if (process.env.WIKI_BRAIN_EVAL_BASE_URL) clientOptions.baseURL = process.env.WIKI_BRAIN_EVAL_BASE_URL;
    const client = createEvalClient(clientOptions);
    base = createLlm({
      llm: client,
      agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek', model: modelName }) },
      logger: log
    });
  }

  async function call(options = {}) {
    state.calls += 1;
    const result = await base.call(options);
    const input = Number(result?.usage?.input);
    const output = Number(result?.usage?.output);
    if (Number.isFinite(input) && input > 0) state.input += input;
    if (Number.isFinite(output) && output > 0) state.output += output;
    return result;
  }

  function selection() {
    if (typeof base.selection === 'function') return base.selection();
    return { provider: mode === 'mock' ? 'mock' : 'deepseek', model: modelName };
  }

  return {
    call,
    selection,
    usage: () => ({ ...state }),
    resetUsage: () => {
      state.input = 0;
      state.output = 0;
      state.calls = 0;
    },
    mode,
    model: modelName
  };
}

/**
 * 把 `examples/sample-kb` 复制到 `.tmp-test/eval-<suite>-*`，在副本上装配真实流水线。
 *
 * `seed:false` 时不复制示例库，留一个空目录（空库用例）；清理逻辑与正常路径完全一致。
 *
 * @template T
 * @param {(ctx: {
 *   root: string, kb: any, search: any, history: any, queue: any,
 *   ingest: any, ask: any, cleanup: () => Promise<void>
 * }) => Promise<T>} fn
 * @param {{ suite?: string, llm?: any, logger?: object, seed?: boolean }} [options]
 * @returns {Promise<T>}
 */
export async function withTempKb(fn, { suite = 'eval', llm, logger, seed = true } = {}) {
  const log = normalizeLogger(logger);
  const evalLlm = llm ?? createEvalLlm({ mock: true, logger: log });
  await fs.mkdir(TMP_DIR, { recursive: true });
  const root = await fs.mkdtemp(path.join(TMP_DIR, `eval-${suite}-`));
  /** @type {any} */
  let search = null;

  try {
    if (seed) {
      await fs.cp(SAMPLE_KB_DIR, root, {
        recursive: true,
        filter: (src) => !src.split(path.sep).includes('.wiki-brain')
      });
    }

    search = createSearch({ dbPath: path.join(root, '.wiki-brain', 'search.sqlite'), logger: log });
    const history = createHistory({ root, logger: log });
    const queue = createWriteQueue({ logger: log });
    const kb = createKb({ name: `eval-${suite}`, root, search, logger: log });
    await kb.load();

    const ingest = createIngest({
      kb,
      parse,
      llm: evalLlm,
      queue,
      history,
      reindex: (options) => kb.reindex(options),
      logger: log
    });
    // 与 lib/index.js 的生产装配保持一致：解释/追问要重读上一轮依据，必须靠正文哈希校验。
    const ask = createAsk({ kb, search, llm: evalLlm, logger: log, computeContentHash });

    const cleanup = async () => {
      try {
        search?.close?.();
      } catch {
        /* 已关闭 */
      }
      search = null;
      await fs.rm(root, { recursive: true, force: true });
    };

    return await fn({ root, kb, search, history, queue, ingest, ask, cleanup });
  } finally {
    try {
      search?.close?.();
    } catch {
      /* 忽略 */
    }
    await fs.rm(root, { recursive: true, force: true });
  }
}

/**
 * 把 ingest 夹具复制进临时知识库的 `raw/`（不改夹具本身）。
 * @param {string} root
 * @param {string[]} [files]
 */
export async function installIngestFixtures(root, files = INGEST_FIXTURES.map((item) => item.file)) {
  const target = path.join(root, 'raw');
  await fs.mkdir(target, { recursive: true });
  for (const file of files) {
    await fs.copyFile(path.join(FIXTURE_INGEST_DIR, file), path.join(target, file));
  }
}

/**
 * 用例记录器：单个用例抛错 = FAIL，detail 记错误消息；tokens 用 LLM 用量差计。
 * @param {{ usage?: () => { input: number, output: number } }} [llm]
 */
export function createRecorder(llm) {
  /** @type {{ name: string, pass: boolean, detail: string, tokens: number, ms: number }[]} */
  const cases = [];
  const read = () => (typeof llm?.usage === 'function' ? llm.usage() : { input: 0, output: 0 });

  /**
   * @param {string} name
   * @param {() => unknown | Promise<unknown>} fn 返回 true 或一段 detail 文本；抛错即失败
   */
  async function check(name, fn) {
    const started = Date.now();
    const before = read();
    let pass = false;
    let detail = '';
    try {
      const output = await fn();
      pass = output === undefined || output === true || output === null ? true : Boolean(output);
      if (typeof output === 'string') detail = output;
    } catch (err) {
      pass = false;
      detail = err && err.message ? err.message : String(err);
    }
    const after = read();
    cases.push({
      name,
      pass,
      detail: String(detail).slice(0, 600),
      tokens: Math.max(0, after.input + after.output - (before.input + before.output)),
      ms: Date.now() - started
    });
    return pass;
  }

  return { cases, check };
}

export default { createEvalLlm, withTempKb, createRecorder };
