/**
 * `lib/host/queue.js` 的单元测试（约定 §5.4）。
 *
 * 覆盖：串行性（10 个随机延迟任务的完成顺序 = 提交顺序）、失败隔离
 * （一个任务抛错不影响后续、错误原样抛给调用者）、status() 运行中/空闲值、
 * onIdle()（有任务在跑时等待、已空闲时立即 resolve）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createWriteQueue } from '../lib/host/queue.js';

/** @param {number} ms */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 让出到宏任务，确保已排队的微任务都跑过 */
function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

const NOOP_LOGGER = { info() {}, warn() {}, error() {} };

test('10 个随机延迟任务：完成顺序与提交顺序一致，返回值原样透传', async () => {
  const queue = createWriteQueue({ logger: NOOP_LOGGER });
  /** @type {number[]} */
  const finished = [];

  const promises = [];
  for (let i = 0; i < 10; i += 1) {
    promises.push(
      queue.run(
        async () => {
          // 随机延迟：串行队列不该被它打乱顺序
          await sleep(Math.floor(Math.random() * 15));
          finished.push(i);
          return i * 2;
        },
        { label: `task-${i}` },
      ),
    );
  }

  const values = await Promise.all(promises);
  assert.deepEqual(finished, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(values, [0, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
});

test('严格串行：同一时刻只有一个任务在执行，不重叠', async () => {
  const queue = createWriteQueue({ logger: NOOP_LOGGER });
  let active = 0;
  let maxActive = 0;

  await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      queue.run(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await sleep(1 + (i % 3));
        active -= 1;
        return i;
      }),
    ),
  );

  assert.equal(maxActive, 1);
  assert.equal(queue.status().busy, false);
});

test('任务抛错：错误原样抛给调用者，队列继续处理后续任务', async () => {
  const queue = createWriteQueue({ logger: NOOP_LOGGER });
  const boom = new Error('写入失败');
  boom.code = 'WIKI_INVALID_PAGE';

  const failing = queue.run(async () => {
    await sleep(1);
    throw boom;
  }, { label: 'bad-write' });

  const after = queue.run(() => 'after-1', { label: 'good-write' });
  const after2 = queue.run(async () => 'after-2');

  await assert.rejects(failing, (err) => err === boom);
  assert.equal(await after, 'after-1');
  assert.equal(await after2, 'after-2');

  const status = queue.status();
  assert.equal(status.completed, 2);
  assert.equal(status.failed, 1);
  assert.equal(status.pending, 0);
  assert.equal(status.running, null);
  assert.equal(status.busy, false);
});

test('同步函数：同步返回、同步抛错都按契约处理', async () => {
  const queue = createWriteQueue({ logger: NOOP_LOGGER });
  assert.equal(await queue.run(() => 42), 42);

  const syncBoom = new Error('同步失败');
  let caught = null;
  try {
    await queue.run(() => {
      throw syncBoom;
    });
  } catch (err) {
    caught = err;
  }
  assert.equal(caught, syncBoom);

  // 队列仍然可用
  assert.equal(await queue.run(() => 'still-alive'), 'still-alive');
  assert.equal(queue.status().failed, 1);
});

test('status()：运行中反映 running/pending，空闲时为 null/0', async () => {
  const queue = createWriteQueue({ logger: NOOP_LOGGER });
  assert.deepEqual(queue.status(), {
    busy: false,
    pending: 0,
    running: null,
    completed: 0,
    failed: 0,
  });

  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = resolve;
  });

  const first = queue.run(
    async () => {
      await gate;
      return 'first';
    },
    { label: 'write-page' },
  );
  const second = queue.run(() => 'second', { label: 'reindex' });

  // 刚提交、尚未开始：两个都在 pending 里
  const queued = queue.status();
  assert.equal(queued.busy, true);
  assert.equal(queued.pending, 2);
  assert.equal(queued.running, null);

  await tick();
  const running = queue.status();
  assert.equal(running.busy, true);
  assert.equal(running.running, 'write-page');
  assert.equal(running.pending, 1);

  release();
  assert.equal(await first, 'first');
  assert.equal(await second, 'second');

  const idle = queue.status();
  assert.deepEqual(idle, {
    busy: false,
    pending: 0,
    running: null,
    completed: 2,
    failed: 0,
  });
});

test('未提供 label 时 running 回落到 "queued"，不返回 null 冒充空闲', async () => {
  const queue = createWriteQueue({ logger: NOOP_LOGGER });
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const promise = queue.run(async () => {
    await gate;
  });
  await tick();
  assert.equal(queue.status().running, 'queued');
  release();
  await promise;
  assert.equal(queue.status().running, null);
});

test('onIdle()：有任务在跑时等它跑完（含失败任务）', async () => {
  const queue = createWriteQueue({ logger: NOOP_LOGGER });
  /** @type {string[]} */
  const log = [];

  const first = queue.run(async () => {
    await sleep(5);
    log.push('first');
  });
  const second = queue.run(async () => {
    await sleep(5);
    log.push('second');
    throw new Error('第二个任务失败');
  });
  const third = queue.run(() => {
    log.push('third');
  });

  await Promise.all([first, second.catch(() => {}), third]);
  await queue.onIdle();
  assert.deepEqual(log, ['first', 'second', 'third']);
  assert.equal(queue.status().pending, 0);

  // 已经空闲时立即 resolve
  const immediate = await Promise.race([queue.onIdle().then(() => 'idle'), sleep(50).then(() => 'timeout')]);
  assert.equal(immediate, 'idle');
});

test('onIdle() 在任务提交后立即注册也会等全部完成', async () => {
  const queue = createWriteQueue({ logger: NOOP_LOGGER });
  let done = 0;
  for (let i = 0; i < 5; i += 1) {
    queue.run(async () => {
      await sleep(2);
      done += 1;
    });
  }
  await queue.onIdle();
  assert.equal(done, 5);
  assert.equal(queue.status().busy, false);
});

test('非函数入参：reject TypeError，队列状态不受影响', async () => {
  const queue = createWriteQueue({ logger: NOOP_LOGGER });
  await assert.rejects(queue.run(/** @type {any} */ (null)), TypeError);
  assert.equal(queue.status().pending, 0);
  assert.equal(queue.status().busy, false);
  assert.equal(await queue.run(() => 'ok'), 'ok');
});

test('默认 logger（不传）也能工作，失败不产生未处理拒绝', async () => {
  const queue = createWriteQueue();
  const failed = queue.run(() => {
    throw new Error('no logger');
  });
  await assert.rejects(failed);
  assert.equal(await queue.run(() => 'ok'), 'ok');
});
