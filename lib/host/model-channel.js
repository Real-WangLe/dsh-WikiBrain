/**
 * model-channel.js — 让知识星图的模型调用与 DSH 会话共用渠道时主动让行。
 *
 * 背景（2026-12-15 用户报告）：知识星图的「跟随 DSH 默认」/ 同渠道模型配置与
 * 正在聊天的 DSH 会话共用同一个网关/账号额度；星图的模型请求会和聊天抢槽位，
 * 长时间占用时 DSH 会话表现成「卡住」。本模块不改变宿主的模型路由，只在
 * 插件侧做互斥：DSH 有正在运行的 Agent 时，星图的新请求等待（或交互式请求
 * 直接提示稍后再试）；星图请求进行中 DSH 启动会话时，星图请求立即中止，
 * 把通道让出来。由 DSH Agent 自己的工具（wiki_ask / wiki_ingest）发起的调用
 * 不计入让行——它本身就是 Agent 在等这个结果，不能自己把自己锁死。
 *
 * 本模块不 import 任何宿主包；`isDshBusy` / `isAgentOwned` / `subscribe`
 * 都由装配层注入（见 lib/index.js），因此单测可以完全用桩。
 */

const NOOP_LOGGER = Object.freeze({ info() {}, warn() {}, error() {} });

function normalizeLogger(logger) {
  if (!logger || typeof logger !== 'object') return NOOP_LOGGER;
  const pick = (name) => (typeof logger[name] === 'function' ? logger[name].bind(logger) : () => {});
  return { info: pick('info'), warn: pick('warn'), error: pick('error') };
}

function channelError(code, message, retryable) {
  const err = new Error(message);
  err.code = code;
  err.retryable = retryable === true;
  return err;
}

function abortError() {
  return channelError('LLM_ABORTED', '模型调用已被调用方取消', false);
}

/**
 * 创建一个带 DSH 让行规则的模型通道。
 *
 * @param {{
 *   isDshBusy?: (provider:string) => boolean,
 *   isAgentOwned?: () => boolean,
 *   subscribe?: (listener: () => void) => (() => void) | void,
 *   logger?: { info?: Function, warn?: Function, error?: Function },
 * }} [deps]
 * @returns {{
 *   acquire(provider:string, signal?:AbortSignal, opts?:{interactive?:boolean}): Promise<{signal:AbortSignal, release:() => void}>,
 *   notify(): void,
 *   dispose(): void,
 *   status(): { active:number, waiting:number },
 * }}
 */
export function createModelChannel({ isDshBusy, isAgentOwned, subscribe, logger } = {}) {
  const log = normalizeLogger(logger);
  /** @type {Set<{provider:string, owned:boolean, controller:AbortController, released:boolean}>} */
  const active = new Set();
  /** @type {Set<{provider:string, signal:AbortSignal|undefined, resolve:Function, reject:Function, onAbort:Function|null}>} */
  const waiters = new Set();
  let disposed = false;
  let unsubscribe = null;

  function busy(provider) {
    try {
      return typeof isDshBusy === 'function' && isDshBusy(provider) === true;
    } catch (err) {
      log.warn('读取 DSH 会话忙碌状态失败，按空闲处理', { message: String(err?.message ?? err) });
      return false;
    }
  }

  function ownedByAgent() {
    try {
      return typeof isAgentOwned === 'function' && isAgentOwned() === true;
    } catch (err) {
      log.warn('读取 DSH 发起者失败，按非 Agent 调用处理', { message: String(err?.message ?? err) });
      return false;
    }
  }

  function activate(provider, owned) {
    const controller = new AbortController();
    const entry = { provider, owned, controller, released: false };
    active.add(entry);
    return {
      signal: controller.signal,
      release() {
        if (entry.released) return;
        entry.released = true;
        active.delete(entry);
      },
    };
  }

  function removeWaiter(waiter) {
    if (!waiters.delete(waiter)) return false;
    try {
      waiter.signal?.removeEventListener?.('abort', waiter.onAbort);
    } catch {
      /* 已不可移除 */
    }
    return true;
  }

  /**
   * 重新评估：DSH 开始忙时中止正在跑的非 Agent 星图请求；DSH 空闲时放行排队请求。
   */
  function notify() {
    if (disposed) return;
    for (const entry of [...active]) {
      if (entry.owned || entry.controller.signal.aborted) continue;
      if (!busy(entry.provider)) continue;
      entry.controller.abort(
        channelError('LLM_CHANNEL_YIELDED', 'DSH 会话开始后，知识星图已让出模型通道，请稍后重试', true)
      );
    }
    for (const waiter of [...waiters]) {
      if (waiter.signal?.aborted) {
        removeWaiter(waiter);
        waiter.reject(abortError());
        continue;
      }
      if (busy(waiter.provider)) continue;
      removeWaiter(waiter);
      waiter.resolve(activate(waiter.provider, false));
    }
  }

  /**
   * 申请一次模型调用的通道。
   *
   * - 由 DSH Agent 工具发起（`isAgentOwned` 为真）：直接放行，不让行；
   * - DSH 正忙：交互式调用立即拒绝（`LLM_CHANNEL_BUSY`，可重试），后台调用排队；
   * - 拿到通道后 DSH 启动会话：该次调用的 `signal` 以 `LLM_CHANNEL_YIELDED` 中止。
   */
  function acquire(provider, signal, { interactive = false } = {}) {
    if (disposed) {
      return Promise.reject(channelError('LLM_CHANNEL_DISPOSED', '模型通道已卸载', false));
    }
    if (signal?.aborted) return Promise.reject(abortError());
    if (ownedByAgent()) return Promise.resolve(activate(provider, true));
    if (!busy(provider)) return Promise.resolve(activate(provider, false));
    if (interactive) {
      return Promise.reject(
        channelError('LLM_CHANNEL_BUSY', 'DSH 会话正在进行中，知识星图不抢占模型通道，请稍后再试', true)
      );
    }
    return new Promise((resolve, reject) => {
      /** @type {any} */
      const waiter = { provider, signal, resolve, reject, onAbort: null };
      waiter.onAbort = () => {
        if (!removeWaiter(waiter)) return;
        reject(abortError());
      };
      try {
        signal?.addEventListener?.('abort', waiter.onAbort, { once: true });
      } catch {
        /* 无监听能力：调用方取消由上层超时/请求结束兜底 */
      }
      waiters.add(waiter);
    });
  }

  if (typeof subscribe === 'function') {
    try {
      const off = subscribe(() => notify());
      if (typeof off === 'function') unsubscribe = off;
    } catch (err) {
      log.warn('订阅 DSH Agent 事件失败，模型通道让行关闭', { message: String(err?.message ?? err) });
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const waiter of [...waiters]) {
      removeWaiter(waiter);
      waiter.reject(channelError('LLM_CHANNEL_DISPOSED', '模型通道已卸载', false));
    }
    for (const entry of [...active]) {
      if (!entry.controller.signal.aborted) {
        entry.controller.abort(channelError('LLM_CHANNEL_DISPOSED', '模型通道已卸载', false));
      }
    }
    active.clear();
    try {
      unsubscribe?.();
    } catch {
      /* 已卸载 */
    }
    unsubscribe = null;
  }

  function status() {
    return { active: active.size, waiting: waiters.size };
  }

  return { acquire, notify, dispose, status };
}
