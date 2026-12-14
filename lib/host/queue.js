/**
 * 写队列（约定 §5.4）：进程内严格串行，单写者模型。
 *
 * 所有会改知识库的操作（ingest 提交、verify、retire、delete、restore、rollback、
 * reindex）都进同一个队列。读操作不加锁，读的是内存快照。
 *
 * 语义要点：
 * - `run(fn, { label })` 返回 `fn` 的结果；`fn` 抛错时**原样**抛给调用者，
 *   但队列继续处理后面的任务（不会因为一次失败堵死）。
 * - `fn` 可以是同步函数，也可以是返回 Promise 的异步函数。
 * - `status()` 是快照：`pending` 是**尚未开始**的任务数，`running` 是正在跑的
 *   任务的 label（未提供 label 时为 `'queued'`），空闲时为 `null`。
 * - `onIdle()` 在队列清空（没有待执行、也没有在执行）时 resolve；队列本来就
 *   空时立即 resolve。
 */

const NOOP_LOGGER = Object.freeze({
  info() {},
  warn() {},
  error() {},
});

/**
 * @typedef {Object} QueueStatus
 * @property {boolean} busy      是否有任务在跑或等待（pending > 0 或 running !== null）
 * @property {number} pending    尚未开始的任务数
 * @property {string|null} running 正在执行的任务 label；空闲时 null
 * @property {number} completed  成功完成的任务数（累计）
 * @property {number} failed     抛错的任务数（累计）
 */

/**
 * 创建一个严格串行的写队列。
 *
 * @param {{ logger?: { info: Function, warn: Function, error: Function } }} [options]
 * @returns {{
 *   run<T>(fn: () => T | Promise<T>, opts?: { label?: string }): Promise<T>,
 *   status(): QueueStatus,
 *   onIdle(): Promise<void>,
 * }}
 */
export function createWriteQueue({ logger } = {}) {
  const log = logger || NOOP_LOGGER;

  /** @type {number} 尚未开始的任务数 */
  let pending = 0;
  /** @type {string|null} 正在跑的任务 label */
  let running = null;
  let completed = 0;
  let failed = 0;

  /** @type {Promise<void>} 队尾；用“永不出错”的链，保证后续任务不被前一个失败影响 */
  let tail = Promise.resolve();

  /** @type {Array<() => void>} 队列清空时被唤醒的等待者 */
  const idleWaiters = [];

  /**
   * 队列是否为空。
   * 注意：`running` 在任务 finally 里置空、下一个任务的 then 回调在微任务里才
   * 开始，这个极短窗口里 pending 仍 > 0，因此 busy 判定必须是 `||`。
   */
  function isIdle() {
    return pending === 0 && running === null;
  }

  function flushIdleWaiters() {
    if (!isIdle() || idleWaiters.length === 0) return;
    const waiters = idleWaiters.splice(0, idleWaiters.length);
    for (const resolve of waiters) resolve();
  }

  /**
   * 提交一个写任务。
   *
   * @template T
   * @param {() => T | Promise<T>} fn 同步或异步任务
   * @param {{ label?: string }} [opts] label 只用于 status() 展示
   * @returns {Promise<T>} fn 的返回值；fn 抛错时以同一个错误 reject
   */
  function run(fn, { label } = {}) {
    if (typeof fn !== 'function') {
      return Promise.reject(new TypeError('queue.run(fn)：fn 必须是函数'));
    }
    const taskLabel = typeof label === 'string' && label.length > 0 ? label : 'queued';
    pending += 1;

    /** @type {Promise<T>} */
    const task = tail.then(async () => {
      pending -= 1;
      running = taskLabel;
      try {
        const value = await fn();
        completed += 1;
        return value;
      } catch (err) {
        failed += 1;
        if (log && typeof log.warn === 'function') {
          log.warn({ event: 'queue.task-failed', label: taskLabel, code: err && err.code });
        }
        throw err;
      } finally {
        running = null;
        flushIdleWaiters();
      }
    });

    // 队尾吞掉本次结果（成功或失败），队列继续。
    tail = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  /** @returns {QueueStatus} */
  function status() {
    return {
      busy: pending > 0 || running !== null,
      pending,
      running,
      completed,
      failed,
    };
  }

  /** @returns {Promise<void>} */
  function onIdle() {
    if (isIdle()) return Promise.resolve();
    return new Promise((resolve) => {
      idleWaiters.push(resolve);
    });
  }

  return { run, status, onIdle };
}
