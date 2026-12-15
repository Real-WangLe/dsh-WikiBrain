/**
 * llm.test.js — `lib/host/llm.js` 的单元测试（M0b）。
 *
 * 用假的 `llm.stream()`（async generator 按脚本产出 chunk 或抛错）和假的
 * `agentDefaultModel`，不触碰任何宿主包与真实网络。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createLlm } from '../lib/host/llm.js'
import { createModelChannel } from '../lib/host/model-channel.js'

// ---------------------------------------------------------------- 测试夹具

const DEFAULT_SELECTION = { provider: 'deepseek', model: 'deepseek-v4.1-flash' }

function fakeModel(selection = DEFAULT_SELECTION) {
  return { currentSelection: () => selection }
}

/** 每次调用取一个 behavior（用尽后复用最后一个），记录传入的 options。 */
function fakeLlm(behaviors) {
  const calls = []
  let index = 0
  return {
    calls,
    stream(options) {
      calls.push(options)
      const behavior = behaviors[Math.min(index, behaviors.length - 1)]
      index += 1
      return behavior(options)
    },
  }
}

/** 把一组 chunk（或 Error）按顺序吐出的 async generator 工厂。 */
function scripted(items) {
  return async function* () {
    for (const item of items) {
      if (item instanceof Error) throw item
      yield item
    }
  }
}

/** 正常文本流：block-start → text-delta → block-end → usage → finish。 */
function textStream({ text = '', usage = null, finish = { kind: 'stop' } } = {}) {
  const chunks = [{ type: 'block-start', index: 0, blockType: 'text' }]
  if (text) chunks.push({ type: 'text-delta', index: 0, text })
  chunks.push({ type: 'block-end', index: 0, block: { type: 'text', text } })
  if (usage) chunks.push({ type: 'usage', usage })
  if (finish) chunks.push({ type: 'finish', reason: finish })
  return scripted(chunks)
}

/** 流里直接抛错（模拟适配器/传输层失败）。 */
function thrown(extra = {}) {
  return async function* () {
    const err = new Error(extra.message || 'boom')
    if (extra.status !== undefined) err.status = extra.status
    if (extra.code !== undefined) err.code = extra.code
    throw err
  }
}

/** 只产出一个 finish（模拟宿主已归一的失败/中止结束原因）。 */
function finishWith(reason) {
  return async function* () {
    yield { type: 'finish', reason }
  }
}

/** 一直挂起，直到 options.signal 被 abort 时 reject（模拟真实适配器）。 */
function hang(options) {
  return (async function* () {
    await new Promise((resolve, reject) => {
      const onAbort = () => {
        const err = new Error('The operation was aborted')
        err.name = 'AbortError'
        reject(err)
      }
      if (options.signal.aborted) {
        onAbort()
        return
      }
      options.signal.addEventListener('abort', onAbort, { once: true })
    })
    yield { type: 'finish', reason: { kind: 'stop' } }
  })()
}

function fakeLogger() {
  const warns = []
  return {
    warns,
    warn(...args) {
      warns.push(args)
    },
    info() {},
    error() {},
  }
}

function collectingSleep(sleeps) {
  return async (ms) => {
    sleeps.push(ms)
  }
}

/** 创建一个测试客户端。 */
function makeClient(llm, { selection = DEFAULT_SELECTION, sleeps = [], logger } = {}) {
  return createLlm({
    llm,
    agentDefaultModel: fakeModel(selection),
    logger,
    sleep: collectingSleep(sleeps),
  })
}

// ---------------------------------------------------------------- 正常路径

test('正常调用：汇编 text/usage、finish=stop、不设 purpose、透传 system/maxTokens', async () => {
  const sleeps = []
  const llm = fakeLlm([
    textStream({
      text: '你好，世界',
      usage: { inputTokens: 12, outputTokens: 34, totalTokens: 46 },
      finish: { kind: 'stop' },
    }),
  ])
  const client = makeClient(llm, { sleeps })
  const messages = [{ role: 'user', content: '打个招呼' }]

  const result = await client.call({ system: '你是助手', messages, maxTokens: 256 })

  assert.deepEqual(result, {
    text: '你好，世界',
    json: undefined,
    usage: { input: 12, output: 34 },
    finishKind: 'stop',
    truncated: false,
    maxTokens: 256,
    attempts: 1,
    continuations: 0,
  })
  assert.equal(llm.calls.length, 1)
  const options = llm.calls[0]
  assert.equal(options.provider, 'deepseek')
  assert.equal(options.model, 'deepseek-v4.1-flash')
  assert.equal(options.system, '你是助手')
  assert.equal(options.maxTokens, 256)
  // 宿主适配器要求 content 是内容块数组：字符串会被包成 [{ type: 'text', text }]
  assert.deepEqual(options.messages, [{ role: 'user', content: [{ type: 'text', text: '打个招呼' }] }])
  assert.equal('purpose' in options, false, '不应设 purpose')
  assert.ok(options.signal instanceof AbortSignal)
  assert.equal(options.signal.aborted, true, '调用结束后应主动中止传输信号，避免悬挂请求占住网关')
  assert.deepEqual(sleeps, [])
})

test('不传 maxTokens：适配器收不到上限，结果与截断判定用宿主默认输出上限', async () => {
  const seen = []
  const llm = {
    resolveModelInfo: async () => ({ defaultMaxTokens: 8000 }),
    stream(options) {
      seen.push(options)
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: '{"pages":[{"id":"concept/a"}' }
        yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 7900 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const client = makeClient(llm)

  // 正常收尾：不传上限 + 结果带上宿主默认（给界面/诊断用）
  const ok = {
    ...llm,
    stream(options) {
      seen.push(options)
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: '{"ok":true}' }
        yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 20 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const normal = await makeClient(ok).call({ messages: [], json: true })
  assert.equal('maxTokens' in seen[0], false, '没给上限就不该向适配器传 maxTokens')
  assert.equal(normal.maxTokens, 8000)
  assert.equal(normal.truncated, false)

  // 输出逼近宿主默认上限 + JSON 不完整 → 判为截断，错误里带输出量与上限
  await assert.rejects(client.call({ messages: [], json: true }), (err) => {
    assert.equal(err.code, 'LLM_BAD_JSON')
    assert.equal(err.truncated, true)
    assert.equal(err.outputTokens, 7900)
    assert.equal(err.maxTokens, 8000)
    return true
  })
})

test('限流连续两次：退避走 2000/8000，而不是普通错误的 300/900', async () => {
  const sleeps = []
  const llm = fakeLlm([thrown({ status: 429, message: 'rate limited' })])
  const client = makeClient(llm, { sleeps })
  await assert.rejects(client.call({ messages: [] }), (err) => {
    assert.equal(err.code, 'LLM_RETRYABLE')
    assert.equal(err.rateLimited, true)
    assert.equal(err.status, 429)
    return true
  })
  assert.deepEqual(sleeps, [2000, 8000])
})

test('system / maxTokens 为空时不传给适配器；忽略 reasoning-delta 等无关 chunk', async () => {
  const llm = fakeLlm([
    scripted([
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'reasoning-delta', index: 1, text: '思考' },
      { type: 'text-delta', index: 0, text: '答' },
      { type: 'tool-call-delta', index: 2, id: 'call-1', argumentsDelta: '{}' },
      { type: 'block-end', index: 0, block: { type: 'text', text: '答' } },
      { type: 'finish', reason: { kind: 'tool-calls' } },
    ]),
  ])
  const client = makeClient(llm)

  const result = await client.call({ messages: [] })

  assert.equal(result.text, '答')
  assert.equal(result.finishKind, 'tool-calls')
  assert.deepEqual(result.usage, { input: 0, output: 0 })
  assert.equal('system' in llm.calls[0], false)
  assert.equal('maxTokens' in llm.calls[0], false)
})

test('finish=max-tokens → truncated=true 且不抛错', async () => {
  const client = makeClient(
    fakeLlm([textStream({ text: '写到一半', finish: { kind: 'max-tokens' } })]),
  )

  const result = await client.call({ messages: [], maxTokens: 16 })

  assert.equal(result.finishKind, 'max-tokens')
  assert.equal(result.truncated, true)
  assert.equal(result.attempts, 1)
})

// ---------------------------------------------------------------- 失败分级与重试

test('429 可重试：第一次失败、第二次成功，attempts=2，走限流的长退避 2000ms', async () => {
  const sleeps = []
  const llm = fakeLlm([
    thrown({ status: 429, message: 'rate limited' }),
    textStream({ text: '重试成功', usage: { inputTokens: 1, outputTokens: 2 } }),
  ])
  const client = makeClient(llm, { sleeps })

  const result = await client.call({ messages: [] })

  assert.equal(result.text, '重试成功')
  assert.equal(result.attempts, 2)
  // 限流单独用长退避：短退避会继续挤占同一账号/网关的槽位（会拖住其它会话）。
  assert.deepEqual(sleeps, [2000])
  assert.equal(llm.calls.length, 2)
})

test('可重试错误连续 3 次：抛 LLM_RETRYABLE，attempts=3，退避 300/900', async () => {
  const sleeps = []
  const client = makeClient(
    fakeLlm([
      thrown({ status: 503, message: 'upstream down' }),
      thrown({ status: 503, message: 'upstream down' }),
      thrown({ status: 503, message: 'upstream down' }),
    ]),
    { sleeps },
  )

  await assert.rejects(client.call({ messages: [] }), (err) => {
    assert.equal(err.code, 'LLM_RETRYABLE')
    assert.equal(err.retryable, true)
    assert.equal(err.attempts, 3)
    return true
  })
  assert.deepEqual(sleeps, [300, 900])
})

test('finish=error 且 failure 为 500 → 可重试；网络码 ECONNRESET 同样可重试', async () => {
  const sleeps = []
  const finish500 = finishWith({
    kind: 'error',
    failure: { status: 500, code: 'server_error', message: 'boom' },
  })
  const networkReset = thrown({ code: 'ECONNRESET', message: 'socket hang up' })
  const llm = fakeLlm([finish500, networkReset, textStream({ text: '好' })])
  const client = makeClient(llm, { sleeps })

  const result = await client.call({ messages: [] })

  assert.equal(result.text, '好')
  assert.equal(result.attempts, 3)
  assert.deepEqual(sleeps, [300, 900])
})

test('不可重试（400）：立即抛 LLM_FATAL，attempts=1，不 sleep', async () => {
  const sleeps = []
  const llm = fakeLlm([thrown({ status: 400, message: 'bad request' })])
  const client = makeClient(llm, { sleeps })

  await assert.rejects(client.call({ messages: [] }), (err) => {
    assert.equal(err.code, 'LLM_FATAL')
    assert.equal(err.retryable, false)
    assert.equal(err.attempts, 1)
    return true
  })
  assert.deepEqual(sleeps, [])
  assert.equal(llm.calls.length, 1)
})

// ---------------------------------------------------------------- 超时与取消

test('超时：timeoutMs=30 时抛 LLM_TIMEOUT，重试 3 次后仍超时', async () => {
  const sleeps = []
  const client = makeClient(fakeLlm([hang]), { sleeps })

  // AbortSignal.timeout 的定时器在 Node 里是 unref 的：测试进程没有其它句柄时
  // 事件循环会先重试结束，这里挂一个 ref 的定时器保证超时能真正触发。
  const keepAlive = setTimeout(() => {}, 2000)
  try {
    await assert.rejects(client.call({ messages: [], timeoutMs: 30 }), (err) => {
      assert.equal(err.code, 'LLM_TIMEOUT')
      assert.equal(err.retryable, true)
      assert.equal(err.attempts, 3)
      return true
    })
  } finally {
    clearTimeout(keepAlive)
  }
  assert.deepEqual(sleeps, [300, 900])
})

test('调用方 signal 已 abort：不发起调用，直接抛 LLM_ABORTED', async () => {
  const llm = fakeLlm([textStream({ text: '不应发生' })])
  const client = makeClient(llm)
  const controller = new AbortController()
  controller.abort()

  await assert.rejects(client.call({ messages: [], signal: controller.signal }), (err) => {
    assert.equal(err.code, 'LLM_ABORTED')
    assert.equal(err.retryable, false)
    assert.equal(err.attempts, 0)
    return true
  })
  assert.equal(llm.calls.length, 0)
})

test('调用中途被调用方 abort：抛 LLM_ABORTED 且不重试', async () => {
  const sleeps = []
  const llm = fakeLlm([hang])
  const client = makeClient(llm, { sleeps })
  const controller = new AbortController()

  const pending = client.call({ messages: [], signal: controller.signal })
  setTimeout(() => controller.abort(), 10)

  await assert.rejects(pending, (err) => {
    assert.equal(err.code, 'LLM_ABORTED')
    assert.equal(err.retryable, false)
    return true
  })
  assert.equal(llm.calls.length, 1)
  assert.deepEqual(sleeps, [])
})

// ---------------------------------------------------------------- JSON 抽取

test('json 模式：纯 JSON 对象与数组', async () => {
  const client = makeClient(fakeLlm([textStream({ text: '{"verdict":"ok","steps":[{"text":"a","cite":["concept/x"]}]}' })]))
  const object = await client.call({ messages: [], json: true })
  assert.deepEqual(object.json, {
    verdict: 'ok',
    steps: [{ text: 'a', cite: ['concept/x'] }],
  })

  const arrayClient = makeClient(fakeLlm([textStream({ text: '[1,{"x":2},"}"]' })]))
  const array = await arrayClient.call({ messages: [], json: true })
  assert.deepEqual(array.json, [1, { x: 2 }, '}'])
})

test('json 模式：剥 ```json 围栏，且容忍前后说明文字', async () => {
  const fenced = makeClient(fakeLlm([textStream({ text: '```json\n{"ok":true}\n```' })]))
  assert.deepEqual((await fenced.call({ messages: [], json: true })).json, { ok: true })

  const prose = makeClient(
    fakeLlm([textStream({ text: '检索结果如下：\n```json\n{"a":1,"b":[2,3]}\n```\n以上。' })]),
  )
  assert.deepEqual((await prose.call({ messages: [], json: true })).json, { a: 1, b: [2, 3] })

  const inline = makeClient(fakeLlm([textStream({ text: '结果：``` {"ok":1} ```完' })]))
  assert.deepEqual((await inline.call({ messages: [], json: true })).json, { ok: 1 })
})

test('json 模式：字符串里的 `}`、转义引号与反斜杠不影响括号配对', async () => {
  const text = '{"text":"含 } 与 \\"引号\\" 和 \\\\ 反斜杠","tail":[1,2]}'
  const client = makeClient(fakeLlm([textStream({ text })]))

  const result = await client.call({ messages: [], json: true })

  assert.deepEqual(result.json, {
    text: '含 } 与 "引号" 和 \\ 反斜杠',
    tail: [1, 2],
  })
  assert.equal(result.text, text)
})

test('json 模式：非法 JSON 抛 LLM_BAD_JSON，err.raw 截断到 2000 字符', async () => {
  const text = `说明${'x'.repeat(3000)}{oops}`
  const client = makeClient(fakeLlm([textStream({ text })]))

  await assert.rejects(client.call({ messages: [], json: true }), (err) => {
    assert.equal(err.code, 'LLM_BAD_JSON')
    assert.equal(err.retryable, false)
    assert.equal(typeof err.raw, 'string')
    assert.equal(err.raw.length, 2000)
    assert.equal(err.raw, text.slice(0, 2000))
    return true
  })
})

test('json 解析失败且输出逼近 maxTokens → err.truncated=true', async () => {
  const client = makeClient(
    fakeLlm([
      textStream({
        text: '{"a":',
        usage: { inputTokens: 10, outputTokens: 96 },
        finish: { kind: 'stop' },
      }),
    ]),
  )

  await assert.rejects(client.call({ messages: [], maxTokens: 100, json: true }), (err) => {
    assert.equal(err.code, 'LLM_BAD_JSON')
    assert.equal(err.truncated, true)
    return true
  })
})

// ---------------------------------------------------------------- 截断续写

test('json 模式被截断 → 自动续写拼接后续分片并解析成功', async () => {
  const llm = fakeLlm([
    textStream({
      text: '{"frontmatter":{"title":"分页"},"body":"前半段',
      usage: { inputTokens: 100, outputTokens: 6000 },
      finish: { kind: 'max-tokens' },
    }),
    textStream({
      text: '后半段"}',
      usage: { inputTokens: 120, outputTokens: 30 },
      finish: { kind: 'stop' },
    }),
  ])
  const client = makeClient(llm)
  const messages = [{ role: 'user', content: '写一页' }]

  const result = await client.call({
    system: '你是写作者',
    messages,
    maxTokens: 6000,
    json: true,
    maxContinuations: 1,
  })

  assert.equal(result.text, '{"frontmatter":{"title":"分页"},"body":"前半段后半段"}')
  assert.deepEqual(result.json, { frontmatter: { title: '分页' }, body: '前半段后半段' })
  assert.equal(result.continuations, 1)
  assert.equal(result.attempts, 2)
  assert.deepEqual(result.usage, { input: 220, output: 6030 })
  assert.equal(llm.calls.length, 2)
  const secondMessages = llm.calls[1].messages
  assert.equal(secondMessages.length, 3, '原对话 + 半截 assistant 输出 + 续写指令')
  assert.equal(secondMessages[1].role, 'assistant')
  assert.equal(secondMessages[1].content[0].text, '{"frontmatter":{"title":"分页"},"body":"前半段')
  assert.equal(secondMessages[2].role, 'user')
  assert.match(secondMessages[2].content[0].text, /紧接着断点/)
})

test('续写次数耗尽仍未收尾 → 抛带 truncated / text / continuations 的 LLM_BAD_JSON', async () => {
  const llm = fakeLlm([
    textStream({
      text: '{"a":"1',
      usage: { inputTokens: 10, outputTokens: 100 },
      finish: { kind: 'max-tokens' },
    }),
    textStream({
      text: '2',
      usage: { inputTokens: 20, outputTokens: 100 },
      finish: { kind: 'max-tokens' },
    }),
  ])
  const client = makeClient(llm)

  await assert.rejects(
    client.call({ messages: [], maxTokens: 100, json: true, maxContinuations: 1 }),
    (err) => {
      assert.equal(err.code, 'LLM_BAD_JSON')
      assert.equal(err.truncated, true)
      assert.equal(err.text, '{"a":"12')
      assert.equal(err.continuations, 1)
      assert.equal(err.attempts, 2)
      return true
    },
  )
  assert.equal(llm.calls.length, 2)
})

test('不传 maxContinuations 时不续写：截断仍按原样抛错', async () => {
  const llm = fakeLlm([
    textStream({
      text: '{"a":',
      usage: { inputTokens: 10, outputTokens: 6000 },
      finish: { kind: 'max-tokens' },
    }),
  ])
  const client = makeClient(llm)

  await assert.rejects(client.call({ messages: [], json: true, maxTokens: 6000 }), (err) => {
    assert.equal(err.code, 'LLM_BAD_JSON')
    assert.equal(err.truncated, true)
    return true
  })
  assert.equal(llm.calls.length, 1)
})

// ---------------------------------------------------------------- 更多失败分支

test('finish=error 且 failure.code=timeout → LLM_TIMEOUT（可重试，无 message 也能分级）', async () => {
  const sleeps = []
  const client = makeClient(
    fakeLlm([finishWith({ kind: 'error', failure: { code: 'timeout' } })]),
    { sleeps },
  )

  await assert.rejects(client.call({ messages: [] }), (err) => {
    assert.equal(err.code, 'LLM_TIMEOUT')
    assert.equal(err.retryable, true)
    assert.equal(err.attempts, 3)
    return true
  })
  assert.deepEqual(sleeps, [300, 900])
})

test('finish=aborted 且非调用方/超时中止 → LLM_FATAL，不重试', async () => {
  const sleeps = []
  const client = makeClient(
    fakeLlm([finishWith({ kind: 'aborted', failure: { message: 'provider aborted' } })]),
    { sleeps },
  )

  await assert.rejects(client.call({ messages: [] }), (err) => {
    assert.equal(err.code, 'LLM_FATAL')
    assert.equal(err.retryable, false)
    assert.equal(err.attempts, 1)
    return true
  })
  assert.deepEqual(sleeps, [])
})

test('流没有 finish：logger.warn 并返回 finishKind=null', async () => {
  const logger = fakeLogger()
  const client = makeClient(fakeLlm([textStream({ text: '没有结束原因', finish: null })]), {
    logger,
  })

  const result = await client.call({ messages: [] })

  assert.equal(result.text, '没有结束原因')
  assert.equal(result.finishKind, null)
  assert.equal(result.truncated, false)
  assert.equal(logger.warns.length, 1)
  assert.match(String(logger.warns[0][0]), /没有返回结束原因/)
})

test('宿主 llm.stream 不可用 → LLM_FATAL', async () => {
  const client = createLlm({ llm: {}, agentDefaultModel: fakeModel() })

  await assert.rejects(client.call({ messages: [] }), (err) => {
    assert.equal(err.code, 'LLM_FATAL')
    assert.equal(err.retryable, false)
    return true
  })
})

test('llm.stream 同步抛错（503）也按可重试处理', async () => {
  const sleeps = []
  const llm = fakeLlm([
    function syncThrow() {
      const err = new Error('sync boom')
      err.status = 503
      throw err
    },
    textStream({ text: '恢复' }),
  ])
  const client = makeClient(llm, { sleeps })

  const result = await client.call({ messages: [] })

  assert.equal(result.text, '恢复')
  assert.equal(result.attempts, 2)
  assert.deepEqual(sleeps, [300])
})

test('重试等待期间被调用方 abort → 抛 LLM_ABORTED，不再重试', async () => {
  const controller = new AbortController()
  const sleeps = []
  const client = createLlm({
    llm: fakeLlm([thrown({ status: 503, message: 'upstream down' })]),
    agentDefaultModel: fakeModel(),
    sleep: async (ms) => {
      sleeps.push(ms)
      controller.abort()
    },
  })

  await assert.rejects(client.call({ messages: [], signal: controller.signal }), (err) => {
    assert.equal(err.code, 'LLM_ABORTED')
    assert.equal(err.retryable, false)
    assert.equal(err.attempts, 1)
    return true
  })
  assert.deepEqual(sleeps, [300])
})

// ---------------------------------------------------------------- 其它

test('未知 finish kind：logger.warn 被调用，按正常结果返回', async () => {
  const logger = fakeLogger()
  const client = makeClient(
    fakeLlm([textStream({ text: '仍可用', finish: { kind: 'length' } })]),
    { logger },
  )

  const result = await client.call({ messages: [] })

  assert.equal(result.text, '仍可用')
  assert.equal(result.finishKind, 'length')
  assert.equal(result.truncated, false)
  assert.equal(logger.warns.length, 1)
  assert.match(String(logger.warns[0][0]), /未知的模型结束原因/)
})

test('selection()：正常返回 {provider, model, source}；不可用/抛错返回 null', async () => {
  assert.deepEqual(makeClient({ stream() {} }).selection(), {
    provider: 'deepseek',
    model: 'deepseek-v4.1-flash',
    source: 'default',
  })

  const nullModel = createLlm({ llm: {}, agentDefaultModel: { currentSelection: () => null } })
  assert.equal(nullModel.selection(), null)

  const missingModel = createLlm({ llm: {} })
  assert.equal(missingModel.selection(), null)
  await assert.rejects(missingModel.call({ messages: [] }), (err) => {
    assert.equal(err.code, 'LLM_FATAL')
    assert.equal(err.attempts, 0)
    return true
  })

  const throwingModel = createLlm({
    llm: {},
    agentDefaultModel: {
      currentSelection: () => {
        throw new Error('no model')
      },
    },
    logger: fakeLogger(),
  })
  assert.equal(throwingModel.selection(), null)
})

test('selection(kb)：知识库指定了模型就用它（source=kb），没指定回退默认', () => {
  const client = createLlm({
    llm: {},
    agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'default-model' }) },
    resolveOverride: (kb) => (kb === '我的库' ? { provider: 'gw', model: 'other-model' } : null),
  })
  assert.deepEqual(client.selection('我的库'), { provider: 'gw', model: 'other-model', source: 'kb' })
  assert.deepEqual(client.selection('别的库'), { provider: 'deepseek', model: 'default-model', source: 'default' })
  assert.deepEqual(client.selection(), { provider: 'deepseek', model: 'default-model', source: 'default' })
})

test('没有可用模型时 call 抛 LLM_FATAL，不调用 llm.stream', async () => {
  const llm = fakeLlm([textStream({ text: '不应发生' })])
  const client = createLlm({ llm, agentDefaultModel: fakeModel(null) })

  await assert.rejects(client.call({ messages: [] }), (err) => {
    assert.equal(err.code, 'LLM_FATAL')
    assert.equal(err.retryable, false)
    return true
  })
  assert.equal(llm.calls.length, 0)
})

test('消息规整：字符串 content 包成 [{type:"text",text}]，数组 content 原样保留（宿主适配器要求内容块数组）', async () => {
  const seen = []
  const llm = {
    stream(options) {
      seen.push(options)
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: 'ok' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    }
  }
  const { call } = createLlm({ llm, agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } })

  await call({
    system: 'sys',
    messages: [
      { role: 'user', content: '纯文本' },
      { role: 'user', content: [{ type: 'text', text: '已是数组' }, { type: 'image', attachment: { id: 'x' } }] },
      { role: 'assistant' }
    ]
  })

  const sent = seen[0].messages
  assert.deepEqual(sent[0].content, [{ type: 'text', text: '纯文本' }])
  assert.equal(sent[1].content.length, 2)
  assert.equal(sent[1].content[1].type, 'image')
  assert.deepEqual(sent[2].content, [])
  assert.equal(seen[0].system, 'sys')
})

test('推理档位：只有模型支持的档位才传给宿主；不支持 / 拿不到能力 / 没给档位时不传', async () => {
  const seen = []
  const makeLlm = (info, throwResolve = false) => ({
    resolveModelInfo: async () => { if (throwResolve) throw new Error('no info'); return info },
    stream(options) {
      seen.push(options)
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: 'ok' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    }
  })
  const sel = { currentSelection: () => ({ provider: 'p', model: 'm' }) }
  const info = { reasoning: { efforts: [{ id: 'off' }, { id: 'low' }, { id: 'high' }] } }

  // 支持的档位 → 传
  await createLlm({ llm: makeLlm(info), agentDefaultModel: sel }).call({ messages: [], reasoningEffort: 'low' })
  assert.equal(seen.at(-1).reasoningEffort, 'low')

  // 数组按优先顺序取第一个支持的
  await createLlm({ llm: makeLlm(info), agentDefaultModel: sel }).call({ messages: [], reasoningEffort: ['medium', 'high'] })
  assert.equal(seen.at(-1).reasoningEffort, 'high')

  // 不支持的档位 → 不传（宿主会抛 UNSUPPORTED_REASONING_EFFORT）
  await createLlm({ llm: makeLlm(info), agentDefaultModel: sel }).call({ messages: [], reasoningEffort: 'max' })
  assert.equal('reasoningEffort' in seen.at(-1), false)

  // 没给档位 → 不传
  await createLlm({ llm: makeLlm(info), agentDefaultModel: sel }).call({ messages: [] })
  assert.equal('reasoningEffort' in seen.at(-1), false)

  // 拿不到能力 → 不传
  await createLlm({ llm: makeLlm(null, true), agentDefaultModel: sel }).call({ messages: [], reasoningEffort: 'low' })
  assert.equal('reasoningEffort' in seen.at(-1), false)

  // 能力查询按路由缓存：第二次调用不再查
  let resolves = 0
  const counting = { resolveModelInfo: async () => { resolves += 1; return info }, stream: makeLlm(info).stream }
  const client = createLlm({ llm: counting, agentDefaultModel: sel })
  await client.call({ messages: [], reasoningEffort: 'low' })
  await client.call({ messages: [], reasoningEffort: 'low' })
  assert.equal(resolves, 1)
})

test('采样温度：默认 0.2 传给宿主；传 null 关闭；显式值覆盖', async () => {
  const seen = []
  const llm = {
    stream(options) {
      seen.push(options)
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: 'ok' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    }
  }
  const sel = { currentSelection: () => ({ provider: 'p', model: 'm' }) }

  await createLlm({ llm, agentDefaultModel: sel }).call({ messages: [] })
  assert.equal(seen.at(-1).temperature, 0.2)

  await createLlm({ llm, agentDefaultModel: sel, temperature: null }).call({ messages: [] })
  assert.equal('temperature' in seen.at(-1), false)

  await createLlm({ llm, agentDefaultModel: sel, temperature: 0.7 }).call({ messages: [] })
  assert.equal(seen.at(-1).temperature, 0.7)
})


// ---------------------------------------------------------------- 模型通道（与 DSH 会话让行）

test('模型通道：DSH 忙时交互式调用立即拒绝，不发起模型请求', async () => {
  const llm = fakeLlm([textStream({ text: 'ok' })])
  const channel = createModelChannel({ isDshBusy: () => true })
  const client = createLlm({
    llm,
    agentDefaultModel: fakeModel(),
    sleep: collectingSleep([]),
    channel,
  })
  await assert.rejects(
    client.call({ messages: [{ role: 'user', content: '你好' }], interactive: true }),
    (err) => err.code === 'LLM_CHANNEL_BUSY' && err.retryable === true
  )
  assert.equal(llm.calls.length, 0, '被让行的调用不应打到宿主 llm.stream')
  assert.deepEqual(channel.status(), { active: 0, waiting: 0 })
})

test('模型通道：调用结束后释放通道', async () => {
  const llm = fakeLlm([textStream({ text: 'ok' })])
  const channel = createModelChannel({ isDshBusy: () => false })
  const client = createLlm({ llm, agentDefaultModel: fakeModel(), sleep: collectingSleep([]), channel })
  const result = await client.call({ messages: [] })
  assert.equal(result.text, 'ok')
  assert.deepEqual(channel.status(), { active: 0, waiting: 0 })
})

test('模型通道：调用进行中 DSH 启动会话 → LLM_CHANNEL_YIELDED，且不在本调用内重试', async () => {
  let busy = false
  let listener = null
  const channel = createModelChannel({
    isDshBusy: () => busy,
    subscribe: (fn) => {
      listener = fn
    },
  })
  let started = null
  const llm = {
    calls: [],
    stream(options) {
      this.calls.push(options)
      return hang(options)
    },
  }
  started = new Promise((resolve) => {
    const originalStream = llm.stream.bind(llm)
    llm.stream = (options) => {
      const stream = originalStream(options)
      resolve()
      return stream
    }
  })
  const client = createLlm({
    llm,
    agentDefaultModel: fakeModel(),
    sleep: collectingSleep([]),
    channel,
  })
  const pending = client.call({ messages: [], interactive: true })
  await started
  busy = true
  listener()
  await assert.rejects(pending, (err) => err.code === 'LLM_CHANNEL_YIELDED' && err.retryable === true)
  assert.equal(llm.calls.length, 1, '让行后不应重试')
  assert.deepEqual(channel.status(), { active: 0, waiting: 0 })
})

test('模型通道：后台调用在 DSH 忙时排队，DSH 空闲后自动继续', async () => {
  let busy = true
  let listener = null
  const channel = createModelChannel({
    isDshBusy: () => busy,
    subscribe: (fn) => {
      listener = fn
    },
  })
  const llm = fakeLlm([textStream({ text: '排队后成功' })])
  const client = createLlm({ llm, agentDefaultModel: fakeModel(), sleep: collectingSleep([]), channel })
  const pending = client.call({ messages: [] })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(llm.calls.length, 0, 'DSH 忙时不应发起模型请求')
  assert.equal(channel.status().waiting, 1)
  busy = false
  listener()
  const result = await pending
  assert.equal(result.text, '排队后成功')
  assert.deepEqual(channel.status(), { active: 0, waiting: 0 })
})
