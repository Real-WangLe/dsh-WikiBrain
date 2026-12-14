// `/api/wiki-brain/...` 的纯处理函数（约定 §5.18 / §6）。
//
// 设计约束（硬性）：
// - 纯函数：宿主对象（kb / search / ask / ingest / lint / lifecycle / queue …）全部由 deps 注入，
//   本文件不静态 import 任何 `@deepseek-ai/*`，也不 import kb.js / search.js / ask.js / ingest.js /
//   lint.js / lifecycle.js（只用注入的 deps）。可导入的只有**无宿主状态的纯模块**：
//   fsx / wiki / config / kbadmin / ask-sessions。
// - 入参是 `{ method, url, headers, body }`，返回值是 WHATWG `Response`。
// - 不直接 `console.*`：错误一律记到注入的 logger。
import fs from 'node:fs/promises';
import path from 'node:path';

import { computeContentHash, computeTrust, pageIdFromPath } from './wiki.js';
import { createKnowledgeBase, deleteKnowledgeBase, importRawFiles } from './kbadmin.js';
import { listKnowledgeBases } from './config.js';
import { listFilesRecursive, pathExists, resolveInRoot, toPosix } from './fsx.js';
import {
  deleteAskSession,
  getAskSession,
  listAskSessions,
  upsertAskSession,
} from './ask-sessions.js';

const API_PREFIX = '/api/wiki-brain';
const BASE_URL = 'http://dsh.invalid';

/** @type {Record<string, string>} */
const IMAGE_CONTENT_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache',
  connection: 'keep-alive',
};

// `GET /raw/file` 的文本预览白名单：命中的按 UTF-8 返回正文，其余一律 binary。
const TEXT_PREVIEW_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.csv',
  '.json',
  '.log',
  '.yaml',
  '.yml',
  '.html',
  '.htm',
]);

/** 单次文本预览上限：再大就只给前面这一截（界面里标「已截断」）。 */
const RAW_FILE_TEXT_LIMIT = 256 * 1024;

/** 类型吸附系数的合法区间与默认值（设置页滑杆 0–4，步长 0.5；后端只校验范围）。 */
const COHESION_MIN = 0;
const COHESION_MAX = 4;
const COHESION_DEFAULT = 1.5;
const COHESION_STEP = 0.5;

/**
 * 吸附系数归一：只接受有限数字 / 数字字符串，夹到 0–4；其余返回 null。
 * @param {unknown} value
 * @returns {number|null}
 */
function normalizeCohesion(value) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.min(COHESION_MAX, Math.max(COHESION_MIN, n));
}

/**
 * 严格解析（写接口用）：只接受 0–4 之间的有限数字 / 数字字符串，越界也不夹，一律 null。
 * @param {unknown} value
 * @returns {number|null}
 */
function parseCohesion(value) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < COHESION_MIN || n > COHESION_MAX) return null;
  return n;
}

const NOOP_LOGGER = { info() {}, warn() {}, error() {} };

/**
 * 构造带错误码的 Error。
 * @param {string} code
 * @param {string} message
 * @param {Record<string, unknown>} [extra]
 * @returns {Error & { code: string }}
 */
function apiError(code, message, extra) {
  const err = /** @type {Error & { code: string }} */ (new Error(message));
  err.code = code;
  if (extra) Object.assign(err, extra);
  return err;
}

/**
 * 错误码 → HTTP 状态（开发任务 / 约定 §6 的映射表）。
 * @param {string} code
 * @returns {number}
 */
function statusForCode(code) {
  switch (code) {
    case 'WIKI_NOT_FOUND':
    case 'KB_NOT_FOUND':
    case 'NOT_FOUND':
      return 404;
    case 'WIKI_BAD_PATH':
    case 'INGEST_INVALID_PATH':
      return 403;
    case 'PARSE_TOO_LARGE':
      return 413;
    case 'BAD_REQUEST':
    case 'BAD_JSON':
    case 'WIKI_INVALID_PAGE':
      return 400;
    case 'LLM_TIMEOUT':
      return 504;
    case 'LLM_RETRYABLE':
    case 'LLM_FATAL':
    case 'LLM_BAD_JSON':
      return 502;
    case 'QUEUE_BUSY':
    case 'WIKI_EXISTS':
      return 409;
    case 'METHOD_NOT_ALLOWED':
      return 405;
    default:
      return code.startsWith('PARSE_') ? 400 : 500;
  }
}

/** @param {unknown} err @returns {string} */
function messageOf(err) {
  if (err instanceof Error && typeof err.message === 'string' && err.message !== '') return err.message;
  if (typeof err === 'string' && err !== '') return err;
  return '服务器内部错误';
}

/** @param {string} code @param {any} err @returns {boolean} */
function isRetryable(code, err) {
  if (err && err.retryable === false) return false;
  if (err && err.retryable === true) return true;
  return code === 'LLM_TIMEOUT' || code === 'LLM_RETRYABLE';
}

/**
 * 统一错误描述（不含堆栈）。
 * @param {any} err
 */
function describeError(err) {
  const code = typeof err?.code === 'string' && err.code !== '' ? err.code : 'INTERNAL';
  return { code, message: messageOf(err), retryable: isRetryable(code, err) };
}

/**
 * JSON 响应。
 * @param {number} status
 * @param {unknown} payload
 * @param {Record<string, string>} [headers]
 */
function jsonResponse(status, payload, headers) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...(headers ?? {}) },
  });
}

/**
 * `{ ok: true, ... }` 成功响应。
 * @param {Record<string, unknown>} [payload]
 */
function okResponse(payload) {
  return jsonResponse(200, { ok: true, ...(payload ?? {}) });
}

/**
 * 请求体解析：字符串 → JSON.parse；对象 → 直接用；空 → {}。
 * @param {{ body?: unknown }} req
 * @returns {Promise<Record<string, any>>}
 */
async function readJsonBody(req) {
  const raw = req?.body;
  if (raw === undefined || raw === null) return {};
  if (typeof raw === 'string') {
    if (raw.trim() === '') return {};
    try {
      const value = JSON.parse(raw);
      return value ?? {};
    } catch {
      throw apiError('BAD_JSON', '请求体不是合法 JSON');
    }
  }
  if (typeof raw === 'object') return /** @type {Record<string, any>} */ (raw);
  throw apiError('BAD_JSON', '请求体必须是 JSON 对象');
}

/** @param {URLSearchParams} params @param {string} name @returns {string} */
function stringParam(params, name) {
  return (params.get(name) ?? '').trim();
}

/** @param {unknown} value @param {string} name @returns {string} */
function requireString(value, name) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') throw apiError('BAD_REQUEST', `缺少 ${name} 参数`);
  return text;
}

/** @param {number} ms */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 本地时区 RFC 3339（秒精度，与 bundle / lint 的时间戳风格一致）。
 * @param {Date} date
 */
function rfc3339(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** @param {any} payload */
function omitBasis(payload) {
  const answer = payload && typeof payload === 'object' ? { ...payload } : {};
  delete answer.basis;
  return answer;
}

/**
 * SSE 响应：runner 拿到写入器，负责发帧；流结束统一 close。
 * @param {(stream: { write(event: string, data: unknown): boolean,
 *                   markFinal(): void, isFinal(): boolean }) => Promise<void>} runner
 * @param {{ signal?: AbortSignal }} [opts]
 */
function sseResponse(runner, { signal } = {}) {
  const encoder = new TextEncoder();
  let closed = false;
  const body = new ReadableStream({
    start(controller) {
      /** @type {{ final: boolean }} */
      const state = { final: false };
      const stream = {
        isFinal: () => state.final,
        markFinal: () => {
          state.final = true;
        },
        /** @param {string} event @param {unknown} data */
        write(event, data) {
          if (closed) return false;
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data ?? null)}\n\n`));
            return true;
          } catch {
            closed = true;
            return false;
          }
        },
      };
      Promise.resolve(runner(stream))
        .catch(() => {
          /* runner 自己负责把错误写成 error 帧 */
        })
        .finally(() => {
          if (closed) return;
          closed = true;
          try {
            controller.close();
          } catch {
            /* 已经关闭 */
          }
        });
    },
    cancel() {
      closed = true;
      if (signal && typeof signal.abort === 'function') signal.abort();
    },
  });
  return new Response(body, { status: 200, headers: SSE_HEADERS });
}

/**
 * 把请求的取消信号接到一个内部 AbortController（SSE 断开时也 abort）。
 * @param {{ signal?: unknown }} req
 */
function makeAbort(req) {
  const controller = new AbortController();
  const incoming = /** @type {any} */ (req?.signal);
  if (incoming && typeof incoming.addEventListener === 'function') {
    if (incoming.aborted) controller.abort();
    else incoming.addEventListener('abort', () => controller.abort(), { once: true });
  }
  return { signal: controller.signal, abort: () => controller.abort() };
}

/** @param {any} err */
function frameError(err) {
  const { code, message, retryable } = describeError(err);
  const stack = typeof /** @type {any} */ (err)?.stack === 'string'
    ? /** @type {any} */ (err).stack.split('\n').slice(0, 10).join('\n')
    : typeof /** @type {any} */ (err)?.details?.stack === 'string'
      ? String(/** @type {any} */ (err).details.stack).split('\n').slice(0, 10).join('\n')
      : '';
  // 写页失败时真正的校验错误清单在 `err.details.errors`（ingest 的 aborted 会带上），
  // 这里一并透传，界面「复制结果」才能看到到底是哪条校验没过。
  const details = /** @type {any} */ (err)?.details;
  /** @type {{ pageId?: string, errors?: unknown[] }} */
  const extra = {};
  if (details && typeof details === 'object') {
    if (typeof details.id === 'string' && details.id !== '') extra.pageId = details.id;
    if (Array.isArray(details.errors)) {
      extra.errors = details.errors.slice(0, 50).map((item) => ({
        code: String(/** @type {any} */ (item)?.code ?? ''),
        message: String(/** @type {any} */ (item)?.message ?? item),
      }));
    }
  }
  return { message, code, retryable, ...(stack ? { stack } : {}), ...extra };
}

/**
 * 搜索 limit：默认 config.searchLimit ?? 8，夹到 1–50。
 * @param {URL} url
 * @param {any} config
 */
function searchLimit(url, config) {
  const fallback = Number.isFinite(config?.searchLimit) ? Number(config.searchLimit) : 8;
  const parsed = Number.parseInt(url.searchParams.get('limit') ?? '', 10);
  const base = Number.isFinite(parsed) ? parsed : fallback;
  return Math.min(Math.max(1, base), 50);
}

/**
 * 页面来源是否可达：`/raw/` 开头的查磁盘，其余 `.md` 查 bundle 页面表。
 * @param {any} kb
 * @param {Map<string, any>|null} byId
 * @param {unknown} resource
 * @returns {Promise<boolean>}
 */
async function sourceExists(kb, byId, resource) {
  if (typeof resource !== 'string' || resource.trim() === '') return false;
  const clean = resource.replace(/^\/+/, '');
  if (clean.startsWith('raw/')) {
    try {
      return await pathExists(resolveInRoot(kb.root, clean));
    } catch {
      return false;
    }
  }
  if (/\.md$/i.test(clean)) return Boolean(byId && byId.has(pageIdFromPath(clean)));
  return false;
}

/** @param {any} kb */
function safeBundle(kb) {
  try {
    return typeof kb?.bundle === 'function' ? kb.bundle() : null;
  } catch {
    return null;
  }
}

/**
 * 末尾被截断的 UTF-8 多字节序列不该解码成乱码：砍到最后一个完整字符。
 * @param {Buffer} buf
 * @returns {number} 可安全解码的字节长度
 */
function completeUtf8Length(buf) {
  const end = buf.length;
  for (let back = 1; back <= 3 && back <= end; back += 1) {
    const byte = buf[end - back];
    if ((byte & 0xc0) !== 0x80) {
      // 找到字符起始字节：按首字节判断这个字符总共几个字节，不够就退掉这半截。
      const need = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
      return need > back ? end - back : end;
    }
  }
  return end;
}

/**
 * 只读文件头部（≤ RAW_FILE_TEXT_LIMIT），返回 UTF-8 文本与是否被截断。
 * @param {string} abs
 * @param {number} size
 */
async function readTextHead(abs, size) {
  const usable = Math.min(Math.max(size, 0), RAW_FILE_TEXT_LIMIT);
  const handle = await fs.open(abs, 'r');
  try {
    const buf = Buffer.alloc(usable);
    let filled = 0;
    while (filled < usable) {
      const { bytesRead } = await handle.read(buf, filled, usable - filled, filled);
      if (bytesRead <= 0) break;
      filled += bytesRead;
    }
    const head = buf.subarray(0, completeUtf8Length(buf.subarray(0, filled)));
    return { text: head.toString('utf8'), truncated: size > RAW_FILE_TEXT_LIMIT };
  } finally {
    await handle.close();
  }
}

/**
 * 创建 API 处理器。
 * @param {{
 *   config?: any,
 *   getKb?: (name?: string) => any,
 *   listKbs?: () => {name:string, title:string}[],
 *   getSearch?: (kb:any) => any,
 *   getAsk?: (kb:any) => any,
 *   getIngest?: (kb:any) => any,
 *   getLifecycle?: (kb:any) => any,
 *   getHistory?: (kb:any) => any,
 *   lint?: any,
 *   llm?: any,
 *   queue?: any,
 *   watcher?: any,
 *   getModel?: () => {provider:string, model:string}|null,
 *   readManifest?: (kb:any) => Promise<any>,
 *   saveLint?: (kb:any, result:any) => Promise<void>,
 *   loadLint?: (kb:any) => Promise<any>,
 *   diagnostics?: () => any,
 *   logger?: {info?:Function, warn?:Function, error?:Function},
 *   now?: () => Date
 * }} [deps]
 */
export function createApi(deps = {}) {
  const log = deps.logger ?? NOOP_LOGGER;
  const nowFn = typeof deps.now === 'function' ? deps.now : () => new Date();
  const config = deps.config ?? {};

  /**
   * 知识库名：URL 的 `?kb=` → POST body 的 `kb` → `config.kb`。
   * @param {{ url: URL, body?: any }} ctx
   */
  function kbNameFrom(ctx) {
    const fromQuery = ctx.url.searchParams.get('kb');
    const fromBody = typeof ctx.body?.kb === 'string' ? ctx.body.kb.trim() : '';
    return fromQuery || fromBody || config.kb || undefined;
  }

  /**
   * 取 kb（缺失时按 KB_NOT_FOUND；允许 getKb 返回 Promise）。
   * @param {{ url: URL, body?: any }} ctx
   */
  /**
   * 取当前请求对应的知识库名：kb 对象本身没有 name 字段（只有 status().name）。
   * @param {any} kb
   * @param {any} ctx
   * @returns {string|undefined}
   */
  function kbNameOf(kb, ctx) {
    try {
      const name = kb && typeof kb.status === 'function' ? kb.status()?.name : '';
      if (typeof name === 'string' && name !== '') return name;
    } catch {
      /* 忽略：退回查询参数 */
    }
    const fromQuery = ctx?.url?.searchParams?.get?.('kb');
    return typeof fromQuery === 'string' && fromQuery !== '' ? fromQuery : undefined;
  }

  async function requireKb(ctx) {
    if (typeof deps.getKb !== 'function') throw apiError('CONFIG_INVALID', '缺少 getKb 依赖');
    const value = deps.getKb(kbNameFrom(ctx));
    const kb = value && typeof value.then === 'function' ? await value : value;
    if (!kb || typeof kb !== 'object') throw apiError('KB_NOT_FOUND', '知识库不可用');
    return kb;
  }

  /**
   * 取某 kb 的能力对象（getSearch / getAsk / …）。
   * @param {any} kb
   * @param {string} depName
   */
  function clientOf(kb, depName) {
    const factory = /** @type {any} */ (deps)[depName];
    if (typeof factory !== 'function') throw apiError('CONFIG_INVALID', `缺少 ${depName} 依赖`);
    const client = factory(kb);
    if (!client || typeof client !== 'object') {
      throw apiError('CONFIG_INVALID', `${depName} 未返回可用对象`);
    }
    return client;
  }

  /** @param {any} kb @returns {Promise<Record<string, number>>} */
  async function deriveCounts(kb) {
    try {
      const stats = safeBundle(kb)?.stats;
      if (stats && typeof stats === 'object') {
        return {
          pages: stats.pages ?? 0,
          edges: stats.edges ?? 0,
          sources: stats.sources ?? 0,
          verified: stats.verified ?? 0,
          unverified: stats.unverified ?? 0,
          stale: stats.stale ?? 0,
          conflicts: stats.conflicts ?? 0,
          hashMismatch: stats.hashMismatch ?? 0,
        };
      }
    } catch {
      /* 忽略：状态接口降级为 0 */
    }
    return { pages: 0, edges: 0, sources: 0, verified: 0, unverified: 0, stale: 0, conflicts: 0, hashMismatch: 0 };
  }

  // ───────────────────────── 路由处理 ─────────────────────────

  /** GET /status */
  async function handleStatus(ctx) {
    const kb = await requireKb(ctx);
    const status = (typeof kb.status === 'function' ? kb.status() : null) ?? {};
    const counts = status.counts ?? (await deriveCounts(kb));
    const scale = status.scale ?? { pages: counts.pages ?? 0, limit: 500, warning: (counts.pages ?? 0) > 500 };

    // 干净安装时知识库是后建的：按当前 kb 现取 watcher，不要在装配时把 null 定死。
    const watcherLike = typeof deps.getWatcher === 'function' ? deps.getWatcher(kb) : deps.watcher;
    const rawWatcher = watcherLike && typeof watcherLike.status === 'function' ? watcherLike.status() : null;
    const watcher = {
      mode: rawWatcher?.mode ?? 'off',
      lastEventAt: rawWatcher?.lastEventAt ?? null,
    };

    const queueStatus = deps.queue && typeof deps.queue.status === 'function' ? deps.queue.status() ?? {} : {};
    const queue = {
      busy: queueStatus.busy === true,
      pending: Number(queueStatus.pending) || 0,
      running: queueStatus.running ?? null,
    };
    const modelName = kbNameOf(kb, ctx);
    const model = typeof deps.getModel === 'function' ? deps.getModel(modelName) ?? null : null;
    const kbList = typeof deps.listKbs === 'function' ? deps.listKbs() ?? [] : [];

    /** @type {string[]} */
    const notices = [];
    if (scale?.warning) {
      notices.push(`页面数 ${scale.pages} 超过建议上限 ${scale.limit}，星图与检索可能变慢`);
    }
    if (watcher.mode !== 'ok' && watcher.mode !== 'off') {
      notices.push('目录监听已降级为轮询，文件变更最多延迟数秒');
    }
    if (queue.busy) notices.push(`写入队列忙${queue.running ? `：${queue.running}` : ''}`);

    return okResponse({
      kb: {
        name: status.name ?? kb.name ?? '',
        root: status.root ?? kb.root ?? '',
        title: status.title ?? kb.title ?? '',
      },
      counts,
      scale,
      watcher,
      queue,
      model,
      kbList,
      notices,
    });
  }

  /** GET /models —— 列出宿主已配置的所有渠道与模型（设置面板用）。 */
  async function handleModels(ctx) {
    const kb = await requireKb(ctx).catch(() => null);
    const providers = typeof deps.listModels === 'function' ? await deps.listModels() : [];
    const current = typeof deps.getModel === 'function' ? deps.getModel(kbNameOf(kb, ctx)) ?? null : null;
    return okResponse({
      current,
      providers: Array.isArray(providers) ? providers : [],
    });
  }

  /** POST /model —— 指定本知识库用哪个模型（`{ reset:true }` 恢复跟随 DSH 默认）。 */
  async function handleSetModel(ctx) {
    const kb = await requireKb(ctx);
    const name = kbNameOf(kb, ctx);
    const body = ctx.body ?? {};
    if (typeof deps.saveModelPref !== 'function') throw apiError('CONFIG_INVALID', '当前装配不支持保存模型偏好');
    if (body?.reset === true) {
      await deps.saveModelPref(name, null);
      return okResponse({ ok: true, current: typeof deps.getModel === 'function' ? deps.getModel(name) ?? null : null });
    }
    const provider = typeof body?.provider === 'string' ? body.provider.trim() : '';
    const model = typeof body?.model === 'string' ? body.model.trim() : '';
    if (provider === '' || model === '') throw apiError('BAD_REQUEST', 'provider 与 model 都不能为空');
    // 只接受宿主真的认识的路由，避免把拼错的名字写进偏好。
    if (typeof deps.listModels === 'function') {
      const providers = await deps.listModels();
      const hit = (Array.isArray(providers) ? providers : []).find((item) => item?.id === provider);
      const known = Array.isArray(hit?.models) && hit.models.some((item) => item?.id === model);
      if (!hit) throw apiError('BAD_REQUEST', `未知的渠道：${provider}`);
      if (!known) throw apiError('BAD_REQUEST', `渠道 ${provider} 没有模型 ${model}`);
    }
    const saved = await deps.saveModelPref(name, { provider, model });
    return okResponse({ ok: true, current: saved ?? null });
  }

  /** 当前生效的类型吸附系数：运行时优先，其次偏好，最后默认值。 */
  function cohesionOf(kb, prefs) {
    const fromKb = typeof kb?.cohesion === 'function' ? kb.cohesion() : null;
    const normalized = normalizeCohesion(fromKb);
    if (normalized !== null) return normalized;
    const fromPrefs = normalizeCohesion(prefs?.cohesion);
    return fromPrefs === null ? COHESION_DEFAULT : fromPrefs;
  }

  /** GET /settings —— 本知识库的本地偏好（记忆轮数 + 类型吸附系数）。 */
  async function handleGetSettings(ctx) {
    const kb = await requireKb(ctx);
    const name = kbNameOf(kb, ctx);
    const prefs = typeof deps.getPrefs === 'function' ? await deps.getPrefs(name) : null;
    const historyRounds =
      typeof prefs?.historyRounds === 'number' && prefs.historyRounds > 0 ? prefs.historyRounds : 16;
    return okResponse({
      historyRounds,
      cohesion: cohesionOf(kb, prefs),
      defaults: { historyRounds: 16, cohesion: COHESION_DEFAULT },
      // `range` 是「类型吸附系数」滑杆的范围（约定 §6；记忆轮数的范围见 historyRange）。
      range: { min: COHESION_MIN, max: COHESION_MAX, step: COHESION_STEP },
      historyRange: { min: 8, max: 64 },
    });
  }

  /**
   * POST /settings —— 改记忆轮数（8–64）和/或类型吸附系数（0–4）。
   *
   * 吸附系数是**每库持久偏好**：先校验范围（越界 400），再 `savePrefs`（写盘 + 应用运行时），
   * 然后**必须跑一次全量重排**（换系数后旧坐标不再成立），返回本次布局耗时。
   */
  async function handleSetSettings(ctx) {
    const kb = await requireKb(ctx);
    const name = kbNameOf(kb, ctx);
    if (typeof deps.savePrefs !== 'function') throw apiError('CONFIG_INVALID', '当前装配不支持保存偏好');
    const body = ctx.body ?? {};
    const wantsRounds = body.historyRounds !== undefined;
    const wantsCohesion = body.cohesion !== undefined;
    if (!wantsRounds && !wantsCohesion) {
      throw apiError('BAD_REQUEST', '没有要修改的字段（支持 historyRounds / cohesion）');
    }

    /** @type {{ historyRounds?: unknown, cohesion?: number }} */
    const patch = {};
    if (wantsRounds) patch.historyRounds = body.historyRounds;
    if (wantsCohesion) {
      const normalized = parseCohesion(body.cohesion);
      if (normalized === null) {
        throw apiError(
          'BAD_REQUEST',
          `吸附系数必须是 ${COHESION_MIN}–${COHESION_MAX} 之间的数字（收到 ${JSON.stringify(body.cohesion)}）`,
        );
      }
      patch.cohesion = normalized;
    }

    const saved = await deps.savePrefs(name, patch);
    const cohesion = cohesionOf(kb, saved);

    if (!wantsCohesion) {
      return okResponse({ historyRounds: saved?.historyRounds, cohesion });
    }

    if (typeof kb.setCohesion !== 'function') throw apiError('CONFIG_INVALID', '知识库缺少 setCohesion');
    if (!deps.queue || typeof deps.queue.run !== 'function') throw apiError('CONFIG_INVALID', '缺少 queue 依赖');
    if (typeof kb.reindex !== 'function') throw apiError('CONFIG_INVALID', '知识库缺少 reindex');
    kb.setCohesion(patch.cohesion);
    const startedAt = Date.now();
    const graph = await deps.queue.run(async () => kb.reindex({ layout: 'full' }), { label: 'reindex' });
    const stats = graph?.stats ?? {};
    return okResponse({
      cohesion: cohesionOf(kb, saved),
      pages: Number(stats.pages) || 0,
      edges: Number(stats.edges) || 0,
      layoutMs: Date.now() - startedAt,
      ...(wantsRounds ? { historyRounds: saved?.historyRounds } : {}),
    });
  }

  /** GET /graph */
  async function handleGraph(ctx) {
    const kb = await requireKb(ctx);
    let graph = typeof kb.graph === 'function' ? kb.graph() : null;
    if (!graph) {
      await kb.load();
      graph = typeof kb.graph === 'function' ? kb.graph() : null;
    }
    if (!graph) throw apiError('INTERNAL', '图谱尚未生成');
    return okResponse({ ...graph });
  }

  /** GET /page */
  async function handlePage(ctx) {
    const id = requireString(ctx.url.searchParams.get('id'), 'id');
    const kb = await requireKb(ctx);
    const page = typeof kb.page === 'function' ? kb.page(id) : null;
    if (!page) throw apiError('WIKI_NOT_FOUND', `页面不存在：${id}`);

    const bundle = safeBundle(kb);
    const byId = bundle?.byId instanceof Map ? bundle.byId : null;

    const links = (Array.isArray(page.links) ? page.links : []).map((link) => ({
      text: link?.text ?? '',
      target: link?.target ?? null,
      exists: link?.target != null && Boolean(byId?.has(link.target)),
    }));

    /** @type {{id:string, title:string, type:string, lamp:string}[]} */
    const backlinks = [];
    const seenSource = new Set();
    for (const edge of Array.isArray(bundle?.edges) ? bundle.edges : []) {
      if (!edge || edge.target !== page.id || seenSource.has(edge.source)) continue;
      seenSource.add(edge.source);
      const from = byId?.get(edge.source);
      if (!from) continue;
      backlinks.push({
        id: from.id,
        title: from.title ?? '',
        type: from.type ?? '',
        lamp: from.trust?.lamp ?? '',
      });
    }

    /** @type {{id:string, resource:string, title:string, exists:boolean}[]} */
    const sources = [];
    for (const source of Array.isArray(page.sources) ? page.sources : []) {
      sources.push({
        id: source?.id ?? '',
        resource: source?.resource ?? '',
        title: source?.title ?? '',
        exists: await sourceExists(kb, byId, source?.resource),
      });
    }

    const actual = computeContentHash(page.body ?? '');
    const recorded = page.contentHash ?? null;

    let historyCount = 0;
    try {
      const history = typeof deps.getHistory === 'function' ? deps.getHistory(kb) : null;
      if (history && typeof history.list === 'function') {
        const versions = await history.list(id);
        historyCount = Array.isArray(versions) ? versions.length : 0;
      }
    } catch {
      historyCount = 0;
    }

    return okResponse({
      page: {
        id: page.id,
        path: page.path ?? '',
        type: page.type ?? '',
        title: page.title ?? '',
        description: page.description ?? '',
        tags: Array.isArray(page.tags) ? page.tags : [],
        status: page.status ?? null,
        staleAfter: page.staleAfter ?? null,
        frontmatter: page.frontmatter ?? {},
        body: page.body ?? '',
        links,
        backlinks,
        sources,
        footnotes: page.footnotes ?? {},
        trust: page.trust ?? computeTrust(page, { now: ctx.now }),
        conflicts: Array.isArray(page.conflicts) ? page.conflicts : [],
        generated: Array.isArray(page.generated) ? page.generated : [],
        verified: Array.isArray(page.verified) ? page.verified : [],
        hash: { recorded, actual, matches: recorded !== null && recorded === actual },
        historyCount,
      },
    });
  }

  /** GET /page/history */
  async function handlePageHistory(ctx) {
    const id = requireString(ctx.url.searchParams.get('id'), 'id');
    const at = stringParam(ctx.url.searchParams, 'at');
    const kb = await requireKb(ctx);
    const history = clientOf(kb, 'getHistory');
    if (at === '') {
      const versions = typeof history.list === 'function' ? await history.list(id) : [];
      return okResponse({ id, versions: Array.isArray(versions) ? versions : [] });
    }
    if (typeof history.read !== 'function') throw apiError('CONFIG_INVALID', '历史模块缺少 read');
    const raw = await history.read(id, at);
    return okResponse({ id, at, raw });
  }

  /** GET /asset */
  async function handleAsset(ctx) {
    const rel = requireString(ctx.url.searchParams.get('path'), 'path');
    const kb = await requireKb(ctx);
    // 先做路径安全（越界 403），再看扩展名（非图片 400）。
    const abs = resolveInRoot(kb.root, rel);
    const ext = path.extname(rel).toLowerCase();
    const contentType = IMAGE_CONTENT_TYPES[ext];
    if (!contentType) throw apiError('BAD_REQUEST', `不支持的资源类型：${ext || '(无扩展名)'}`);
    let bytes;
    try {
      bytes = await fs.readFile(abs);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
        throw apiError('WIKI_NOT_FOUND', `资源不存在：${rel}`);
      }
      throw err;
    }
    return new Response(bytes, {
      status: 200,
      headers: { 'content-type': contentType, 'cache-control': 'no-cache' },
    });
  }

  /** GET /search */
  async function handleSearch(ctx) {
    const q = (ctx.url.searchParams.get('q') ?? '').trim();
    const kb = await requireKb(ctx);
    if (q === '') return okResponse({ q: '', keywords: [], hits: [] });
    const limit = searchLimit(ctx.url, config);
    const search = clientOf(kb, 'getSearch');
    if (typeof search.query !== 'function') throw apiError('CONFIG_INVALID', '检索模块缺少 query');
    const rawHits = await search.query(q, { limit });
    const bundle = safeBundle(kb);
    const byId = bundle?.byId instanceof Map ? bundle.byId : null;
    const hits = (Array.isArray(rawHits) ? rawHits : []).map((hit) => {
      const page = (typeof kb.page === 'function' ? kb.page(hit?.pageId) : null) ?? byId?.get(hit?.pageId) ?? null;
      return {
        pageId: hit?.pageId ?? '',
        title: page?.title ?? '',
        type: page?.type ?? '',
        lamp: page?.trust?.lamp ?? '',
        label: page?.trust?.label ?? '',
        anchor: hit?.anchor ?? '',
        sectionTitle: hit?.sectionTitle ?? '',
        snippet: hit?.snippet ?? '',
        score: Number.isFinite(Number(hit?.score)) ? Number(hit.score) : 0,
      };
    });
    return okResponse({ q, keywords: [], hits });
  }

  /** POST /ask */
  async function handleAsk(ctx) {
    const question = typeof ctx.body?.question === 'string' ? ctx.body.question.trim() : '';
    if (question === '') throw apiError('BAD_REQUEST', '缺少 question 参数');
    const focus = Array.isArray(ctx.body?.focus)
      ? ctx.body.focus.filter((item) => typeof item === 'string' && item.trim() !== '')
      : [];
    const mode = ctx.body?.mode === undefined ? 'library' : ctx.body.mode;
    if (mode !== 'library' && mode !== 'general') throw apiError('BAD_REQUEST', 'mode 只能是 library 或 general');
    // 追问只接收有界文本和 basis ID/hash 提示；服务端会重新读取当前页面并重算正文哈希。
    const history = Array.isArray(ctx.body?.history)
      ? ctx.body.history
          .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
          .slice(-3)
          .map((item) => ({
            question: typeof item.question === 'string' ? item.question.slice(0, 160) : '',
            answer: typeof item.answer === 'string' ? item.answer.slice(0, 300) : '',
            basis: Array.isArray(item.basis)
              ? item.basis.slice(0, 8).filter((page) => page && typeof page === 'object').map((page) => ({
                  id: typeof page.id === 'string' ? page.id.slice(0, 160) : '',
                  ...(typeof page.contentHash === 'string' && page.contentHash.length <= 128 ? { contentHash: page.contentHash } : {}),
                })).filter((page) => page.id !== '')
              : [],
          }))
          .filter((item) => item.question !== '')
      : [];
    const kb = await requireKb(ctx);
    const ask = clientOf(kb, 'getAsk');
    // 记忆轮数由「本库偏好」决定（前端也会按同一个数带上最近几轮）；后端再兜底截断。
    const prefs = typeof deps.getPrefs === 'function' ? await deps.getPrefs(kbNameOf(kb, ctx)) : null;
    const historyRounds = Number(prefs?.historyRounds) > 0 ? Number(prefs.historyRounds) : undefined;
    if (typeof ask.ask !== 'function') throw apiError('CONFIG_INVALID', '问答模块缺少 ask');
    const { signal } = makeAbort(ctx.req);

    if (ctx.body?.stream === false) {
      const result = await ask.ask(question, { mode, focus, history, historyRounds, signal });
      return okResponse({
        basis: Array.isArray(result?.basis) ? result.basis : [],
        answer: omitBasis(result),
      });
    }

    return sseResponse(async (stream) => {
      try {
        const result = await ask.ask(question, {
          mode,
          focus,
          history,
          historyRounds,
          signal,
          emit: (event, payload) => {
            if (stream.isFinal()) return;
            if (event === 'answer') {
              stream.markFinal();
              stream.write('answer', omitBasis(payload));
              return;
            }
            if (event === 'basis') {
              stream.write('basis', {
                pages: Array.isArray(payload?.pages) ? payload.pages : [],
                rewritten: payload?.rewritten === true,
                ...(typeof payload?.intent === 'string' ? { intent: payload.intent } : {}),
                ...(payload?.inherited === true ? { inherited: true } : {}),
              });
              return;
            }
            stream.write(event, payload);
          },
        });
        if (!stream.isFinal()) {
          stream.markFinal();
          stream.write('answer', omitBasis(result));
        }
      } catch (err) {
        if (!stream.isFinal()) stream.write('error', frameError(err));
      }
    }, { signal });
  }

  /** POST /ingest（SSE：progress… → result） */
  async function handleIngest(ctx) {
    const rawPath = requireString(ctx.body?.path, 'path');
    const dryRun = ctx.body?.dryRun === true;
    const kb = await requireKb(ctx);
    const ingest = clientOf(kb, 'getIngest');
    if (typeof ingest.run !== 'function') throw apiError('CONFIG_INVALID', '导入模块缺少 run');
    const { signal } = makeAbort(ctx.req);

    if (ctx.body?.stream === false) {
      const result = await ingest.run(rawPath, { dryRun, signal });
      return okResponse({ ...(result ?? {}) });
    }

    return sseResponse(
      async (stream) => {
        /** @type {string|null} */
        let runId = null;
        const outcome = Promise.resolve()
          .then(() => ingest.run(rawPath, { dryRun, signal }))
          .then(
            (result) => ({ result }),
            (error) => ({ error })
          );

        // 先给 run 一点时间登记运行号，再开始轮询。
        await sleep(50);
        for (;;) {
          let status = null;
          try {
            if (typeof ingest.status === 'function') {
              status = await ingest.status(runId ?? undefined);
            }
          } catch {
            status = null;
          }
          if (status && typeof status === 'object') {
            if (typeof status.runId === 'string' && status.runId !== '') runId = status.runId;
            stream.write('progress', {
              done: Number(status.done) || 0,
              total: Number(status.total) || 0,
              pageId: status.pageId ?? null,
              tokens: status.tokens ?? { input: 0, output: 0 },
            });
          }

          const settled = await Promise.race([outcome, sleep(300).then(() => null)]);
          if (!settled) continue;
          if (settled.error) {
            const failure = settled.error;
            if (typeof log.error === 'function') {
              log.error({
                event: 'ingest.error',
                path: rawPath,
                code: String(/** @type {any} */ (failure)?.code ?? ''),
                message: String(/** @type {any} */ (failure)?.message ?? failure),
                stack: typeof /** @type {any} */ (failure)?.stack === 'string'
                  ? /** @type {any} */ (failure).stack.split('\n').slice(0, 12).join('\n')
                  : '',
              });
            }
            stream.write('error', frameError(failure));
            return;
          }
          // 收尾再补一条进度：轮询有 300ms 间隔，最后一段常常还没被采样到，
          // 否则界面会停在「3/4」却同时显示「更新 4 页」。
          const written = Array.isArray(settled.result?.written) ? settled.result.written : [];
          const planned = settled.result?.plan
            ? (settled.result.plan.create?.length || 0) + (settled.result.plan.update?.length || 0)
            : 0;
          const finalTotal = Math.max(written.length, planned, Number(status?.total) || 0);
          stream.write('progress', {
            done: finalTotal,
            total: finalTotal,
            pageId: null,
            tokens: settled.result?.tokens ?? status?.tokens ?? { input: 0, output: 0 },
          });
          stream.markFinal();
          stream.write('result', settled.result);
          return;
        }
      },
      { signal }
    );
  }

  /** GET /ingest/status */
  async function handleIngestStatus(ctx) {
    const runId = requireString(ctx.url.searchParams.get('runId'), 'runId');
    const kb = await requireKb(ctx);
    const ingest = clientOf(kb, 'getIngest');
    if (typeof ingest.status !== 'function') throw apiError('CONFIG_INVALID', '导入模块缺少 status');
    const status = await ingest.status(runId);
    if (!status) throw apiError('WIKI_NOT_FOUND', `运行不存在：${runId}`);
    return okResponse({
      runId,
      done: Number(status.done) || 0,
      total: Number(status.total) || 0,
      tokens: status.tokens ?? { input: 0, output: 0 },
    });
  }

  /** GET /raw */
  async function handleRaw(ctx) {
    const kb = await requireKb(ctx);
    const rawAbs = resolveInRoot(kb.root, 'raw');
    const rels = await listFilesRecursive(rawAbs);
    const manifest = typeof deps.readManifest === 'function' ? await deps.readManifest(kb) : null;
    const ingestedMap =
      manifest && typeof manifest.files === 'object' && manifest.files !== null ? manifest.files : {};

    /** @type {{path:string, size:number, mtime:string, ingested:boolean}[]} */
    const files = [];
    for (const rel of rels) {
      let info;
      try {
        info = await fs.stat(path.join(rawAbs, rel));
      } catch {
        continue; // 列举后消失的文件直接跳过
      }
      const itemPath = `raw/${rel}`;
      files.push({
        path: itemPath,
        size: info.size,
        mtime: rfc3339(info.mtime),
        ingested: Boolean(
          ingestedMap[rel] || ingestedMap[itemPath] || ingestedMap[`/${itemPath}`]
        ),
      });
    }
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    // rawDir 给界面显示/复制用（本机单用户；公开部署也不含敏感信息，只暴露本机路径）。
    return okResponse({ files, rawDir: rawAbs });
  }

  /** POST /raw/delete —— 删除 raw/ 下的资料（连带清理 manifest 里的 ingest 记录；页面不删）。 */
  async function handleRawDelete(ctx) {
    const kb = await requireKb(ctx);
    const paths = Array.isArray(ctx.body?.paths) ? ctx.body.paths : [];
    if (paths.length === 0) throw apiError('BAD_REQUEST', '没有指定要删除的资料');
    if (paths.length > 500) throw apiError('BAD_REQUEST', '一次最多删除 500 份资料');
    const rawAbs = resolveInRoot(kb.root, 'raw');
    /** @type {string[]} */
    const deleted = [];
    /** @type {{path:string, reason:string}[]} */
    const skipped = [];
    for (const rawPath of paths) {
      let rel = toPosix(String(rawPath ?? '')).replace(/^\/+/, '');
      if (!rel.startsWith('raw/')) {
        skipped.push({ path: rel, reason: '只能删除 raw/ 下的资料' });
        continue;
      }
      const abs = resolveInRoot(kb.root, rel); // 越界/`..`/软链逃逸 → WIKI_BAD_PATH
      if (!abs.startsWith(rawAbs + path.sep)) {
        skipped.push({ path: rel, reason: '路径越界' });
        continue;
      }
      let info;
      try {
        info = await fs.lstat(abs);
      } catch (err) {
        if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
          skipped.push({ path: rel, reason: '文件不存在' });
          continue;
        }
        throw err;
      }
      if (!info.isFile()) {
        skipped.push({ path: rel, reason: '不是普通文件' });
        continue;
      }
      await fs.unlink(abs);
      deleted.push(rel);
    }
    // 清理 manifest：删掉对应 raw 资料的 ingest 记录，下次重新导入/写入不会误判"已编译"。
    let manifestUpdated = 0;
    if (deleted.length > 0) {
      const manifestPath = path.join(kb.root, '.wiki-brain', 'manifest.json');
      try {
        const parsed = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
        if (parsed && typeof parsed === 'object' && parsed.files && typeof parsed.files === 'object') {
          for (const rel of deleted) {
            const stripped = rel.replace(/^raw\//, '');
            for (const key of [rel, stripped, `/${rel}`, `/raw/${stripped}`]) {
              if (Object.prototype.hasOwnProperty.call(parsed.files, key)) {
                delete parsed.files[key];
                manifestUpdated += 1;
              }
            }
          }
          if (manifestUpdated > 0) {
            await fs.writeFile(manifestPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
          }
        }
      } catch {
        /* manifest 缺失/损坏：没有记录可清 */
      }
    }
    return okResponse({ deleted, skipped, manifestUpdated });
  }

  /** GET /raw/file —— 读一份 raw 资料的正文（文本类）或元信息（二进制类）。 */
  async function handleRawFile(ctx) {
    const requested = requireString(ctx.url.searchParams.get('path'), 'path');
    const kb = await requireKb(ctx);
    // 只开放 raw/：允许客户端带前导 `/`，但 `..` / 盘符 / 绝对路径一律交给 resolveInRoot 拒绝。
    const rel = toPosix(requested).replace(/^\/+/, '');
    if (!rel.startsWith('raw/')) throw apiError('BAD_REQUEST', `只能读取 raw/ 下的文件：${requested}`);
    // resolveInRoot 负责 `..`、绝对路径与符号链接逃逸（越界 → WIKI_BAD_PATH → 403）。
    const abs = resolveInRoot(kb.root, rel);
    let info;
    try {
      info = await fs.stat(abs);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
        throw apiError('NOT_FOUND', `文件不存在：${rel}`);
      }
      throw err;
    }
    if (!info.isFile()) throw apiError('NOT_FOUND', `不是文件：${rel}`);

    const meta = { path: rel, bytes: info.size, mtime: rfc3339(info.mtime) };
    const ext = path.extname(rel).toLowerCase();
    if (!TEXT_PREVIEW_EXTENSIONS.has(ext)) {
      return okResponse({
        data: {
          ...meta,
          kind: 'binary',
          truncated: false,
          text: '',
          note: '该类型不支持在线预览',
        },
      });
    }
    const { text, truncated } = await readTextHead(abs, info.size);
    return okResponse({ data: { ...meta, kind: 'text', truncated, text } });
  }

  // ───────────────────── AI 会话记录（历史会话 / 新建会话） ─────────────────────
  //
  // 会话存在 `<kb>/.wiki-brain/ask-sessions.json`（见 ask-sessions.js）。消息体对后端是不透明 JSON，
  // 客户端控形；这里只做数组 / 大小 / 总数的校验与裁剪。

  /** GET /ask/sessions（不带 id → 列表；带 id → 单个会话） */
  async function handleAskSessions(ctx) {
    const kb = await requireKb(ctx);
    const id = stringParam(ctx.url.searchParams, 'id');
    if (id === '') {
      const sessions = await listAskSessions(kb.root);
      return okResponse({ sessions });
    }
    const session = await getAskSession(kb.root, id);
    if (!session) throw apiError('NOT_FOUND', `会话不存在：${id}`);
    return okResponse({ session });
  }

  /** POST /ask/sessions —— upsert（无 id 则新建）。 */
  async function handleSaveAskSession(ctx) {
    const kb = await requireKb(ctx);
    const body = ctx.body ?? {};
    if (body.messages !== undefined && !Array.isArray(body.messages)) {
      throw apiError('BAD_REQUEST', 'messages 必须是数组');
    }
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const title = typeof body.title === 'string' ? body.title : '';
    const session = await upsertAskSession(kb.root, { id, title, messages: body.messages ?? [] });
    return okResponse({ session });
  }

  /** POST /ask/sessions/delete —— { id } → 删除（幂等）。 */
  async function handleDeleteAskSession(ctx) {
    const kb = await requireKb(ctx);
    const id = requireString(ctx.body?.id, 'id');
    await deleteAskSession(kb.root, id);
    return okResponse({ id });
  }

  /** POST /verify */
  async function handleVerify(ctx) {
    const id = requireString(ctx.body?.id, 'id');
    const by = typeof ctx.body?.by === 'string' ? ctx.body.by : '';
    const kb = await requireKb(ctx);
    const lifecycle = clientOf(kb, 'getLifecycle');
    if (typeof lifecycle.verify !== 'function') throw apiError('CONFIG_INVALID', '生命周期模块缺少 verify');
    const result = await lifecycle.verify(id, by);
    return okResponse({ ...(result ?? {}) });
  }

  /** POST /page/retire */
  async function handleRetire(ctx) {
    const id = requireString(ctx.body?.id, 'id');
    const rawSuperseded = ctx.body?.superseded_by ?? ctx.body?.supersededBy;
    const supersededBy =
      rawSuperseded === undefined || rawSuperseded === null || String(rawSuperseded).trim() === ''
        ? undefined
        : String(rawSuperseded).trim();
    const kb = await requireKb(ctx);
    const lifecycle = clientOf(kb, 'getLifecycle');
    if (typeof lifecycle.retire !== 'function') throw apiError('CONFIG_INVALID', '生命周期模块缺少 retire');
    const result = await lifecycle.retire(id, { supersededBy });
    return okResponse({ ...(result ?? {}) });
  }

  /** POST /page/delete */
  async function handleDelete(ctx) {
    const id = requireString(ctx.body?.id, 'id');
    const kb = await requireKb(ctx);
    const lifecycle = clientOf(kb, 'getLifecycle');
    if (typeof lifecycle.remove !== 'function') throw apiError('CONFIG_INVALID', '生命周期模块缺少 remove');
    const result = await lifecycle.remove(id);
    return okResponse({ ...(result ?? {}) });
  }

  /** POST /page/restore */
  async function handleRestore(ctx) {
    const id = requireString(ctx.body?.id, 'id');
    const at = typeof ctx.body?.at === 'string' && ctx.body.at.trim() !== '' ? ctx.body.at.trim() : undefined;
    const kb = await requireKb(ctx);
    const lifecycle = clientOf(kb, 'getLifecycle');
    if (typeof lifecycle.restore !== 'function') throw apiError('CONFIG_INVALID', '生命周期模块缺少 restore');
    const result = await lifecycle.restore(id, at);
    return okResponse({ ...(result ?? {}) });
  }

  /** POST /page/rollback */
  async function handleRollback(ctx) {
    const id = requireString(ctx.body?.id, 'id');
    const at = requireString(ctx.body?.at, 'at');
    const kb = await requireKb(ctx);
    const lifecycle = clientOf(kb, 'getLifecycle');
    if (typeof lifecycle.rollback !== 'function') throw apiError('CONFIG_INVALID', '生命周期模块缺少 rollback');
    const result = await lifecycle.rollback(id, at);
    return okResponse({ ...(result ?? {}) });
  }

  /** POST /lint */
  async function handleLint(ctx) {
    const deep = ctx.body?.deep === true;
    const kb = await requireKb(ctx);
    const lint = deps.lint;
    if (!lint || typeof lint.lintBundle !== 'function') throw apiError('CONFIG_INVALID', '缺少 lint 依赖');
    if (typeof deps.saveLint !== 'function') throw apiError('CONFIG_INVALID', '缺少 saveLint 依赖');
    const bundle = safeBundle(kb);
    const result = await lint.lintBundle(bundle, { now: ctx.now });
    if (!result || typeof result !== 'object') throw apiError('INTERNAL', '健康检查未返回结果');
    if (deep) {
      if (typeof lint.deepLint !== 'function') throw apiError('CONFIG_INVALID', '深度检查不可用');
      result.deep = await lint.deepLint({ bundle, llm: deps.llm, sample: 12 });
    }
    await deps.saveLint(kb, result);
    return okResponse({ ...result });
  }

  /** GET /lint */
  async function handleLintCached(ctx) {
    const kb = await requireKb(ctx);
    if (typeof deps.loadLint !== 'function') throw apiError('CONFIG_INVALID', '缺少 loadLint 依赖');
    const result = await deps.loadLint(kb);
    return okResponse({ result: result ?? null });
  }

  /** POST /reindex */
  async function handleReindex(ctx) {
    const layout = ctx.body?.layout === undefined ? 'incremental' : ctx.body.layout;
    if (layout !== 'incremental' && layout !== 'full') {
      throw apiError('BAD_REQUEST', `不支持的 layout：${String(layout)}`);
    }
    const kb = await requireKb(ctx);
    if (!deps.queue || typeof deps.queue.run !== 'function') throw apiError('CONFIG_INVALID', '缺少 queue 依赖');
    if (typeof kb.reindex !== 'function') throw apiError('CONFIG_INVALID', '知识库缺少 reindex');
    const graph = await deps.queue.run(async () => kb.reindex({ layout }), { label: 'reindex' });
    const stats = graph?.stats ?? {};
    return okResponse({ pages: stats.pages ?? 0, edges: stats.edges ?? 0, layout });
  }

  /** GET /diagnostics */
  async function handleDiagnostics() {
    const value = typeof deps.diagnostics === 'function' ? deps.diagnostics() : {};
    return okResponse({ ...(value ?? {}) });
  }

  /** GET /trash —— 回收站列表（被删除的页面，可恢复）。 */
  async function handleTrash(ctx) {
    const kb = await requireKb(ctx);
    const history = typeof deps.getHistory === 'function' ? deps.getHistory(kb) : null;
    if (!history || typeof history.listTrash !== 'function') {
      throw apiError('CONFIG_INVALID', '未提供 getHistory(kb).listTrash');
    }
    const items = await history.listTrash();
    const sorted = [...(Array.isArray(items) ? items : [])].sort((a, b) =>
      String(a?.at ?? '') < String(b?.at ?? '') ? -1 : String(a?.at ?? '') > String(b?.at ?? '') ? 1 : 0
    );
    return okResponse({ items: sorted.map((item) => ({ id: String(item?.id ?? ''), at: String(item?.at ?? '') })) });
  }

  // ───────────────────── 知识库管理（新建 / 载入示例 / 导入 raw） ─────────────────────
  //
  // 这几个接口不要求已有知识库：干净安装（root 是空目录）时，前端靠它们做「开始使用」引导。
  // 行为只做加法：不覆盖、不删除（同名导入一律跳过并报告）。

  /** 知识库父目录（配置里的 root）。 */
  function kbRootDir() {
    const raw = deps.kbRoot ?? config.root;
    const root = typeof raw === 'string' ? raw.trim() : '';
    if (root === '') throw apiError('CONFIG_INVALID', '插件没有配置知识库根目录（root）');
    return path.resolve(root);
  }

  /** 重新发现并装配新知识库；没提供 reloadKbs 就退化成“列一次目录”。 */
  async function refreshKbs() {
    if (typeof deps.reloadKbs === 'function') {
      const list = await deps.reloadKbs();
      return Array.isArray(list) ? list : [];
    }
    return listKnowledgeBases(kbRootDir());
  }

  /** GET /kb/list —— 不依赖已有知识库，用于空状态引导与切换列表。 */
  async function handleKbList() {
    const root = kbRootDir();
    const kbs = await listKnowledgeBases(root);
    return okResponse({
      root,
      kbs: kbs.map((item) => ({ name: item.name, title: item.title, hasIndex: Boolean(item.hasIndex) })),
    });
  }

  /** POST /kb/create —— { name, title?, description? } → 建空库（index.md + raw/ + AGENTS.md）。 */
  async function handleKbCreate(ctx) {
    const body = ctx.body ?? {};
    const created = await createKnowledgeBase(kbRootDir(), {
      name: body.name,
      title: body.title,
      description: body.description,
    });
    await refreshKbs();
    if (typeof log.info === 'function') log.info({ event: 'kb.create', name: created.name, path: created.path });
    return okResponse({ name: created.name, title: created.title, path: created.path });
  }

  /**
   * POST /kb/delete —— { name, confirm } → **物理删除**整个知识库目录（不可恢复）。
   *
   * 安全边界在 kbadmin.deleteKnowledgeBase 里：`confirm` 必须严格等于 `name`，且只能删 root 的
   * 一级子目录。这里只做转发与日志，不额外放宽任何条件。
   */
  async function handleKbDelete(ctx) {
    const body = ctx.body ?? {};
    const deleted = await deleteKnowledgeBase(kbRootDir(), body.name, body.confirm);
    await refreshKbs();
    if (typeof log.info === 'function') log.info({ event: 'kb.delete', name: deleted.name, path: deleted.path });
    return okResponse({ name: deleted.name, path: deleted.path });
  }

  /** POST /raw/import —— { files:[{name,dir?,content(base64)}], kb? } → 写进 <kb>/raw/（同名跳过）。 */
  async function handleRawImport(ctx) {
    const kb = await requireKb(ctx);
    const files = Array.isArray(ctx.body?.files) ? ctx.body.files : [];
    if (files.length === 0) throw apiError('BAD_REQUEST', '没有要导入的文件（files 为空）');
    if (files.length > 200) throw apiError('BAD_REQUEST', '一次最多导入 200 个文件');
    const report = await importRawFiles(kb.root, files);
    if (report.copied.length > 0 && typeof deps.onRawChanged === 'function') {
      try {
        await deps.onRawChanged(kb);
      } catch (err) {
        if (typeof log.warn === 'function') log.warn({ event: 'raw.import.reindex', message: messageOf(err) });
      }
    }
    return okResponse(report);
  }

  /** @type {Record<string, Record<string, (ctx:any) => Promise<Response>>>} */
  const routes = {
    '/status': { GET: handleStatus },
    '/graph': { GET: handleGraph },
    '/page': { GET: handlePage },
    '/page/history': { GET: handlePageHistory },
    '/asset': { GET: handleAsset },
    '/search': { GET: handleSearch },
    '/ask': { POST: handleAsk },
    '/ask/sessions': { GET: handleAskSessions, POST: handleSaveAskSession },
    '/ask/sessions/delete': { POST: handleDeleteAskSession },
    '/ingest': { POST: handleIngest },
    '/ingest/status': { GET: handleIngestStatus },
    '/raw': { GET: handleRaw },
    '/raw/file': { GET: handleRawFile },
    '/raw/import': { POST: handleRawImport },
    '/raw/delete': { POST: handleRawDelete },
    '/kb/list': { GET: handleKbList },
    '/kb/create': { POST: handleKbCreate },
    '/kb/delete': { POST: handleKbDelete },
    '/settings': { GET: handleGetSettings, POST: handleSetSettings },
    '/models': { GET: handleModels },
    '/model': { POST: handleSetModel },
      '/verify': { POST: handleVerify },
    '/page/retire': { POST: handleRetire },
    '/page/delete': { POST: handleDelete },
    '/page/restore': { POST: handleRestore },
    '/trash': { GET: handleTrash },
    '/page/rollback': { POST: handleRollback },
    '/lint': { GET: handleLintCached, POST: handleLint },
    '/reindex': { POST: handleReindex },
    '/diagnostics': { GET: handleDiagnostics },
  };

  /**
   * 处理一个请求。
   * @param {{ method?: string, url?: string, headers?: any, body?: any, signal?: any }} req
   * @returns {Promise<Response>}
   */
  async function handle(req = {}) {
    const method = String(req.method ?? 'GET').toUpperCase();
    let pathLabel = '';
    try {
      const url = new URL(String(req.url ?? '/'), BASE_URL);
      pathLabel = url.pathname;

      /** @type {string|null} */
      let rel = null;
      if (url.pathname === API_PREFIX) rel = '';
      else if (url.pathname.startsWith(`${API_PREFIX}/`)) {
        rel = url.pathname.slice(API_PREFIX.length).replace(/\/+$/, '');
      }
      if (rel === null || rel === '') throw apiError('NOT_FOUND', `未知接口：${url.pathname}`);

      const route = routes[rel];
      if (!route) throw apiError('NOT_FOUND', `未知接口：${url.pathname}`);
      const handler = route[method];
      if (typeof handler !== 'function') {
        const allow = Object.keys(route).join(', ');
        throw apiError('METHOD_NOT_ALLOWED', `接口 ${rel} 不支持 ${method} 方法`, { allow });
      }

      const body = method === 'POST' ? await readJsonBody(req) : {};
      return await handler({
        url,
        req,
        method,
        path: rel,
        body,
        now: nowFn(),
        deps,
        config,
        log,
      });
    } catch (err) {
      const { code, message, retryable } = describeError(err);
      const status = statusForCode(code);
      const headers = /** @type {any} */ (err)?.allow ? { allow: String(/** @type {any} */ (err).allow) } : undefined;
      if (typeof log.error === 'function') {
        log.error({ event: 'api.error', path: pathLabel, method, code, message });
      }
      /** @type {Record<string, unknown>} */
      const error = { code, message };
      if (retryable) error.retryable = true;
      return jsonResponse(status, { ok: false, error }, headers);
    }
  }

  return { handle, routes: Object.keys(routes) };
}
