/**
 * `lib/host/git.js` 的单元测试（约定 §5.6）。
 *
 * 真实 git 仓库建在仓库内 `.tmp-test/` 的临时目录里（不是项目仓库，允许；
 * 只做 init / config / add / commit，绝不碰项目仓库）。非仓库、git 报错等
 * 分支用注入的 `execFile` 走确定性路径。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { execFile as rawExecFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { join, sep } from 'node:path';

import { createGit } from '../lib/host/git.js';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const TMP_BASE = join(REPO_ROOT, '.tmp-test');
const pexec = promisify(rawExecFile);

/** @type {string} */
let sandbox;
/** @type {Array<Record<string, unknown>>} */
let warnings;

/** 收集 logger.warn 的记录 */
const logger = {
  info() {},
  warn(detail) {
    warnings.push(detail);
  },
  error() {},
};

test.before(async () => {
  await mkdir(TMP_BASE, { recursive: true });
  sandbox = await mkdtemp(join(TMP_BASE, 'a1b-git-'));
});

test.beforeEach(() => {
  warnings = [];
});

test.after(async () => {
  if (sandbox && sandbox.startsWith(TMP_BASE + sep) && sandbox !== TMP_BASE) {
    await rm(sandbox, { recursive: true, force: true });
  }
});

/**
 * 建一个临时 git 仓库（局部 user.name/user.email，避免依赖全局配置）。
 * @param {string} name
 * @returns {Promise<string>}
 */
async function initRepo(name) {
  const dir = join(sandbox, name);
  await mkdir(dir, { recursive: true });
  await pexec('git', ['init', '-q'], { cwd: dir, windowsHide: true });
  await pexec('git', ['config', 'user.email', 'a1b@example.test'], { cwd: dir, windowsHide: true });
  await pexec('git', ['config', 'user.name', 'A1b Test'], { cwd: dir, windowsHide: true });
  return dir;
}

/**
 * 注入用的假 execFile：按传入的 responder 作答，并记录调用。
 * @param {(cmd: string, args: string[], options: any, calls: any[]) => Promise<{stdout:string,stderr:string}>} responder
 */
function makeFakeExecFile(responder) {
  /** @type {{ cmd: string, args: string[], options: any }[]} */
  const calls = [];
  const execFile = async (cmd, args, options) => {
    calls.push({ cmd, args, options });
    return responder(cmd, args, options, calls);
  };
  return { calls, execFile };
}

/**
 * 造一个带 code 的 execFile 错误。
 * @param {string} message
 * @param {number|string} [code]
 */
function fakeError(message, code) {
  const err = new Error(message);
  if (code !== undefined) err.code = code;
  err.stdout = '';
  err.stderr = message;
  return err;
}

test('真实仓库：首次提交 → 无改动 → 第二次提交', async () => {
  const dir = await initRepo('repo-basic');
  const git = createGit({ root: dir, logger });
  const file = join(dir, 'README.md');

  await writeFile(file, '# 知识库\n');
  assert.deepEqual(await git.commit('first: 初始化'), { committed: true });

  const firstLog = await pexec('git', ['log', '--pretty=%s'], { cwd: dir, windowsHide: true });
  assert.deepEqual(firstLog.stdout.trim().split('\n'), ['first: 初始化']);

  // 无改动
  assert.deepEqual(await git.commit('second: 空提交'), {
    committed: false,
    reason: 'nothing-to-commit',
  });
  const stillOne = await pexec('git', ['log', '--pretty=%s'], { cwd: dir, windowsHide: true });
  assert.equal(stillOne.stdout.trim().split('\n').length, 1);
  assert.deepEqual(warnings, [], '无改动不算错误，不该 warn');

  // 第二次提交
  await writeFile(file, '# 知识库（改）\n');
  assert.deepEqual(await git.commit('third: 修改'), { committed: true });
  const secondLog = await pexec('git', ['log', '--pretty=%s'], { cwd: dir, windowsHide: true });
  assert.deepEqual(secondLog.stdout.trim().split('\n'), ['third: 修改', 'first: 初始化']);

  // 未跟踪的新文件也会被 add -A 收进来
  await writeFile(join(dir, 'new.md'), '新页面\n');
  assert.deepEqual(await git.commit('fourth: 新文件'), { committed: true });
  const tracked = await pexec('git', ['ls-files'], { cwd: dir, windowsHide: true });
  assert.ok(tracked.stdout.includes('new.md'));
});

test('真实仓库：提交信息去掉首尾空白，空信息用默认文案', async () => {
  const dir = await initRepo('repo-message');
  const git = createGit({ root: dir, logger });

  await writeFile(join(dir, 'a.md'), 'a\n');
  assert.deepEqual(await git.commit('  有空白  '), { committed: true });
  let log = await pexec('git', ['log', '-1', '--pretty=%s'], { cwd: dir, windowsHide: true });
  assert.equal(log.stdout.trim(), '有空白');

  await writeFile(join(dir, 'b.md'), 'b\n');
  assert.deepEqual(await git.commit(), { committed: true });
  log = await pexec('git', ['log', '-1', '--pretty=%s'], { cwd: dir, windowsHide: true });
  assert.equal(log.stdout.trim(), 'wiki-brain: 自动提交');
});

test('非 git 仓库 → not-a-repo 且不抛错', async () => {
  const dir = join(sandbox, 'plain-dir');
  await mkdir(dir, { recursive: true });

  // 注入 execFile 模拟 git 在普通目录里的报错
  const { execFile, calls } = makeFakeExecFile(async () => {
    throw fakeError('fatal: not a git repository (or any of the parent directories): .git', 128);
  });
  const git = createGit({ root: dir, execFile, logger });
  assert.deepEqual(await git.commit('x'), { committed: false, reason: 'not-a-repo' });
  assert.equal(calls.length, 1, '检测到非仓库后不该继续 add/commit');
  assert.deepEqual(calls[0].args, ['rev-parse', '--git-dir']);
  assert.equal(calls[0].options.cwd, dir);
  assert.deepEqual(warnings, []);
});

test('目录不存在 / git 不可用等环境错误 → git-error + warn，不抛', async () => {
  const missingRoot = createGit({ root: join(sandbox, 'definitely-missing'), logger });
  assert.deepEqual(await missingRoot.commit('x'), { committed: false, reason: 'git-error' });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].event, 'git.detect-failed');
});

test('createGit 不传 root → not-a-repo', async () => {
  const git = createGit({});
  assert.deepEqual(await git.commit('x'), { committed: false, reason: 'not-a-repo' });
});

test('注入 execFile：命令顺序 = rev-parse → add -A → status → commit -m', async () => {
  const root = '/fake/kb';
  const { execFile, calls } = makeFakeExecFile(async (cmd, args) => {
    assert.equal(cmd, 'git');
    if (args[0] === 'rev-parse') return { stdout: '.git\n', stderr: '' };
    if (args[0] === 'add') return { stdout: '', stderr: '' };
    if (args[0] === 'status') return { stdout: 'M  concept/a.md\n', stderr: '' };
    if (args[0] === 'commit') return { stdout: '[main abc] msg\n', stderr: '' };
    throw new Error(`未知参数：${args.join(' ')}`);
  });
  const git = createGit({ root, execFile, logger });

  assert.deepEqual(await git.commit('本次写入'), { committed: true });
  assert.deepEqual(
    calls.map((call) => call.args),
    [['rev-parse', '--git-dir'], ['add', '-A'], ['status', '--porcelain'], ['commit', '-m', '本次写入']],
  );
  for (const call of calls) {
    assert.equal(call.options.cwd, root);
    assert.equal(call.options.env.GIT_TERMINAL_PROMPT, '0');
  }
});

test('没有改动 → nothing-to-commit', async () => {
  const { execFile } = makeFakeExecFile(async (cmd, args) => {
    if (args[0] === 'status') return { stdout: '  \n', stderr: '' };
    return { stdout: '', stderr: '' };
  });
  const git = createGit({ root: '/fake/kb', execFile, logger });
  assert.deepEqual(await git.commit('x'), { committed: false, reason: 'nothing-to-commit' });
  assert.deepEqual(warnings, []);
});

test('git add 失败 → git-error + logger.warn，不抛', async () => {
  const { execFile } = makeFakeExecFile(async (cmd, args) => {
    if (args[0] === 'rev-parse') return { stdout: '.git\n', stderr: '' };
    if (args[0] === 'add') throw fakeError('fatal: index.lock exists', 128);
    return { stdout: '', stderr: '' };
  });
  const git = createGit({ root: '/fake/kb', execFile, logger });
  assert.deepEqual(await git.commit('x'), { committed: false, reason: 'git-error' });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].event, 'git.add-failed');
});

test('git commit 失败 → git-error；返回 nothing-to-commit 文案时归为 nothing-to-commit', async () => {
  const failing = makeFakeExecFile(async (cmd, args) => {
    if (args[0] === 'rev-parse') return { stdout: '.git\n', stderr: '' };
    if (args[0] === 'status') return { stdout: 'M  a.md\n', stderr: '' };
    if (args[0] === 'commit') throw fakeError('error: gpg failed to sign the data', 1);
    return { stdout: '', stderr: '' };
  });
  const git = createGit({ root: '/fake/kb', execFile: failing.execFile, logger });
  assert.deepEqual(await git.commit('x'), { committed: false, reason: 'git-error' });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].event, 'git.commit-failed');

  const racy = makeFakeExecFile(async (cmd, args) => {
    if (args[0] === 'rev-parse') return { stdout: '.git\n', stderr: '' };
    if (args[0] === 'status') return { stdout: 'M  a.md\n', stderr: '' };
    if (args[0] === 'commit') throw fakeError('nothing to commit, working tree clean', 1);
    return { stdout: '', stderr: '' };
  });
  const git2 = createGit({ root: '/fake/kb', execFile: racy.execFile, logger });
  assert.deepEqual(await git2.commit('x'), { committed: false, reason: 'nothing-to-commit' });
});

test('真实场景：index.lock 导致 git add 失败时只 warn，不抛', async () => {
  const dir = await initRepo('repo-locked');
  await writeFile(join(dir, 'a.md'), 'a\n');
  // 模拟并发 git 进程留下的锁：add 会失败，但提交器必须安全降级
  const lock = join(dir, '.git', 'index.lock');
  await writeFile(lock, '');

  const git = createGit({ root: dir, logger });
  try {
    const result = await git.commit('x');
    assert.equal(result.committed, false);
    assert.equal(result.reason, 'git-error');
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].event, 'git.add-failed');
  } finally {
    await rm(lock, { force: true });
  }

  // 锁清掉之后同一实例仍然可用
  assert.deepEqual(await git.commit('恢复后提交'), { committed: true });
});
