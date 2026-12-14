/**
 * lifecycle.js — 页面的复核与生命周期操作（约定 §5.15；设计文档 §5.5、§5.6）。
 *
 * 五个操作：verify / retire / remove / restore / rollback。
 * 每个操作都在写队列里串行完成：执行 → `kb.reindex()`（自愈 index.md、重建图谱与索引）
 * → 追加 `log.md` →（注入了 `git` 时）`git.commit('<Kind>: <id>')`。
 *
 * 只有人能写 `verified`：`verify` 把 `by` 记成 `human:<姓名>`，并同时更新内容哈希——
 * 复核针对的是“这一版正文”。Agent 不暴露 verify（工具集里没有 wiki_verify）。
 *
 * 本模块不 `console.*`；时间从 `now` 注入。
 */
import { appendLog } from './logbook.js';
import { computeTrust, withContentHash, withStatus, withVerified } from './wiki.js';

const NOOP_LOGGER = Object.freeze({
  info() {},
  warn() {},
  error() {}
});

/** @param {string} code @param {string} message */
function wikiError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/** @param {unknown} value @returns {string} */
function str(value) {
  return value == null ? '' : String(value);
}

/** @param {unknown} value @returns {Date} */
function resolveDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (value != null) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return new Date();
}

/**
 * RFC 3339（带本地时区偏移，秒精度）。
 * @param {Date} date
 * @returns {string}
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

/**
 * 复核人姓名：非空、不含 `:`（`:` 是 `human:` 前缀的分隔符）。
 * @param {unknown} by
 * @returns {string}
 */
function normalizeReviewer(by) {
  if (typeof by !== 'string') {
    throw wikiError('WIKI_INVALID_PAGE', '复核人 by 必须是非空字符串');
  }
  const name = by.trim();
  if (name === '') throw wikiError('WIKI_INVALID_PAGE', '复核人 by 不能为空');
  if (name.includes(':')) {
    throw wikiError('WIKI_INVALID_PAGE', `复核人 by 不能包含 ":"（收到 ${by}）`);
  }
  return name;
}

/**
 * @param {{
 *   kb: { root:string, page(id:string):any, writePage(page:any):Promise<void>, reindex(opts?:{layout?:string}):Promise<any> },
 *   queue: { run<T>(fn: () => T|Promise<T>, opts?: {label?:string}): Promise<T> },
 *   history: { snapshot(id:string):Promise<{at:string,path:string}>, trash(id:string):Promise<{at:string,path:string}>, restore(id:string, at?:string):Promise<{path:string}>, writeBack(id:string, at:string):Promise<{path:string}> },
 *   git?: { commit(message: string): Promise<{committed:boolean, reason?:string}> },
 *   logger?: { info?:Function, warn?:Function, error?:Function },
 *   now?: () => Date|string|number,
 * }} deps
 */
export function createLifecycle({ kb, queue, history, git, logger, now } = {}) {
  if (!kb || typeof kb.writePage !== 'function' || typeof kb.reindex !== 'function') {
    throw wikiError('CONFIG_INVALID', 'createLifecycle 需要 kb（writePage / reindex）');
  }
  if (!queue || typeof queue.run !== 'function') {
    throw wikiError('CONFIG_INVALID', 'createLifecycle 需要 queue');
  }
  if (!history || typeof history.trash !== 'function') {
    throw wikiError('CONFIG_INVALID', 'createLifecycle 需要 history');
  }

  const log = logger ?? NOOP_LOGGER;
  const clock = typeof now === 'function' ? now : () => new Date();

  /** 当前时刻的 RFC 3339 字符串。 */
  function stamp() {
    return rfc3339(resolveDate(clock()));
  }

  /** 取页面；不存在抛 WIKI_NOT_FOUND。 */
  function requirePage(id) {
    const page = typeof kb.page === 'function' ? kb.page(id) : null;
    if (!page) throw wikiError('WIKI_NOT_FOUND', `页面不存在：${id}`);
    return page;
  }

  /** 写盘 + 自愈索引（每个操作都要做）。 */
  async function persist(page) {
    await kb.writePage(page);
    await kb.reindex({ layout: 'incremental' });
  }

  /** @param {string} kind @param {string} id */
  async function commit(kind, id) {
    if (!git || typeof git.commit !== 'function') return;
    try {
      await git.commit(`${kind}: ${id}`);
    } catch (err) {
      // git 只是可选便利，提交失败不应把已成功的写操作判为失败（约定 §5.6）。
      if (typeof log.warn === 'function') {
        log.warn({ event: 'lifecycle.git-failed', kind, id, message: str(err?.message) });
      }
    }
  }

  /**
   * 人工复核：追加 verified + 更新内容哈希。
   * @param {string} id
   * @param {string} by 复核人姓名（不含 ':'）
   */
  async function verify(id, by) {
    const name = normalizeReviewer(by);
    return queue.run(
      async () => {
        const page = requirePage(id);
        const at = stamp();
        const verifiedBy = `human:${name}`;
        const next = withContentHash(withVerified(page, { by: verifiedBy, at }));
        await persist(next);
        await appendLog(kb.root, { at, kind: 'Verify', text: `${id} 由 ${verifiedBy} 复核。` });
        await commit('Verify', id);
        const fresh = typeof kb.page === 'function' ? kb.page(id) : null;
        const trust = computeTrust(fresh ?? next, { now: resolveDate(clock()) });
        if (typeof log.info === 'function') log.info({ event: 'lifecycle.verify', id, by: name, at });
        return { ok: true, id, verified: { by: verifiedBy, at }, trust };
      },
      { label: `verify:${id}` }
    );
  }

  /**
   * 退役：写 status: deprecated（可带 superseded_by）。文件保留，链接仍可访问。
   * @param {string} id
   * @param {{ supersededBy?: string }} [opts]
   */
  async function retire(id, { supersededBy } = {}) {
    return queue.run(
      async () => {
        const page = requirePage(id);
        const replacement =
          supersededBy === undefined || supersededBy === null || str(supersededBy).trim() === ''
            ? undefined
            : str(supersededBy).trim();
        if (replacement !== undefined) {
          const target = typeof kb.page === 'function' ? kb.page(replacement) : null;
          if (!target) throw wikiError('WIKI_NOT_FOUND', `取代页面不存在：${replacement}`);
        }
        const at = stamp();
        const next = withStatus(page, 'deprecated', { supersededBy: replacement });
        await persist(next);
        const text = replacement === undefined ? `${id} 退役。` : `${id} 退役（由 ${replacement} 取代）。`;
        await appendLog(kb.root, { at, kind: 'Retire', text });
        await commit('Retire', id);
        if (typeof log.info === 'function') {
          log.info({ event: 'lifecycle.retire', id, supersededBy: replacement ?? null, at });
        }
        return { ok: true, id, status: 'deprecated' };
      },
      { label: `retire:${id}` }
    );
  }

  /**
   * 删除：把页面移入回收站（`.wiki-brain/trash/<at>/`）。
   * @param {string} id
   */
  async function remove(id) {
    return queue.run(
      async () => {
        const at = stamp();
        const { at: trashAt } = await history.trash(id);
        await kb.reindex({ layout: 'incremental' });
        await appendLog(kb.root, { at, kind: 'Delete', text: `${id} 移入回收站。` });
        await commit('Delete', id);
        if (typeof log.info === 'function') log.info({ event: 'lifecycle.remove', id, trashAt, at });
        return { ok: true, id, trashAt };
      },
      { label: `delete:${id}` }
    );
  }

  /**
   * 从回收站恢复。
   * @param {string} id
   * @param {string} [at] 省略 = 最近一次；目标已存在时抛 WIKI_EXISTS（原样抛出）
   */
  async function restore(id, at) {
    return queue.run(
      async () => {
        const stampAt = stamp();
        await history.restore(id, at);
        await kb.reindex({ layout: 'incremental' });
        await appendLog(kb.root, { at: stampAt, kind: 'Restore', text: `${id} 从回收站恢复。` });
        await commit('Restore', id);
        if (typeof log.info === 'function') {
          log.info({ event: 'lifecycle.restore', id, versionAt: at ?? null, at: stampAt });
        }
        return { ok: true, id };
      },
      { label: `restore:${id}` }
    );
  }

  /**
   * 回滚：把历史版本整份写回。回滚本身也是一次写入（先 snapshot，可再回滚）。
   * @param {string} id
   * @param {string} at `history.list(id)` 里的版本号
   */
  async function rollback(id, at) {
    return queue.run(
      async () => {
        const stampAt = stamp();
        await history.snapshot(id);
        await history.writeBack(id, at);
        await kb.reindex({ layout: 'incremental' });
        await appendLog(kb.root, { at: stampAt, kind: 'Rollback', text: `${id} 回滚到 ${at}。` });
        await commit('Rollback', id);
        if (typeof log.info === 'function') log.info({ event: 'lifecycle.rollback', id, at, stampedAt: stampAt });
        return { ok: true, id, at };
      },
      { label: `rollback:${id}` }
    );
  }

  return { verify, retire, remove, restore, rollback };
}
