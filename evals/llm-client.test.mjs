/**
 * llm-client.test.mjs — `evals/llm-client.mjs` 的单元测试（本地假 fetch，不联网）。
 *
 *   node --test --no-warnings evals/llm-client.test.mjs
 *
 * 覆盖：正常 SSE 文本与 usage、finish_reason:'length' → max-tokens、HTTP 429 →
 * error finish（failure.status=429）、图片消息 → image_url data URL、system 消息前置，
 * 以及网络错误 / 无 finish_reason / 未知 finish_reason 的兜底。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_BASE_URL, createEvalClient } from './llm-client.mjs';

/**
 * 假 SSE 响应：body 是异步生成器（字符切块，跨行边界也测到）。
 * @param {any[]} events 每条会序列化成一行 `data: ...`
 * @param {{ status?: number, ok?: boolean, chunkSize?: number }} [options]
 */
function sseResponse(events, { status = 200, ok = status >= 200 && status < 300, chunkSize = 17 } = {}) {
  const text = events
    .map((event) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`)
    .join('');
  return {
    ok,
    status,
    headers: new Map([['content-type', 'text/event-stream']]),
    async *body() {
      for (let i = 0; i < text.length; i += chunkSize) yield text.slice(i, i + chunkSize);
    },
    text: async () => text
  };
}

/** @param {any} response */
function fakeFetch(response) {
  /** @type {{ url: string, init: any }[]} */
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    if (response instanceof Error) throw response;
    return response;
  };
  return { impl, calls };
}

/** 收集流里的全部 chunk。 @param {AsyncGenerator<any>} stream */
async function collect(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

/** @param {any[]} chunks */
function textOf(chunks) {
  return chunks
    .filter((chunk) => chunk.type === 'text-delta')
    .map((chunk) => chunk.text)
    .join('');
}

/** @param {any[]} chunks */
function finishOf(chunks) {
  return chunks.find((chunk) => chunk.type === 'finish')?.reason;
}

test('正常 SSE：文本拼接、usage、stop，请求体与鉴权头正确', async () => {
  const response = sseResponse([
    { choices: [{ delta: { content: '你' } }] },
    { choices: [{ delta: { content: '' } }] }, // 空增量应被忽略
    { choices: [{ delta: { content: '好，' } }] },
    { choices: [{ delta: { content: '世界' } }] },
    { usage: { prompt_tokens: 12, completion_tokens: 7 } },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
    '[DONE]'
  ]);
  const { impl, calls } = fakeFetch(response);
  const client = createEvalClient({ apiKey: 'test-key', model: 'deepseek/demo', fetchImpl: impl });

  const chunks = await collect(
    client.stream({ system: '系统提示', messages: [{ role: 'user', content: '你好' }], maxTokens: 123 })
  );

  assert.equal(textOf(chunks), '你好，世界');
  const usage = chunks.find((chunk) => chunk.type === 'usage');
  assert.deepEqual(usage.usage, { inputTokens: 12, outputTokens: 7 });
  assert.deepEqual(finishOf(chunks), { kind: 'stop' });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${DEFAULT_BASE_URL}/chat/completions`);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.authorization, 'Bearer test-key');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, 'deepseek/demo');
  assert.equal(body.stream, true);
  assert.deepEqual(body.stream_options, { include_usage: true });
  assert.equal(body.max_tokens, 123);
  assert.deepEqual(body.messages, [
    { role: 'system', content: '系统提示' },
    { role: 'user', content: '你好' }
  ]);
});

test("finish_reason: 'length' → finish.kind = 'max-tokens'", async () => {
  const response = sseResponse([
    { choices: [{ delta: { content: '被截断的回答' } }] },
    { choices: [{ delta: {}, finish_reason: 'length' }] },
    { usage: { prompt_tokens: 5, completion_tokens: 1200 } },
    '[DONE]'
  ]);
  const { impl } = fakeFetch(response);
  const client = createEvalClient({ apiKey: 'k', model: 'm', fetchImpl: impl });

  const chunks = await collect(client.stream({ messages: [{ role: 'user', content: '写长一点' }] }));
  assert.equal(textOf(chunks), '被截断的回答');
  assert.deepEqual(finishOf(chunks), { kind: 'max-tokens' });
});

test('HTTP 429 → 单个 error finish（failure.status=429），不抛异常', async () => {
  const response = {
    ok: false,
    status: 429,
    headers: new Map(),
    body: null,
    text: async () => '{"error":{"message":"rate limited"}}'
  };
  const { impl, calls } = fakeFetch(response);
  const client = createEvalClient({ apiKey: 'k', model: 'm', fetchImpl: impl });

  const chunks = await collect(client.stream({ messages: [{ role: 'user', content: 'hi' }] }));
  assert.equal(chunks.filter((chunk) => chunk.type === 'finish').length, 1);
  const reason = finishOf(chunks);
  assert.equal(reason.kind, 'error');
  assert.equal(reason.failure.status, 429);
  assert.equal(reason.failure.code, 'http_429');
  assert.match(reason.failure.message, /rate limited/);
  assert.equal(calls.length, 1);
});

test('图片消息 → image_url data URL；Uint8Array 也可；system 在最前', async () => {
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02, 0x03]);
  const response = sseResponse([{ choices: [{ delta: { content: '看到图片' } }] }, '[DONE]']);
  const { impl, calls } = fakeFetch(response);
  const client = createEvalClient({ apiKey: 'k', model: 'm', fetchImpl: impl });

  await collect(
    client.stream({
      system: 'SYS',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: '看图' },
            { type: 'image', attachment: { bytes, mediaType: 'image/png' } },
            { type: 'image', attachment: { bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/jpeg' } }
          ]
        }
      ]
    })
  );

  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.messages[0].role, 'system');
  assert.equal(body.messages[0].content, 'SYS');
  assert.deepEqual(body.messages[1].content, [
    { type: 'text', text: '看图' },
    {
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${bytes.toString('base64')}` }
    },
    {
      type: 'image_url',
      image_url: { url: `data:image/jpeg;base64,${Buffer.from([1, 2, 3]).toString('base64')}` }
    }
  ]);
});

test('网络错误 → error finish（带 code），不抛异常', async () => {
  const error = Object.assign(new Error('连接被重置'), { code: 'ECONNRESET' });
  const { impl } = fakeFetch(error);
  const client = createEvalClient({ apiKey: 'k', model: 'm', fetchImpl: impl });

  const chunks = await collect(client.stream({ messages: [{ role: 'user', content: 'hi' }] }));
  const reason = finishOf(chunks);
  assert.equal(reason.kind, 'error');
  assert.equal(reason.failure.code, 'ECONNRESET');
  assert.match(reason.failure.message, /连接被重置/);
});

test('流结束没给 finish_reason → stop', async () => {
  const response = sseResponse([{ choices: [{ delta: { content: '半截' } }] }]);
  const { impl } = fakeFetch(response);
  const client = createEvalClient({ apiKey: 'k', model: 'm', fetchImpl: impl });

  const chunks = await collect(client.stream({ messages: [{ role: 'user', content: 'hi' }] }));
  assert.equal(textOf(chunks), '半截');
  assert.deepEqual(finishOf(chunks), { kind: 'stop' });
});

test('未知 finish_reason（tool_calls）→ 按 stop 处理', async () => {
  const response = sseResponse([{ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }, '[DONE]']);
  const { impl } = fakeFetch(response);
  const client = createEvalClient({ apiKey: 'k', model: 'm', fetchImpl: impl });

  const chunks = await collect(client.stream({ messages: [{ role: 'user', content: 'hi' }] }));
  assert.deepEqual(finishOf(chunks), { kind: 'stop' });
});
