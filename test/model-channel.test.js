/**
 * model-channel.test.js — 「DSH 会话优先」的模型通道让行规则。
 *
 * 不涉及真实宿主：isDshBusy / isAgentOwned / subscribe 全部用桩。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createModelChannel } from '../lib/host/model-channel.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('DSH 空闲：拿到通道、可释放；release 幂等', async () => {
  const channel = createModelChannel({ isDshBusy: () => false });
  assert.deepEqual(channel.status(), { active: 0, waiting: 0 });
  const first = await channel.acquire('deepseek-account');
  assert.equal(first.signal.aborted, false);
  assert.deepEqual(channel.status(), { active: 1, waiting: 0 });
  first.release();
  first.release();
  assert.deepEqual(channel.status(), { active: 0, waiting: 0 });
});

test('DSH 正忙：交互式请求立即拒绝（可重试），不占用通道', async () => {
  const channel = createModelChannel({ isDshBusy: (provider) => provider === 'deepseek-account' });
  await assert.rejects(
    channel.acquire('deepseek-account', undefined, { interactive: true }),
    (err) => err.code === 'LLM_CHANNEL_BUSY' && err.retryable === true && /不抢占/.test(err.message)
  );
  assert.deepEqual(channel.status(), { active: 0, waiting: 0 });
  // 不同渠道不冲突，照常放行
  const other = await channel.acquire('aliyun', undefined, { interactive: true });
  assert.equal(other.signal.aborted, false);
  other.release();
});

test('DSH 正忙：后台请求排队，DSH 空闲后自动放行', async () => {
  let busy = true;
  let listener = null;
  const channel = createModelChannel({
    isDshBusy: () => busy,
    subscribe: (fn) => {
      listener = fn;
      return () => {
        listener = null;
      };
    },
  });
  const pending = channel.acquire('deepseek-account');
  assert.deepEqual(channel.status(), { active: 0, waiting: 1 });
  busy = false;
  listener();
  const lease = await pending;
  assert.equal(lease.signal.aborted, false);
  assert.deepEqual(channel.status(), { active: 1, waiting: 0 });
  lease.release();
});

test('排队中调用方取消：立刻以 LLM_ABORTED 拒绝并移出队列', async () => {
  const controller = new AbortController();
  let notify = null;
  const channel = createModelChannel({
    isDshBusy: () => true,
    subscribe: (fn) => {
      notify = fn;
    },
  });
  const pending = channel.acquire('deepseek-account', controller.signal);
  assert.equal(channel.status().waiting, 1);
  controller.abort();
  await assert.rejects(pending, (err) => err.code === 'LLM_ABORTED' && err.retryable === false);
  assert.deepEqual(channel.status(), { active: 0, waiting: 0 });
  if (notify) notify(); // 取消后通知不应抛错
});

test('调用中 DSH 启动会话：星图请求的 signal 以 LLM_CHANNEL_YIELDED 中止', async () => {
  let busy = false;
  let listener = null;
  const channel = createModelChannel({
    isDshBusy: () => busy,
    subscribe: (fn) => {
      listener = fn;
    },
  });
  const lease = await channel.acquire('deepseek-account');
  assert.equal(lease.signal.aborted, false);
  busy = true;
  listener();
  assert.equal(lease.signal.aborted, true);
  assert.equal(lease.signal.reason.code, 'LLM_CHANNEL_YIELDED');
  assert.equal(lease.signal.reason.retryable, true);
  lease.release();
  assert.deepEqual(channel.status(), { active: 0, waiting: 0 });
});

test('DSH Agent 自己的工具调用：即使 DSH 忙也直接放行，且不会被中止', async () => {
  let busy = true;
  let listener = null;
  const channel = createModelChannel({
    isDshBusy: () => busy,
    isAgentOwned: () => true,
    subscribe: (fn) => {
      listener = fn;
    },
  });
  const lease = await channel.acquire('deepseek-account', undefined, { interactive: true });
  assert.equal(lease.signal.aborted, false);
  listener();
  assert.equal(lease.signal.aborted, false, 'Agent 等待的工具调用不应被让行规则中止');
  lease.release();
});

test('dispose：中止在跑的请求、拒绝排队请求，之后 acquire 直接失败', async () => {
  let busy = true;
  let listener = null;
  const channel = createModelChannel({
    isDshBusy: () => busy,
    subscribe: (fn) => {
      listener = fn;
    },
  });
  const waiting = channel.acquire('deepseek-account');
  busy = false;
  listener();
  const lease = await waiting;
  // DSH 开始忙：在跑的请求被中止，新请求进入排队。
  busy = true;
  listener();
  const waiting2 = channel.acquire('deepseek-account');
  channel.dispose();
  await assert.rejects(waiting2, (err) => err.code === 'LLM_CHANNEL_DISPOSED');
  assert.equal(lease.signal.aborted, true);
  await assert.rejects(channel.acquire('deepseek-account'), (err) => err.code === 'LLM_CHANNEL_DISPOSED');
  assert.deepEqual(channel.status(), { active: 0, waiting: 0 });
});

test('isDshBusy 抛错时按空闲处理，不阻断插件调用', async () => {
  const channel = createModelChannel({
    isDshBusy: () => {
      throw new Error('agents 服务异常');
    },
  });
  const lease = await channel.acquire('deepseek-account');
  assert.equal(lease.signal.aborted, false);
  lease.release();
});
