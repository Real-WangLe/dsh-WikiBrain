// watcher.js 单元测试：防抖、忽略 .wiki-brain、写锁、降级轮询、状态与停止。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { createWatcher } from '../lib/host/watcher.js';

const REPO = path.resolve(import.meta.dirname, '..');
const TMP_ROOT = path.join(REPO, '.tmp-test');
const tmpDirs = [];
const started = [];

after(async () => {
  for (const watcher of started) watcher.stop();
  for (const dir of tmpDirs) await fs.rm(dir, { recursive: true, force: true });
});

async function makeTmpDir(prefix = 'I1b-watcher-') {
  await fs.mkdir(TMP_ROOT, { recursive: true });
  const dir = await fs.mkdtemp(path.join(TMP_ROOT, prefix));
  tmpDirs.push(dir);
  return dir;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** @param {() => boolean} predicate @param {number} timeoutMs */
async function waitFor(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(20);
  }
  return predicate();
}

function track(watcher) {
  started.push(watcher);
  return watcher;
}

test('写文件 → 防抖后 onChange 被调用一次', async () => {
  const dir = await makeTmpDir();
  let calls = 0;
  const watcher = track(
    createWatcher({ root: dir, onChange: () => { calls += 1; }, debounceMs: 80, verifyMs: 60000, pollMs: 60000 }),
  );
  const before = watcher.status();
  assert.equal(before.mode, 'ok');
  assert.equal(before.lastEventAt, null);
  assert.equal(before.errors, 0);
  assert.equal(before.skipped, 0);

  watcher.start();
  await fs.writeFile(path.join(dir, 'concept-a.md'), '# hello\n');
  await waitFor(() => calls > 0);
  await sleep(250); // 再等一个防抖窗口，确认没有第二次
  assert.equal(calls, 1);
  const status = watcher.status();
  assert.equal(status.mode, 'ok');
  assert.equal(typeof status.lastEventAt, 'string');
  assert.ok(!Number.isNaN(Date.parse(status.lastEventAt)));
  watcher.stop();
});

test('写 .wiki-brain 下的文件不触发', async () => {
  const dir = await makeTmpDir();
  await fs.mkdir(path.join(dir, '.wiki-brain'), { recursive: true });
  let calls = 0;
  const watcher = track(
    createWatcher({ root: dir, onChange: () => { calls += 1; }, debounceMs: 50, verifyMs: 60000, pollMs: 60000 }),
  );
  watcher.start();
  await fs.writeFile(path.join(dir, '.wiki-brain', 'x.json'), '{}\n');
  await fs.writeFile(path.join(dir, '.wiki-brain', 'graph.json'), '{}\n');
  await sleep(350);
  assert.equal(calls, 0);
  watcher.stop();
});

test('isLocked() 为真时跳过并记一次 skipped', async () => {
  const dir = await makeTmpDir();
  let calls = 0;
  let locked = true;
  const watcher = track(
    createWatcher({
      root: dir,
      onChange: () => { calls += 1; },
      isLocked: () => locked,
      debounceMs: 50,
      verifyMs: 60000,
      pollMs: 60000,
    }),
  );
  watcher.start();
  await fs.writeFile(path.join(dir, 'concept-b.md'), '# b\n');
  await sleep(350);
  assert.equal(calls, 0);
  // 一次写入可能产生 change + rename 两个事件，跳过计数按事件累加。
  assert.ok(watcher.status().skipped >= 1);

  // 解锁后新的变更能触发
  locked = false;
  await fs.writeFile(path.join(dir, 'concept-c.md'), '# c\n');
  await waitFor(() => calls > 0);
  await sleep(150);
  assert.equal(calls, 1);
  watcher.stop();
});

test('stop() 之后写文件不再触发；stop 可重复调用', async () => {
  const dir = await makeTmpDir();
  let calls = 0;
  const watcher = track(
    createWatcher({ root: dir, onChange: () => { calls += 1; }, debounceMs: 40, verifyMs: 60000, pollMs: 60000 }),
  );
  watcher.start();
  watcher.stop();
  watcher.stop();
  await fs.writeFile(path.join(dir, 'concept-d.md'), '# d\n');
  await sleep(300);
  assert.equal(calls, 0);
});

test('目录不存在时 start() 不抛错，进入轮询模式', async () => {
  const dir = path.join(await makeTmpDir(), 'missing-kb');
  const watcher = track(createWatcher({ root: dir, onChange: () => {}, pollMs: 100, verifyMs: 60000 }));
  assert.doesNotThrow(() => watcher.start());
  const status = watcher.status();
  assert.equal(status.mode, 'polling');
  assert.equal(typeof status.errors, 'number');
  assert.equal(typeof status.skipped, 'number');
  assert.equal(status.lastEventAt, null);
  watcher.stop();
});

test('轮询模式：目录出现后写入新文件也能触发 onChange', async () => {
  const base = await makeTmpDir();
  const dir = path.join(base, 'later-kb');
  let calls = 0;
  const watcher = track(
    createWatcher({ root: dir, onChange: () => { calls += 1; }, debounceMs: 10, pollMs: 40, verifyMs: 60000 }),
  );
  watcher.start();
  assert.equal(watcher.status().mode, 'polling');

  await fs.mkdir(path.join(dir, 'raw'), { recursive: true });
  await fs.writeFile(path.join(dir, 'raw', 'a.md'), '# a\n');
  await sleep(250); // 第一次成功读取只建立基线
  assert.equal(calls, 0);

  await fs.writeFile(path.join(dir, 'raw', 'b.md'), '# b\n');
  await waitFor(() => calls > 0);
  await sleep(100);
  assert.equal(calls, 1);
  watcher.stop();
});

test('status() 字段形状固定', async () => {
  const dir = await makeTmpDir();
  const watcher = track(createWatcher({ root: dir, onChange: () => {} }));
  const status = watcher.status();
  assert.deepEqual(Object.keys(status).sort(), ['errors', 'lastEventAt', 'mode', 'skipped']);
  assert.ok(status.mode === 'ok' || status.mode === 'polling');
  assert.ok(status.lastEventAt === null || typeof status.lastEventAt === 'string');
  assert.equal(typeof status.errors, 'number');
  assert.equal(typeof status.skipped, 'number');
  watcher.stop();
});

test('重复 start() 不会重复注册监听（onChange 仍只回调一次）', async () => {
  const dir = await makeTmpDir();
  let calls = 0;
  const watcher = track(
    createWatcher({ root: dir, onChange: () => { calls += 1; }, debounceMs: 60, verifyMs: 60000, pollMs: 60000 }),
  );
  watcher.start();
  watcher.start();
  await fs.writeFile(path.join(dir, 'concept-e.md'), '# e\n');
  await waitFor(() => calls > 0);
  await sleep(200);
  assert.equal(calls, 1);
  watcher.stop();
});

// ------------------------------------------------------------------ verifyMs 默认值

/**
 * 在 `fn()` 期间捕获 `setInterval` 的间隔（把定时器换成不落地的句柄）。
 * @param {() => any} fn
 * @returns {{ delays:number[], result:any }}
 */
function captureIntervals(fn) {
  const original = globalThis.setInterval;
  /** @type {number[]} */
  const delays = [];
  globalThis.setInterval = /** @type {any} */ ((_handler, ms) => {
    delays.push(ms);
    return { unref() {}, ref() {} };
  });
  try {
    return { delays, result: fn() };
  } finally {
    globalThis.setInterval = original;
  }
}

test('verifyMs 默认 5000（原子写之后不会等 30s 才靠指纹兜底）', async () => {
  const dir = await makeTmpDir();
  // pollMs 拉到很大，确保捕获到的是 verify 定时器而不是轮询定时器
  const watcher = track(createWatcher({ root: dir, onChange: () => {}, pollMs: 600000 }));
  const captured = captureIntervals(() => watcher.start());
  watcher.stop();
  assert.deepEqual(captured.delays, [5000]);
});

test('verifyMs 传了就按传入值注册', async () => {
  const dir = await makeTmpDir();
  const watcher = track(createWatcher({ root: dir, onChange: () => {}, verifyMs: 1234, pollMs: 600000 }));
  const captured = captureIntervals(() => watcher.start());
  watcher.stop();
  assert.deepEqual(captured.delays, [1234]);
});
