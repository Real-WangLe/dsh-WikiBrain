/**
 * index.js — wiki-brain 宿主入口（完整装配，约定 §5.20）。
 *
 * 装配顺序：
 *   1. logger（统一 `[wiki-brain]` 前缀）与 config（root 四级兜底 + resolveConfig 校验）
 *   2. LLM（`ctx.inject(['llm','agentDefaultModel'])`，对外暴露可降级的代理）
 *   3. 写队列 → 发现知识库 → 每个 KB 建运行时（search / kb / history / git /
 *      lifecycle / ask / ingest / watcher）
 *   4. `createApi` 注入全部 deps → 注册 19 条 `/api/wiki-brain/...` 路由
 *   5. `/wiki-brain` 静态前缀 → 6 个 `wiki_*` Agent 工具 → dispose
 *
 * 硬性约束（约定 §0 / §2、笔记 6）：
 * - 不静态 import 任何 `@deepseek-ai/*` 宿主包；宿主对象一律从 ctx 取。
 * - 没有 `ctx.on('dispose')`，卸载一律 `ctx.effect(() => () => cleanup())`。
 * - 每一步都 try/catch + 日志：单个知识库或单条路由失败不能让插件整体抛错。
 * - 不写 `~/.dsh`。
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApi } from './host/api.js';
import { createAsk } from './host/ask.js';
import { listKnowledgeBasesSync, resolveConfig } from './host/config.js';
import { readTextFile, writeFileAtomic } from './host/fsx.js';
import { createGit } from './host/git.js';
import { createHistory } from './host/history.js';
import { createIngest } from './host/ingest.js';
import { createKb } from './host/kb.js';
import { createLifecycle } from './host/lifecycle.js';
import * as lint from './host/lint.js';
import { createLlm } from './host/llm.js';
import { createModelChannel } from './host/model-channel.js';
import { readModelPrefSync, writeModelPref } from './host/model-pref.js';
import { readPrefsSync, writePrefs } from './host/prefs.js';
import * as parse from './host/parse.js';
import { createWriteQueue } from './host/queue.js';
import { createSearch } from './host/search.js';
import { createStaticHandler } from './host/static.js';
import { registerTools } from './host/tools.js';
import { SEED_ASSET_DIR, seedExampleKb } from './host/seed.js';
import { createWatcher } from './host/watcher.js';
import { computeContentHash } from './host/wiki.js';

/** Cordis 插件名（bundle patch 的 id 与 name 见 cordis.patch.yml）。 */
export const name = 'wiki-brain';

/** 本包根目录（lib/ 的上一级）。 */
const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** 前端静态根（B 线的构建产物）。 */
const WEB_DIR = path.join(PACKAGE_DIR, 'web');
/** 静态前缀：无鉴权，只放只读前端文件（设计文档 §4.3）。 */
const STATIC_PREFIX = '/wiki-brain';
/** `/api` 前缀由宿主的 client-connection 提供 cookie + owner 鉴权（笔记 1.1）。 */
const API_ROOT = '/api/wiki-brain';

// ───────────────────────── 类型吸附系数（每库持久偏好） ─────────────────────────
//
// 为什么单独一份文件：`.wiki-brain/settings.json` 由 prefs.js 管「记忆轮数」，那边的解析是
// 白名单式的（只认 historyRounds），往同一份里塞别的字段会在下次写轮数时被丢掉。所以系数
// 存在 `.wiki-brain/cohesion.json`（一行 JSON），和模型偏好 `model.json` 是同一套路子：
// 一个文件一件事，坏了就回默认值，不影响插件启动。
const COHESION_REL = path.join('.wiki-brain', 'cohesion.json');
const COHESION_DEFAULT = 1.5;
const COHESION_MIN = 0;
const COHESION_MAX = 4;

/**
 * 归一到 0–4；非法（非数字 / NaN / Infinity）返回 null。
 * @param {unknown} value
 * @returns {number|null}
 */
function normalizeCohesion(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(COHESION_MAX, Math.max(COHESION_MIN, n));
}

/**
 * 同步读（装配阶段用）。读不到 / 坏 JSON → 默认 1.5。
 * @param {string} kbRoot
 * @returns {number}
 */
function readCohesionSync(kbRoot) {
  try {
    const raw = JSON.parse(readFileSync(path.join(path.resolve(String(kbRoot || '.')), COHESION_REL), 'utf8'));
    const value = normalizeCohesion(raw?.cohesion);
    return value === null ? COHESION_DEFAULT : value;
  } catch {
    return COHESION_DEFAULT;
  }
}

/**
 * 写系数（调用方已校验 0–4）。
 * @param {string} kbRoot
 * @param {number} value
 * @returns {Promise<number>}
 */
async function writeCohesion(kbRoot, value) {
  const root = path.resolve(String(kbRoot || '.'));
  const next = normalizeCohesion(value);
  if (next === null) {
    throw Object.assign(new Error(`吸附系数必须是 ${COHESION_MIN}–${COHESION_MAX} 之间的数字`), {
      code: 'BAD_REQUEST',
    });
  }
  await writeFileAtomic(path.join(root, COHESION_REL), `${JSON.stringify({ cohesion: next }, null, 2)}\n`);
  return next;
}

/** 包版本（诊断接口用）。 */
const VERSION = (() => {
  try {
    return String(JSON.parse(readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf8')).version ?? '0.0.0');
  } catch {
    return '0.0.0';
  }
})();

/** `/api/wiki-brain` 的路由表（与约定 §6 一一对应）。 */
const ROUTES = Object.freeze([
  { method: 'GET', path: '/status' },
  { method: 'GET', path: '/graph' },
  { method: 'GET', path: '/page' },
  { method: 'GET', path: '/page/history' },
  { method: 'GET', path: '/asset' },
  { method: 'GET', path: '/search' },
  { method: 'GET', path: '/raw' },
  { method: 'GET', path: '/raw/file' },
  { method: 'GET', path: '/lint' },
  { method: 'GET', path: '/ingest/status' },
  { method: 'GET', path: '/diagnostics' },
  { method: 'POST', path: '/ask' },
  // AI 会话记录（历史会话 / 新建会话）
  { method: 'GET', path: '/ask/sessions' },
  { method: 'POST', path: '/ask/sessions' },
  { method: 'POST', path: '/ask/sessions/delete' },
  { method: 'POST', path: '/ingest' },
  { method: 'POST', path: '/verify' },
  { method: 'POST', path: '/page/retire' },
  { method: 'POST', path: '/page/delete' },
  { method: 'POST', path: '/page/restore' },
  { method: 'GET', path: '/trash' },
  { method: 'POST', path: '/page/rollback' },
  { method: 'POST', path: '/lint' },
  { method: 'POST', path: '/reindex' },
  // 知识库管理：干净安装时先建库 / 把本机文件导入 raw/
  { method: 'GET', path: '/kb/list' },
  { method: 'POST', path: '/kb/create' },
  // 删除知识库（物理删除整个目录；confirm 必须严格等于 name）
  { method: 'POST', path: '/kb/delete' },
  { method: 'GET', path: '/settings' },
  { method: 'POST', path: '/settings' },
  { method: 'GET', path: '/models' },
  { method: 'POST', path: '/model' },
  { method: 'POST', path: '/raw/import' },
]);

/** 图片转写的系统提示词（不编造型号 / 数值）。 */
const TRANSCRIBE_SYSTEM =
  '把图片转写成结构化中文文本：先用一到两句概述图中内容，再按区域或字段列出可见的型号、参数、警示与步骤。' +
  '看不清就说看不清，不要编造型号，不要编造数值。';

/** 可转写的图片扩展名 → media type。 */
const IMAGE_MEDIA_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/** @param {unknown} err @returns {string} */
function messageOf(err) {
  return String(err && err.message ? err.message : err);
}

/**
 * @param {string} code
 * @param {string} message
 * @returns {Error & { code: string }}
 */
function codedError(code, message) {
  const err = /** @type {Error & { code: string }} */ (new Error(message));
  err.code = code;
  return err;
}

/**
 * 统一日志器：`ctx.logger ?? console`，统一加 `[wiki-brain]` 前缀。
 * @param {any} ctx
 */
function makeLogger(ctx) {
  /** @type {any} */
  let base = console;
  try {
    if (ctx && typeof ctx.logger === 'object' && ctx.logger !== null) base = ctx.logger;
  } catch {
    base = console;
  }
  /** @param {'info'|'warn'|'error'} level */
  const wrap = (level) => (...args) => {
    const fallback = level === 'error' ? console.error : level === 'warn' ? console.warn : console.info;
    const fn = typeof base?.[level] === 'function' ? base[level].bind(base) : fallback.bind(console);
    try {
      fn('[wiki-brain]', ...args);
    } catch {
      /* 日志失败不影响插件 */
    }
  };
  return { info: wrap('info'), warn: wrap('warn'), error: wrap('error') };
}

/**
 * 解析配置里的知识库根目录。
 *
 * 优先真值 `config.root`；否则用宿主注入的 `dshHomePath('wiki-brain')`
 * （`ctx.provide('dshHomePath', …)`，笔记 6.3）；都拿不到时退回
 * `$DSH_HOME/wiki-brain` 或 `~/.dsh/wiki-brain`，最后一级会记 warn。
 *
 * @param {any} ctx
 * @param {{ root?: string }} [config]
 * @param {{ warn: Function }} logger
 * @returns {{ root: string, source: 'config' | 'dshHomePath' | 'env' | 'home' }}
 */
export function resolveRoot(ctx, config, logger) {
  const configured = typeof config?.root === 'string' ? config.root.trim() : '';
  if (configured) return { root: path.resolve(configured), source: 'config' };

  let homePath;
  try {
    homePath = typeof ctx?.get === 'function' ? ctx.get('dshHomePath') : undefined;
  } catch {
    homePath = undefined;
  }
  if (typeof homePath === 'function') {
    try {
      return { root: path.resolve(homePath('wiki-brain')), source: 'dshHomePath' };
    } catch {
      /* 落到下面的兜底 */
    }
  }

  const envHome = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : '';
  if (envHome) return { root: path.join(path.resolve(envHome), 'wiki-brain'), source: 'env' };

  logger?.warn?.('无法从宿主取到 dshHomePath，root 退回 ~/.dsh/wiki-brain');
  return { root: path.join(homedir(), '.dsh', 'wiki-brain'), source: 'home' };
}

/**
 * 插件入口。
 * @param {any} ctx Cordis 上下文
 * @param {{ root?: string, kb?: string, [key: string]: any }} [config] cordis.patch.yml 的 config
 */
export function apply(ctx, config) {
  try {
    applyInner(ctx, config);
  } catch (err) {
    makeLogger(ctx).error(`装配失败：${messageOf(err)}`);
  }
}

/**
 * 实际装配逻辑（异常由 `apply` 兜住，插件不会因为装配失败而整体抛错）。
 * @param {any} ctx
 * @param {any} [config]
 */
function applyInner(ctx, config) {
  const logger = makeLogger(ctx);

  // ── 0. 共享可变状态（LLM 服务随宿主注入/卸载变化） ─────────────────────
  const state = {
    /** @type {any} */ llmImpl: null,
    /** @type {any} */ llmService: null,
    /** @type {string|null} */ lastError: null,
    /** 知识库名 → 该库指定的模型（没有就是跟随 DSH 默认）。 @type {Map<string, {provider:string,model:string}>} */
    modelPrefs: new Map(),
    /** 知识库名 → 本地偏好（记忆轮数）。 @type {Map<string, {historyRounds:number}>} */
    prefs: new Map(),
    /** 本次启动的示例库播种结果（诊断用）。 @type {any} */
    seed: null,
  };

  // ── 1. 配置 ────────────────────────────────────────────────────────────
  const { root, source } = resolveRoot(ctx, config, logger);
  /** @type {any} */
  let cfg;
  try {
    cfg = resolveConfig({ ...(config ?? {}), root });
    logger.info(`配置已解析；root=${cfg.root}（来源：${source}）`);
  } catch (err) {
    state.lastError = messageOf(err);
    logger.error(`配置无效，插件以最小配置继续：${messageOf(err)}`);
    cfg = resolveConfig({ root });
  }

  /** 统一注入的时间源。 */
  const now = () => new Date();

  // ── 1.5 模型通道让行：DSH 会话优先 ────────────────────────────────────
  // 知识星图与 DSH 聊天可能使用同一个模型渠道/账号额度（不同 provider 别名也可能指向
  // 同一个网关）。DSH 有 Agent 正在跑时，星图的模型请求不抢槽位；星图请求进行中
  // DSH 启动会话时，星图请求主动中止。代价是 DSH 正在跑时星图会暂时让行。
  function dshAgentBusy() {
    const agents = serviceOf('agents');
    if (!agents || typeof agents.list !== 'function') return false;
    try {
      return agents.list().some((agent) => agent && agent.status === 'running');
    } catch {
      return false;
    }
  }

  /** 本次模型调用是否由 DSH Agent 自己的工具发起（不能让 Agent 自己等自己）。 */
  function isDshAgentCall() {
    const agents = serviceOf('agents');
    try {
      return typeof agents?.currentInitiator === 'function' && agents.currentInitiator() != null;
    } catch {
      return false;
    }
  }

  const modelChannel = createModelChannel({
    isDshBusy: dshAgentBusy,
    isAgentOwned: isDshAgentCall,
    subscribe: (listener) => {
      if (typeof ctx.on !== 'function') return () => {};
      const offs = [];
      for (const event of ['agent/status', 'agent/created', 'agent/disposed']) {
        try {
          const off = ctx.on(event, listener, { global: true });
          if (typeof off === 'function') offs.push(off);
          else if (off && typeof off.dispose === 'function') offs.push(() => off.dispose());
        } catch (err) {
          logger.warn(`订阅 ${event} 失败：${messageOf(err)}`);
        }
      }
      return () => {
        for (const off of offs) {
          try {
            off();
          } catch {
            /* 已卸载 */
          }
        }
      };
    },
    logger,
  });

  // ── 2. LLM ─────────────────────────────────────────────────────────────
  // 服务按需 inject：宿主没有 llm 时插件仍然加载，只是问答/导入不可用。
  const llm = {
    call: (...args) =>
      state.llmImpl ? state.llmImpl.call(...args) : Promise.reject(codedError('LLM_FATAL', '宿主 LLM 服务不可用（尚未注入或被卸载）')),
    // 传 kb 才会用「本库指定模型」；不传就是 DSH 默认。
    selection: (kb) => (state.llmImpl && typeof state.llmImpl.selection === 'function' ? state.llmImpl.selection(kb) ?? null : null),
  };
  try {
    ctx.inject(['llm', 'agentDefaultModel'], (c) => {
      try {
        state.llmService = c.llm;
        state.llmImpl = createLlm({
          llm: c.llm,
          agentDefaultModel: c.agentDefaultModel,
          // 知识库级模型偏好：同步读缓存（runtime 装配时已从磁盘读好）。
          resolveOverride: (kbName) => state.modelPrefs.get(kbName) ?? null,
          channel: modelChannel,
          logger,
        });
        const selection = state.llmImpl.selection();
        if (selection === null) logger.warn('宿主未配置默认模型（agentDefaultModel.currentSelection() 为空）');
        else logger.info(`模型：${selection.provider}/${selection.model}`);
        c.effect(() => () => {
          state.llmImpl = null;
          state.llmService = null;
        }, 'wiki-brain: llm');
      } catch (err) {
        state.lastError = messageOf(err);
        logger.error(`初始化 LLM 失败：${messageOf(err)}`);
      }
    });
  } catch (err) {
    state.lastError = messageOf(err);
    logger.error(`无法注入 llm / agentDefaultModel：${messageOf(err)}`);
  }

  /** 按需取一个可选宿主服务；取不到返回 undefined。 */
  function serviceOf(serviceName) {
    try {
      return typeof ctx.get === 'function' ? ctx.get(serviceName) : undefined;
    } catch {
      return undefined;
    }
  }

  // ── 3. 写队列 + 知识库运行时 ───────────────────────────────────────────
  const queue = createWriteQueue({ logger });

  /** 打开一个 KB 的检索库；失败退到内存索引，再失败返回 null。 */
  function createSearchFor(kbRoot) {
    const derivedDir = path.join(kbRoot, '.wiki-brain');
    try {
      mkdirSync(derivedDir, { recursive: true });
    } catch (err) {
      logger.warn(`无法创建 ${derivedDir}：${messageOf(err)}`);
    }
    try {
      return createSearch({ dbPath: path.join(derivedDir, 'search.sqlite'), logger });
    } catch (err) {
      logger.error(`打开检索库失败，改用内存索引：${messageOf(err)}`);
      try {
        return createSearch({ logger });
      } catch (err2) {
        logger.error(`内存检索索引也不可用：${messageOf(err2)}`);
        return null;
      }
    }
  }

  /** 图片转写（尽力而为）：能力门控不满足或任何一步失败 → null（ingest 用占位页）。 */
  function makeTranscribeImage() {
    return async function transcribeImage(absPath) {
      const attachments = serviceOf('attachments');
      const llmService = state.llmService;
      try {
        if (!attachments || typeof attachments.saveImages !== 'function') return null;
        if (!llmService || typeof llmService.resolveModelInfo !== 'function') return null;
        const selection = llm.selection();
        if (selection === null) return null;
        const info = await llmService.resolveModelInfo(selection.provider, selection.model);
        const modalities = info?.inputModalities;
        if (!Array.isArray(modalities) || !modalities.includes('image')) return null;
        const mediaType = IMAGE_MEDIA_TYPES[path.extname(absPath).toLowerCase()] ?? 'image/png';
        const data = await readFile(absPath);
        const refs = await attachments.saveImages([{ data, mediaType, name: path.basename(absPath) }]);
        const ref = Array.isArray(refs) ? refs[0] : null;
        if (!ref) return null;
        const result = await llm.call({
          system: TRANSCRIBE_SYSTEM,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: '转写这张图片' },
                { type: 'image', attachment: ref },
              ],
            },
          ],
          maxTokens: 2000,
          timeoutMs: cfg.ingestTimeoutMs,
        });
        const text = typeof result?.text === 'string' ? result.text.trim() : '';
        return text === '' ? null : text;
      } catch (err) {
        logger.warn(`图片转写失败（${path.basename(absPath)}），按占位页处理：${messageOf(err)}`);
        return null;
      }
    };
  }

  /** @type {Map<string, any>} */
  const runtimes = new Map();
  /** @type {WeakMap<object, any>} */
  const kbToRuntime = new WeakMap();
  /** 一次待执行的重建（防抖后的 watcher 事件不重复排）。 */
  function scheduleReindex(rt) {
    if (rt.reindexPending) return;
    rt.reindexPending = true;
    queue
      .run(() => rt.kb.reindex({ layout: 'incremental' }), { label: `watcher:${rt.name}` })
      .then(() => {
        rt.lastError = null;
      })
      .catch((err) => {
        rt.lastError = messageOf(err);
        state.lastError = rt.lastError;
        logger.error(`后台重建失败（${rt.name}）：${messageOf(err)}`);
      })
      .finally(() => {
        rt.reindexPending = false;
      });
  }

  /** @param {{ name: string, path: string, title?: string }} item */
  function buildRuntime(item) {
    const kbRoot = item.path;
    // 装配是同步的：偏好也同步读（文件几行，代价可忽略），避免第一次 /status 拿到旧值。
    const pref = readModelPrefSync(kbRoot);
    if (pref) state.modelPrefs.set(item.name, pref);
    else state.modelPrefs.delete(item.name);
    state.prefs.set(item.name, readPrefsSync(kbRoot));
    /** 每个知识库一个 LLM 代理：调用时带上库名，这样「本库指定模型」才会生效。 */
    const llmFor = {
      call: (...args) => llm.call({ ...(args[0] || {}), kb: item.name }),
      selection: () => llm.selection(item.name),
    };
    const search = createSearchFor(kbRoot);
    const kb = createKb({
      name: item.name,
      root: kbRoot,
      search,
      now,
      logger,
      layoutMode: cfg.layout,
      // 重启后按用户上次选的系数布局（同步读，几行 JSON）。
      cohesion: readCohesionSync(kbRoot)
    });
    const history = createHistory({ root: kbRoot, now, logger });
    const git = cfg.git ? createGit({ root: kbRoot, logger }) : null;
    const lifecycle = createLifecycle({ kb, queue, history, git, logger, now });
    const ask = createAsk({
      kb,
      search,
      llm: llmFor,
      logger,
      computeContentHash,
      limits: { maxTokens: cfg.askMaxTokens, timeoutMs: cfg.askTimeoutMs },
    });

    /** @type {any} */
    const rt = {
      name: item.name,
      root: kbRoot,
      kb,
      search,
      history,
      git,
      lifecycle,
      ask,
      ingest: null,
      watcher: null,
      lastError: null,
      reindexPending: false,
    };

    rt.ingest = createIngest({
      kb,
      parse,
      llm: llmFor,
      queue,
      history,
      reindex: (options) => kb.reindex(options),
      transcribeImage: makeTranscribeImage(),
      logger,
      now,
      limits: {
        maxChars: 60000,
        maxTokens: cfg.ingestMaxTokens,
        timeoutMs: cfg.ingestTimeoutMs,
        concurrency: cfg.concurrency,
      },
    });

    rt.watcher = createWatcher({
      root: kbRoot,
      onChange: () => scheduleReindex(rt),
      isLocked: () => queue.status().busy,
      verifyMs: cfg.watchVerifyMs,
      logger,
    });

    // 后台加载：不 await，失败只记 lastError（接口层按"未加载"降级）。
    kb.load()
      .then(() => {
        rt.lastError = null;
        logger.info(`知识库已加载：${item.name}（${kbRoot}）`);
      })
      .catch((err) => {
        rt.lastError = messageOf(err);
        state.lastError = rt.lastError;
        logger.error(`知识库加载失败（${item.name}）：${messageOf(err)}`);
      });
    Promise.resolve()
      .then(() => rt.ingest.cleanupStaging())
      .catch((err) => logger.warn(`清理 staging 失败（${item.name}）：${messageOf(err)}`));
    try {
      rt.watcher.start();
    } catch (err) {
      logger.warn(`启动目录监听失败（${item.name}）：${messageOf(err)}`);
    }
    return rt;
  }

  // 装完即用：首次启动把随包发布的示例知识库复制到 root（只播一次、绝不覆盖同名库、可配置关闭）。
  /** @type {{ seeded:boolean, reason:string, name?:string, path?:string }} */
  let seedResult = { seeded: false, reason: 'skipped' };
  try {
    seedResult = seedExampleKb({
      root: cfg.root,
      name: cfg.seedKb,
      assetsDir: cfg.seedDir ?? path.join(PACKAGE_DIR, 'assets', SEED_ASSET_DIR),
      enabled: cfg.seedExample,
      logger,
    });
    if (seedResult.seeded) state.seed = seedResult;
  } catch (err) {
    logger.warn(`示例库播种失败（不影响启动）：${messageOf(err)}`);
  }

  /** @type {{ name: string, path: string, title?: string, hasIndex?: boolean }[]} */
  let discovered = [];
  try {
    discovered = listKnowledgeBasesSync(cfg.root);
  } catch (err) {
    state.lastError = messageOf(err);
    logger.error(`发现知识库失败（root=${cfg.root}）：${messageOf(err)}`);
  }

  for (const item of discovered) {
    try {
      const rt = buildRuntime(item);
      runtimes.set(rt.name, rt);
      kbToRuntime.set(rt.kb, rt);
    } catch (err) {
      state.lastError = messageOf(err);
      logger.error(`知识库初始化失败（${item.name}）：${messageOf(err)}`);
    }
  }

  if (discovered.length === 0) {
    logger.warn(`root 下没有找到知识库（需要含 index.md 的子目录）：${cfg.root}；路由仍会注册，/status 会报 KB_NOT_FOUND`);
  }

  const preferred = cfg.kb;
  /** @type {string|null} */
  let defaultName = null;
  if (preferred && runtimes.has(preferred)) defaultName = preferred;
  else if (runtimes.size > 0) defaultName = [...runtimes.keys()][0] ?? null;
  if (preferred && !runtimes.has(preferred) && defaultName !== null) {
    logger.warn(`配置的知识库「${preferred}」不存在，默认使用「${defaultName}」`);
  }

  /** @param {string} [name] */
  function runtimeByName(name) {
    const key = typeof name === 'string' ? name.trim() : '';
    if (key !== '') return runtimes.get(key) ?? null;
    return defaultName === null ? null : runtimes.get(defaultName) ?? null;
  }

  /**
   * 重新扫描 root，把新出现的知识库装配起来、把已经不存在的知识库摘掉
   * （界面里新建库 / 删除库之后调用）。已有的知识库不动（避免打断正在进行的 ingest / 问答）。
   * @returns {Promise<{ name:string, title:string, hasIndex:boolean }[]>}
   */
  async function reloadKbs() {
    /** @type {{ name:string, path:string, title?:string, hasIndex?:boolean }[]} */
    let list = [];
    try {
      list = listKnowledgeBasesSync(cfg.root);
    } catch (err) {
      state.lastError = messageOf(err);
      logger.error(`重新发现知识库失败（root=${cfg.root}）：${messageOf(err)}`);
      return [];
    }
    discovered = list;
    // 反向：root 里已经没有的库（设置页「删除知识库」把它物理删掉了）要连运行时一起摘掉。
    // 不摘的话 /status 会继续返回一个不存在的库，前端重载后停在一张空图上而不是回到引导页。
    const alive = new Set(list.map((item) => item.name));
    for (const [name, rt] of [...runtimes]) {
      if (alive.has(name)) continue;
      try {
        if (typeof rt?.watcher?.stop === 'function') rt.watcher.stop();
      } catch (err) {
        logger.warn(`停止知识库监听失败（${name}）：${messageOf(err)}`);
      }
      runtimes.delete(name);
      if (rt?.kb) kbToRuntime.delete(rt.kb);
      state.modelPrefs.delete(name);
      state.prefs.delete(name);
      logger.info(`知识库已移除：${name}`);
    }
    for (const item of list) {
      if (runtimes.has(item.name)) continue;
      try {
        const rt = buildRuntime(item);
        runtimes.set(rt.name, rt);
        kbToRuntime.set(rt.kb, rt);
        logger.info(`新知识库已装配：${rt.name}`);
      } catch (err) {
        state.lastError = messageOf(err);
        logger.error(`知识库初始化失败（${item.name}）：${messageOf(err)}`);
      }
    }
    if (defaultName === null || !runtimes.has(defaultName)) {
      defaultName = runtimes.size > 0 ? [...runtimes.keys()][0] ?? null : null;
    }
    return list.map((item) => ({ name: item.name, title: item.title ?? item.name, hasIndex: Boolean(item.hasIndex) }));
  }

  /** @param {any} kb */
  function runtimeOfKb(kb) {
    if (kb && typeof kb === 'object') {
      const direct = kbToRuntime.get(kb);
      if (direct) return direct;
    }
    return runtimeByName(undefined);
  }

  function defaultRuntime() {
    return runtimeByName(undefined);
  }

  /**
   * @param {string} [name]
   * @returns {any} Kb
   */
  function getKb(name) {
    const key =
      typeof name === 'string' && name.trim() !== '' ? name.trim() : preferred ?? defaultName ?? undefined;
    const rt = runtimeByName(key);
    if (!rt) throw codedError('KB_NOT_FOUND', `知识库不存在：${key ?? '(root 下没有知识库)'}`);
    return rt.kb;
  }

  /** 能力取用：kb → runtime 的某个成员。 */
  function capability(member, label) {
    return (kb) => {
      const rt = runtimeOfKb(kb);
      if (!rt) throw codedError('KB_NOT_FOUND', '知识库不可用');
      const value = rt[member];
      if (!value) throw codedError('CONFIG_INVALID', `${label}不可用（初始化失败）`);
      return value;
    };
  }

  const getSearch = capability('search', '检索');
  const getAsk = capability('ask', '问答');
  const getIngest = capability('ingest', '导入');
  const getLifecycle = capability('lifecycle', '生命周期操作');
  const getHistory = capability('history', '历史版本');

  /** runtime / kb → 知识库根。 */
  function rootOf(kb) {
    const rt = runtimeOfKb(kb);
    if (rt) return rt.root;
    if (kb && typeof kb.root === 'string' && kb.root !== '') return kb.root;
    return cfg.root;
  }

  /** @param {any} kb */
  async function readManifest(kb) {
    try {
      const abs = path.join(rootOf(kb), '.wiki-brain', 'manifest.json');
      if (!existsSync(abs)) return { files: {} };
      const parsed = JSON.parse(await readTextFile(abs));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if (!parsed.files || typeof parsed.files !== 'object') parsed.files = {};
        return parsed;
      }
      return { files: {} };
    } catch (err) {
      logger.warn(`读取 manifest 失败，按空处理：${messageOf(err)}`);
      return { files: {} };
    }
  }

  /** @param {any} kb @param {any} result */
  async function saveLint(kb, result) {
    const abs = path.join(rootOf(kb), '.wiki-brain', 'lint.json');
    await writeFileAtomic(abs, `${JSON.stringify(result, null, 2)}\n`);
  }

  /** @param {any} kb @returns {Promise<any|null>} */
  async function loadLint(kb) {
    try {
      const abs = path.join(rootOf(kb), '.wiki-brain', 'lint.json');
      if (!existsSync(abs)) return null;
      return JSON.parse(await readTextFile(abs));
    } catch (err) {
      logger.warn(`读取 lint 结果失败：${messageOf(err)}`);
      return null;
    }
  }

  /** 诊断信息（`GET /diagnostics`）。 */
  function diagnostics() {
    const rt = defaultRuntime();
    let rootExists = false;
    try {
      rootExists = existsSync(cfg.root);
    } catch {
      rootExists = false;
    }
    /** @type {string|null} */
    let lastError = state.lastError;
    for (const item of runtimes.values()) {
      if (item.lastError) lastError = item.lastError;
    }
    return {
      version: VERSION,
      routes: ROUTES.map((route) => `${route.method} ${API_ROOT}${route.path}`),
      watcher: rt?.watcher?.status() ?? { mode: 'off', lastEventAt: null, errors: 0, skipped: 0 },
      queue: queue.status(),
      kb: rt
        ? { name: rt.name, root: rt.root, exists: rootExists }
        : { name: cfg.kb ?? null, root: cfg.root, exists: rootExists },
      lastError,
    };
  }

  // ── 4. API ─────────────────────────────────────────────────────────────
  /** @type {{ handle: (req:any) => Promise<Response> }} */
  let api;
  try {
    api = createApi({
      config: cfg,
      now,
      logger,
      getKb,
      listKbs: () =>
        [...runtimes.values()].map((rt) => {
          let title = rt.name;
          try {
            title = rt.kb.status().title ?? rt.name;
          } catch {
            title = rt.name;
          }
          return { name: rt.name, title };
        }),
      getSearch,
      getAsk,
      getIngest,
      getLifecycle,
      getHistory,
      lint,
      llm,
      queue,
      // 新建知识库之后要能立刻用，不必重启插件。
      reloadKbs,
      kbRoot: cfg.root,
      watcher: defaultRuntime()?.watcher ?? null,
      getWatcher: (kb) => runtimeOfKb(kb)?.watcher ?? null,
      getModel: (kb) => llm.selection(kb),
      // ── 模型选择（设置面板）──
      listModels: async () => {
        const service = state.llmService;
        if (!service || typeof service.listProviders !== 'function') return [];
        const providers = service.listProviders();
        const out = [];
        for (const provider of providers) {
          const id = typeof provider?.id === 'string' ? provider.id : '';
          if (!id) continue;
          let models = [];
          if (typeof service.listModels === 'function') {
            try {
              models = await service.listModels(id);
            } catch (err) {
              logger.warn(`读取 ${id} 的模型列表失败：${messageOf(err)}`);
              models = [];
            }
          }
          out.push({
            id,
            name: typeof provider?.name === 'string' && provider.name ? provider.name : id,
            models: (Array.isArray(models) ? models : []).map((model) => ({
              id: String(model?.id ?? ''),
              name: typeof model?.name === 'string' && model.name ? model.name : String(model?.id ?? ''),
              ...(typeof model?.description === 'string' ? { description: model.description } : {}),
            })).filter((model) => model.id !== ''),
          });
        }
        return out;
      },
      getPrefs: async (kb) => {
        const rt = runtimeOfKb(kb) ?? defaultRuntime();
        if (!rt) return null;
        const cached = state.prefs.get(rt.name);
        const base = cached ?? readPrefsSync(rt.root);
        // 吸附系数以运行时为准（POST /settings 会同时写盘 + setCohesion），保证 GET 拿到的是
        // 真正在用的值，而不是「存了但没生效」的值。
        const cohesion = typeof rt.kb?.cohesion === 'function' ? rt.kb.cohesion() : readCohesionSync(rt.root);
        return { ...base, cohesion };
      },
      savePrefs: async (kb, patch) => {
        const rt = runtimeOfKb(kb) ?? defaultRuntime();
        if (!rt) throw Object.assign(new Error('没有可用的知识库'), { code: 'KB_NOT_FOUND' });
        const next = patch && typeof patch === 'object' ? patch : {};
        // 系数单独一份文件（见文件头的 COHESION_REL 注释）；写成功后立刻应用到运行时，
        // 这样调用方随后的 reindex 就一定用新值。
        if (next.cohesion !== undefined) {
          const value = await writeCohesion(rt.root, next.cohesion);
          if (typeof rt.kb?.setCohesion === 'function') rt.kb.setCohesion(value);
        }
        // 记忆轮数仍走 prefs.js（它的形状与校验不变）；只改系数时不碰 settings.json。
        let saved = state.prefs.get(rt.name) ?? readPrefsSync(rt.root);
        if (next.historyRounds !== undefined) {
          saved = await writePrefs(rt.root, { historyRounds: next.historyRounds });
          state.prefs.set(rt.name, saved);
        }
        const cohesion = typeof rt.kb?.cohesion === 'function' ? rt.kb.cohesion() : readCohesionSync(rt.root);
        return { ...saved, cohesion };
      },
      saveModelPref: async (kb, pref) => {
        const rt = runtimeOfKb(kb) ?? defaultRuntime();
        if (!rt) throw Object.assign(new Error('没有可用的知识库'), { code: 'KB_NOT_FOUND' });
        const saved = await writeModelPref(rt.root, pref);
        if (saved) state.modelPrefs.set(rt.name, saved);
        else state.modelPrefs.delete(rt.name);
        return saved;
      },
      readManifest,
      saveLint,
      loadLint,
      diagnostics,
    });
  } catch (err) {
    // createApi 是纯函数、正常不会抛；抛了就降级成"接口不可用"，但仍注册静态与工具。
    state.lastError = messageOf(err);
    logger.error(`创建 API 处理器失败：${messageOf(err)}`);
    api = {
      handle: async () =>
        new Response(JSON.stringify({ ok: false, error: { code: 'CONFIG_INVALID', message: '知识库接口未初始化' } }), {
          status: 500,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        }),
    };
  }

  /** 宿主的 WHATWG `Request` → 约定 §5.18 的 `{ method, url, headers, body }`。 */
  async function adapt(request) {
    const method = String(request?.method ?? 'GET').toUpperCase();
    /** @type {string|undefined} */
    let body;
    if (method === 'POST') {
      try {
        body = (await request.text()) || undefined;
      } catch (err) {
        logger.warn(`读取请求体失败：${messageOf(err)}`);
      }
    }
    /** @type {Record<string, string>} */
    let headers = {};
    try {
      headers = Object.fromEntries(request.headers.entries());
    } catch {
      headers = {};
    }
    return api.handle({ method, url: request.url, headers, body, signal: request.signal });
  }

  // ── 5. `/api/wiki-brain/...` 路由 ──────────────────────────────────────
  // 宿主的 connection.fetch.register 以 **path** 为唯一键（同一路径第二次注册会抛
  // "already registered"），所以同一路径的多个方法要合并成一条路由的 methods 数组。
  try {
    ctx.inject(['connection'], (connCtx) => {
      /** @type {Map<string, string[]>} */
      const byPath = new Map();
      for (const route of ROUTES) {
        const methods = byPath.get(route.path) ?? [];
        if (!methods.includes(route.method)) methods.push(route.method);
        byPath.set(route.path, methods);
      }
      for (const [routePath, methods] of byPath) {
        const fetchRoute = {
          path: `${API_ROOT}${routePath}`,
          methods,
          requestBody: 'buffered',
          fetch: (request) => adapt(request),
        };
        try {
          connCtx.effect(() => connCtx.connection.fetch.register(fetchRoute), `wiki-brain: ${fetchRoute.path}`);
          logger.info(`/api 路由已注册 ${fetchRoute.path} [${methods.join(', ')}]`);
        } catch (err) {
          // register() 是同步抛错；漏了 /api 前缀时这里能立刻看见（笔记 1.3）。
          state.lastError = messageOf(err);
          logger.error(`/api 路由注册失败 ${fetchRoute.path}：${messageOf(err)}`);
        }
      }
    });
  } catch (err) {
    state.lastError = messageOf(err);
    logger.error(`无法注入 connection，/api 路由未注册：${messageOf(err)}`);
  }

  // ── 6. `/wiki-brain` 静态前缀 ──────────────────────────────────────────
  try {
    ctx.inject(['webServer'], (webCtx) => {
      try {
        const handler = createStaticHandler({ webDir: WEB_DIR, prefix: STATIC_PREFIX, logger });
        webCtx.effect(
          () => webCtx.webServer.register({ kind: 'prefix', path: STATIC_PREFIX, handler }),
          'wiki-brain: static prefix',
        );
        logger.info(`静态路由已注册 ${STATIC_PREFIX} → ${WEB_DIR}`);
      } catch (err) {
        state.lastError = messageOf(err);
        logger.error(`静态路由注册失败 ${STATIC_PREFIX}：${messageOf(err)}`);
      }
    });
  } catch (err) {
    state.lastError = messageOf(err);
    logger.error(`无法注入 webServer，静态路由未注册：${messageOf(err)}`);
  }

  // ── 7. Agent 工具 ──────────────────────────────────────────────────────
  try {
    ctx.inject(['tools'], (toolCtx) => {
      try {
        toolCtx.effect(
          () =>
            registerTools({
              ctx: toolCtx,
              getKb,
              getSearch,
              getAsk,
              getIngest,
              lint,
              llm,
              queue,
              // 启动时可能还没有知识库（干净安装），所以按调用时刻解析，别在装配时把 null 定死。
              watcher: { status: () => defaultRuntime()?.watcher?.status?.() ?? { mode: 'off', lastEventAt: null } },
              getModel: () => llm.selection(),
              config: cfg,
              logger,
            }),
          'wiki-brain: tools',
        );
      } catch (err) {
        state.lastError = messageOf(err);
        logger.error(`注册 Agent 工具失败：${messageOf(err)}`);
      }
    });
  } catch (err) {
    state.lastError = messageOf(err);
    logger.error(`无法注入 tools：${messageOf(err)}`);
  }

  // ── 8. 卸载：停 watcher、关检索库 ──────────────────────────────────────
  // Cordis 4 没有 'dispose' 事件，卸载钩子是 ctx.effect 的清理函数（笔记 6.2）。
  try {
    ctx.effect(
      () => () => {
        for (const rt of runtimes.values()) {
          try {
            rt.watcher?.stop?.();
          } catch (err) {
            logger.warn(`停止目录监听失败（${rt.name}）：${messageOf(err)}`);
          }
          try {
            rt.search?.close?.();
          } catch (err) {
            logger.warn(`关闭检索库失败（${rt.name}）：${messageOf(err)}`);
          }
        }
        modelChannel.dispose();
        logger.info('已卸载：目录监听已停止、检索库已关闭');
      },
      'wiki-brain: dispose',
    );
  } catch (err) {
    logger.warn(`注册卸载钩子失败：${messageOf(err)}`);
  }
}
