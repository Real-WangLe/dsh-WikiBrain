/**
 * 可选 git 自动提交（约定 §5.6 / 设计文档 §5.7）。
 *
 * 配置 `git: true` 时，每次写操作之后在知识库目录里 `git add -A && git commit`。
 * **永不抛错**给调用方：写操作成功了，提交失败只记 `logger.warn`。返回值：
 * - 成功 → `{ committed: true }`
 * - 不是 git 仓库 → `{ committed: false, reason: 'not-a-repo' }`
 * - 没有改动可提交 → `{ committed: false, reason: 'nothing-to-commit' }`
 * - 其他失败（身份未配置、钩子失败、git 不存在…）→ `{ committed: false, reason: 'git-error' }`
 *
 * `execFile` 可注入，签名固定为
 * `(command, args, options) => Promise<{ stdout, stderr }>`（失败时 reject，
 * 错误对象上尽量带 `code` / `stdout` / `stderr`），默认用
 * `node:child_process.execFile` 包成 Promise。注入它是为了测试不依赖真实 git
 * 和真实仓库状态。
 */

import { execFile as nodeExecFile } from 'node:child_process';
import { resolve } from 'node:path';

const NOOP_LOGGER = Object.freeze({
  info() {},
  warn() {},
  error() {},
});

const MAX_BUFFER = 16 * 1024 * 1024;

/**
 * 默认 execFile 适配器：回调 → Promise。
 * @param {string} command
 * @param {string[]} args
 * @param {import('node:child_process').ExecFileOptions} options
 * @returns {Promise<{ stdout: string, stderr: string }>}
 */
function defaultExecFile(command, args, options) {
  return new Promise((resolvePromise, rejectPromise) => {
    nodeExecFile(command, args, { ...options, maxBuffer: MAX_BUFFER }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = typeof stdout === 'string' ? stdout : String(stdout ?? '');
        err.stderr = typeof stderr === 'string' ? stderr : String(stderr ?? '');
        rejectPromise(err);
        return;
      }
      resolvePromise({
        stdout: typeof stdout === 'string' ? stdout : String(stdout ?? ''),
        stderr: typeof stderr === 'string' ? stderr : String(stderr ?? ''),
      });
    });
  });
}

/**
 * 从错误里拼出用于判断的输出文本。
 * @param {any} err
 * @returns {string}
 */
function errorText(err) {
  if (!err) return '';
  const parts = [err.message, err.stdout, err.stderr];
  return parts.filter((part) => typeof part === 'string').join('\n');
}

/**
 * @param {any} err
 * @returns {boolean}
 */
function looksLikeNotARepo(err) {
  const text = errorText(err);
  // git 的报错文案是本地化的（gettext），中英文都认一下。
  return /not a git repository|not a repository|not a git dir|不是.*git.*仓库|git 仓库/i.test(text);
}

/**
 * @param {any} err
 * @returns {boolean}
 */
function looksLikeNothingToCommit(err) {
  const text = errorText(err);
  return /nothing to commit|no changes added to commit|nothing added to commit/i.test(text);
}

/**
 * 创建 git 自动提交器。
 *
 * @param {{
 *   root?: string,
 *   execFile?: (command: string, args: string[], options?: object) => Promise<{ stdout: string, stderr: string }>,
 *   logger?: { info?: Function, warn?: Function, error?: Function },
 * }} [options]
 * @returns {{ commit: (message?: string) => Promise<{ committed: boolean, reason?: string }> }}
 */
export function createGit({ root, execFile, logger } = {}) {
  const log = logger || NOOP_LOGGER;
  const run =
    typeof execFile === 'function'
      ? execFile
      : /** @type {typeof defaultExecFile} */ (defaultExecFile);
  const rootAbs = typeof root === 'string' && root.length > 0 ? resolve(root) : null;

  /**
   * @param {string} event
   * @param {Record<string, unknown>} detail
   */
  function warn(event, detail) {
    if (log && typeof log.warn === 'function') {
      log.warn({ event, ...detail });
    }
  }

  /**
   * 在知识库目录里执行一条 git 命令。
   * @param {string[]} args
   * @returns {Promise<{ stdout: string, stderr: string }>}
   */
  function git(args) {
    return run('git', args, {
      cwd: rootAbs,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
  }

  /**
   * 提交当前全部改动。
   * @param {string} [message]
   * @returns {Promise<{ committed: boolean, reason?: string }>}
   */
  async function commit(message) {
    if (!rootAbs) {
      return { committed: false, reason: 'not-a-repo' };
    }
    const text =
      typeof message === 'string' && message.trim().length > 0
        ? message.trim()
        : 'wiki-brain: 自动提交';

    // 1) 是不是 git 仓库
    try {
      await git(['rev-parse', '--git-dir']);
    } catch (err) {
      if (looksLikeNotARepo(err)) return { committed: false, reason: 'not-a-repo' };
      warn('git.detect-failed', { code: err && err.code, message: err && err.message });
      return { committed: false, reason: 'git-error' };
    }

    // 2) 暂存全部改动
    try {
      await git(['add', '-A']);
    } catch (err) {
      if (looksLikeNotARepo(err)) return { committed: false, reason: 'not-a-repo' };
      warn('git.add-failed', { code: err && err.code, message: err && err.message });
      return { committed: false, reason: 'git-error' };
    }

    // 3) 有没有可提交的内容
    try {
      const { stdout } = await git(['status', '--porcelain']);
      if (String(stdout ?? '').trim().length === 0) {
        return { committed: false, reason: 'nothing-to-commit' };
      }
    } catch (err) {
      if (looksLikeNotARepo(err)) return { committed: false, reason: 'not-a-repo' };
      warn('git.status-failed', { code: err && err.code, message: err && err.message });
      return { committed: false, reason: 'git-error' };
    }

    // 4) 提交
    try {
      await git(['commit', '-m', text]);
    } catch (err) {
      if (looksLikeNothingToCommit(err)) {
        return { committed: false, reason: 'nothing-to-commit' };
      }
      if (looksLikeNotARepo(err)) return { committed: false, reason: 'not-a-repo' };
      warn('git.commit-failed', { code: err && err.code, message: err && err.message });
      return { committed: false, reason: 'git-error' };
    }

    if (typeof log.info === 'function') {
      log.info({ event: 'git.committed', message: text });
    }
    return { committed: true };
  }

  return { commit };
}
