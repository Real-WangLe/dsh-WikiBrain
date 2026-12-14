// 目录监听：`fs.watch(recursive)` + 防抖，出错 / 不可用 / 漏事件时降级为指纹轮询。
// 契约：设计约定文档 §5.16。
//
// 设计要点：
// - `.wiki-brain/` 是派生数据目录，扫描与监听都忽略它（约定 §4）；否则自己写
//   graph.json / search.sqlite 会触发无限重建。
// - `isLocked()` 为真（写队列忙）时跳过这次变更，并记一次 `skipped`，由队列
//   里的 reindex 负责最终一致；轮询 / 校验两条兜底路径同样要看锁。
// - 正常模式每 `verifyMs` 做一次 `bundleFingerprint` 对比，防 fs.watch 漏事件
//   （WSL / 网络盘上偶发）。指纹变化也算一次变更，走同一套防抖。
import { watch } from 'node:fs';
import path from 'node:path';

import { bundleFingerprint } from './bundle.js';

const NOOP_LOGGER = Object.freeze({ info() {}, warn() {}, error() {} });

/** @param {unknown} logger */
function normalizeLogger(logger) {
  if (!logger || typeof logger !== 'object') return NOOP_LOGGER;
  const noop = () => {};
  return {
    info: typeof logger.info === 'function' ? logger.info.bind(logger) : noop,
    warn: typeof logger.warn === 'function' ? logger.warn.bind(logger) : noop,
    error: typeof logger.error === 'function' ? logger.error.bind(logger) : noop,
  };
}

/** @param {unknown} err @returns {string} */
function messageOf(err) {
  return String(err && err.message ? err.message : err);
}

/** 反斜杠 → 正斜杠（fs.watch 的回调在 Windows 上给反斜杠）。 */
function toPosix(value) {
  return String(value ?? '').replace(/\\/g, '/');
}

/**
 * 创建目录监听器。
 *
 * @param {{
 *   root: string,
 *   onChange?: () => unknown,
 *   isLocked?: () => boolean,
 *   debounceMs?: number,
 *   pollMs?: number,
 *   verifyMs?: number,
 *   logger?: { info?: Function, warn?: Function, error?: Function },
 * }} deps
 * @returns {{
 *   start(): { mode: 'ok'|'polling', lastEventAt: string|null, errors: number, skipped: number },
 *   stop(): void,
 *   status(): { mode: 'ok'|'polling', lastEventAt: string|null, errors: number, skipped: number },
 * }}
 */
export function createWatcher({
  root,
  onChange,
  isLocked = () => false,
  debounceMs = 300,
  pollMs = 5000,
  verifyMs = 5000,
  logger,
} = /** @type {any} */ ({})) {
  const log = normalizeLogger(logger);
  const rootAbs = typeof root === 'string' && root.trim() !== '' ? path.resolve(root) : '';
  const callback = typeof onChange === 'function' ? onChange : () => {};
  const lockedCheck = typeof isLocked === 'function' ? isLocked : () => false;
  const debounceMsSafe = Number.isFinite(debounceMs) && debounceMs >= 0 ? debounceMs : 300;
  const pollMsSafe = Number.isFinite(pollMs) && pollMs > 0 ? pollMs : 5000;
  const verifyMsSafe = Number.isFinite(verifyMs) && verifyMs > 0 ? verifyMs : 5000;

  /** @type {'ok'|'polling'} */
  let mode = 'ok';
  /** @type {string|null} */
  let lastEventAt = null;
  let errors = 0;
  let skipped = 0;

  let started = false;
  let stopped = false;
  /** @type {import('node:fs').FSWatcher|null} */
  let fsWatcher = null;
  /** @type {NodeJS.Timeout|null} */
  let debounceTimer = null;
  /** @type {NodeJS.Timeout|null} */
  let pollTimer = null;
  /** @type {NodeJS.Timeout|null} */
  let verifyTimer = null;
  /** @type {string|null} */
  let lastFingerprint = null;
  let baselineKnown = false;
  let polling = false;
  let verifying = false;

  function status() {
    return { mode, lastEventAt, errors, skipped };
  }

  /** 安全地问一次"现在能写吗"。 */
  function isLockedNow() {
    try {
      return lockedCheck() === true;
    } catch (err) {
      log.warn('isLocked() 抛错，按未加锁处理', { message: messageOf(err) });
      return false;
    }
  }

  /**
   * 记录一次变更：锁着就跳过；否则防抖后回调。
   * @param {string} reason 'watch' | 'poll' | 'verify'
   */
  function note(reason) {
    if (stopped) return;
    if (isLockedNow()) {
      skipped += 1;
      return;
    }
    lastEventAt = new Date().toISOString();
    if (debounceTimer !== null) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (stopped) return;
      try {
        callback();
      } catch (err) {
        errors += 1;
        log.warn('变更回调抛错', { reason, message: messageOf(err) });
      }
    }, debounceMsSafe);
    debounceTimer.unref?.();
  }

  /** 相对路径第一段是 `.wiki-brain` 就忽略。 */
  function isDerivedPath(rel) {
    const segments = toPosix(rel).replace(/^\.\/+/, '').split('/');
    return segments[0] === '.wiki-brain';
  }

  /** @param {string | Buffer | null} filename */
  function onFsEvent(_eventType, filename) {
    if (stopped) return;
    if (filename === null || filename === undefined) {
      // 拿不到具体路径（某些平台 / 目录整体 rename）：只能当作有效变更。
      note('watch');
      return;
    }
    const rel = typeof filename === 'string' ? filename : filename instanceof Uint8Array ? Buffer.from(filename).toString('utf8') : String(filename);
    if (isDerivedPath(rel)) return;
    note('watch');
  }

  function teardownFsWatcher() {
    if (fsWatcher === null) return;
    try {
      fsWatcher.removeAllListeners();
      fsWatcher.close();
    } catch (err) {
      log.warn('关闭 fs.watch 失败', { message: messageOf(err) });
    }
    fsWatcher = null;
  }

  /** 降级为轮询；同步开一次基线，之后每 pollMs 对比。 */
  function degrade(reason, err) {
    if (stopped) return;
    errors += 1;
    log.warn('目录监听不可用，降级为轮询', {
      root: rootAbs,
      reason,
      message: err === undefined ? undefined : messageOf(err),
    });
    teardownFsWatcher();
    if (verifyTimer !== null) {
      clearInterval(verifyTimer);
      verifyTimer = null;
    }
    mode = 'polling';
    startPolling();
  }

  /** 读一次指纹；失败返回 null（不 throw）。 */
  async function readFingerprint() {
    if (rootAbs === '') return null;
    try {
      return await bundleFingerprint(rootAbs);
    } catch {
      return null;
    }
  }

  /** 建立基线：只在启动时用一次，失败留空。 */
  async function primeBaseline() {
    const fingerprint = await readFingerprint();
    if (fingerprint !== null && !baselineKnown) {
      lastFingerprint = fingerprint;
      baselineKnown = true;
    }
  }

  async function tickPoll() {
    if (stopped || polling) return;
    polling = true;
    try {
      const fingerprint = await readFingerprint();
      if (fingerprint === null) return;
      if (!baselineKnown || lastFingerprint === null) {
        // 第一次能读到时只记基线，避免目录刚出现就触发一次重排。
        lastFingerprint = fingerprint;
        baselineKnown = true;
        return;
      }
      if (fingerprint !== lastFingerprint) {
        lastFingerprint = fingerprint;
        note('poll');
      }
    } finally {
      polling = false;
    }
  }

  async function tickVerify() {
    if (stopped || verifying) return;
    verifying = true;
    try {
      const fingerprint = await readFingerprint();
      if (fingerprint === null) return;
      if (!baselineKnown || lastFingerprint === null) {
        lastFingerprint = fingerprint;
        baselineKnown = true;
        return;
      }
      if (fingerprint !== lastFingerprint) {
        lastFingerprint = fingerprint;
        note('verify');
      }
    } finally {
      verifying = false;
    }
  }

  function startPolling() {
    if (stopped || pollTimer !== null) return;
    pollTimer = setInterval(() => {
      void tickPoll();
    }, pollMsSafe);
    pollTimer.unref?.();
    void tickPoll();
  }

  function startVerify() {
    if (stopped || verifyTimer !== null) return;
    verifyTimer = setInterval(() => {
      void tickVerify();
    }, verifyMsSafe);
    verifyTimer.unref?.();
  }

  /**
   * 开始监听。目录不存在 / fs.watch 抛错 → 不抛错，直接进入轮询。
   * 重复调用无副作用。
   */
  function start() {
    if (started) return status();
    started = true;
    stopped = false;

    try {
      if (rootAbs === '') throw new Error('root 为空');
      fsWatcher = watch(rootAbs, { recursive: true });
      fsWatcher.on('change', onFsEvent);
      fsWatcher.on('rename', onFsEvent);
      fsWatcher.on('error', (err) => degrade('error', err));
      mode = 'ok';
      startVerify();
    } catch (err) {
      // ENOENT（目录不存在）/ recursive 不受支持：都降级为轮询。
      mode = 'polling';
      errors += 1;
      log.warn('fs.watch 不可用，降级为轮询', { root: rootAbs, message: messageOf(err) });
      startPolling();
    }

    // 两种模式都需要一个基线指纹（用于轮询对比与 verify 兜底）。
    void primeBaseline();
    return status();
  }

  /** 停止全部定时器与监听器；可重复调用。 */
  function stop() {
    stopped = true;
    started = false;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (verifyTimer !== null) {
      clearInterval(verifyTimer);
      verifyTimer = null;
    }
    teardownFsWatcher();
    lastFingerprint = null;
    baselineKnown = false;
  }

  return { start, stop, status };
}
