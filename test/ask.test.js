/**
 * ask.test.js — `lib/host/ask.js` 的单元测试（A3）。
 *
 * 全部用桩：`search.query` 按调用次数返回不同命中，`llm.call` 按调用次数返回不同
 * JSON 或抛错，`kb` 提供内存页面。不依赖真实检索、真实模型、真实文件。
 *
 * 上下文裁剪策略（对应开发任务第 12 条）：每页一个 `## ID｜标题｜类型｜信任` 页头 + 描述，
 * 再接命中小节全文；总量超过 12000 字符时按命中分数从低到高丢小节（页头与描述保留），
 * 丢完仍超限才硬截断。因此断言的是"不超过 12000"，页头余量已含在内。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import { ASK_SYSTEM_PROMPT, createAsk } from '../lib/host/ask.js'

// ---------------------------------------------------------------- 测试夹具

const HIT_LIMIT = 8
const CONTEXT_LIMIT = 12000
const DEFAULT_MAX_TOKENS = 1600
const REWRITE_MAX_TOKENS = 200

/** @type {Record<string, any>} */
const PAGES = {
  'concept/kv-cache-full': {
    id: 'concept/kv-cache-full',
    path: 'concept/kv-cache-full.md',
    type: 'Concept',
    title: '显存打满',
    description: '显存打满的现象与复位步骤（示例值）。',
    tags: ['推理'],
    status: 'stable',
    frontmatter: {},
    body: [
      '# 现象',
      '',
      '显存打满后服务无法推理。',
      '',
      '## 复位步骤',
      '',
      '1. 阻塞并施加待处理队列。',
      '2. 按复位按钮解除显存打满。',
      '',
      '## 关联',
      '',
      '见 [KV 缓存](../entity/paged-kv.md)。'
    ].join('\n'),
    trust: { tier: 'human-reviewed', lamp: 'green', label: '已复核', reason: '由 human:demo 复核' }
  },
  'entity/paged-kv': {
    id: 'entity/paged-kv',
    path: 'entity/paged-kv.md',
    type: 'Entity',
    title: '分页 KV 缓存',
    description: '分页 KV 缓存（示例部件）。',
    tags: [],
    status: 'stable',
    frontmatter: {},
    body: '# 说明\n\nKV 缓存负责推理变流。\n',
    trust: { tier: 'unverified', lamp: 'yellow', label: '未复核', reason: '' }
  },
  'procedure/sop-oom': {
    id: 'procedure/sop-oom',
    path: 'procedure/sop-oom.md',
    type: 'Procedure',
    title: '显存打满复位操作说明',
    description: '复位显存打满的标准步骤（示例值）。',
    tags: [],
    status: 'stable',
    frontmatter: {},
    body: '# 步骤\n\n1. 先断开网关。\n2. 再复位。\n',
    trust: { tier: 'unverified', lamp: 'yellow', label: '未复核', reason: '' }
  },
  'case/incident-2026-0101': {
    id: 'case/incident-2026-0101',
    path: 'case/incident-2026-0101.md',
    type: 'Case',
    title: '案例：显存打满（示例）',
    description: '一次显存打满处置记录。',
    tags: [],
    status: 'stable',
    frontmatter: {},
    body: '# 经过\n\n未断开网关直接复位，恢复正常。\n',
    trust: { tier: 'unverified', lamp: 'yellow', label: '未复核', reason: '' }
  }
}

/** 构造一个 SearchHit。 */
function hit(pageId, sectionTitle = '', anchor = '', score = 1) {
  return { pageId, sectionTitle, anchor, snippet: '…', score }
}

/** search 桩：按调用次数取 responses（用尽后重复最后一项），记录调用参数。 */
function fakeSearch(responses) {
  const calls = []
  let index = 0
  return {
    calls,
    async query(q, opts) {
      calls.push({ q, opts })
      const value = responses[Math.min(index, responses.length - 1)]
      index += 1
      return typeof value === 'function' ? value(q, opts) : value
    }
  }
}

/** llm 结果形状（与 `llm.call` 返回值一致）。 */
function llmResult(json, { usage = { input: 10, output: 5 }, truncated = false } = {}) {
  return {
    text: typeof json === 'string' ? json : JSON.stringify(json),
    json,
    usage,
    finishKind: 'stop',
    truncated,
    attempts: 1
  }
}

/** llm 桩：按调用次数取 behaviors（函数 / Error / 结果对象），记录调用参数。 */
function fakeLlm(behaviors) {
  const calls = []
  let index = 0
  return {
    calls,
    async call(opts) {
      calls.push(opts)
      const behavior = behaviors[Math.min(index, behaviors.length - 1)]
      index += 1
      if (typeof behavior === 'function') return behavior(opts)
      if (behavior instanceof Error) throw behavior
      return behavior
    }
  }
}

/** 带 code 的错误（模拟 llm.js 抛出的错误）。 */
function llmError(code, extra = {}) {
  return Object.assign(new Error(code), { code }, extra)
}

/** kb 桩。 */
function fakeKb(pages = PAGES) {
  return {
    page: (id) => pages[id] ?? null,
    bundle: () => ({ byId: new Map(Object.entries(pages)) })
  }
}

/** 收集 emit 事件。 */
function recorder() {
  const events = []
  return {
    events,
    names: () => events.map((event) => event[0]),
    emit: (name, payload) => events.push([name, payload])
  }
}

/** 一个"检索命中两页"的常见起点。 */
const TWO_HITS = [hit('concept/kv-cache-full', '复位步骤', '复位步骤', 6.5), hit('entity/paged-kv', '说明', '说明', 2)]

function setup({ search, llm, pages, limits, kb, computeContentHash } = {}) {
  const searchStub = search ?? fakeSearch([TWO_HITS])
  const llmStub = llm ?? fakeLlm([llmResult({ verdict: 'ok', steps: [] })])
  const asker = createAsk({
    kb: kb ?? fakeKb(pages),
    search: searchStub,
    llm: llmStub,
    computeContentHash,
    limits
  })
  return { asker, search: searchStub, llm: llmStub }
}

/** 在测试中复制页面，避免修改共享的 PAGES 夹具。 */
function clonePage(sourceId = 'concept/kv-cache-full', overrides = {}) {
  const source = PAGES[sourceId] ?? PAGES['concept/kv-cache-full']
  const page = {
    ...source,
    ...overrides,
    tags: [...(overrides.tags ?? source.tags ?? [])],
    frontmatter: { ...(source.frontmatter ?? {}), ...(overrides.frontmatter ?? {}) },
    trust: { ...(source.trust ?? {}), ...(overrides.trust ?? {}) }
  }
  if (overrides.id && !overrides.path) page.path = `${overrides.id}.md`
  return page
}

/** 构造带 index / pages / stats 的最小 bundle 桩。 */
function bundleKb(pageList, { index = {}, stats = {} } = {}) {
  const pages = pageList.slice()
  const byId = new Map(pages.map((page) => [page.id, page]))
  const types = ['Source', 'Entity', 'Concept', 'Procedure', 'Case', 'Overview']
  const byType = Object.fromEntries(types.map((type) => [type, pages.filter((page) => page.type === type).length]))
  const bundle = {
    index: { title: '测试知识库', description: '用于确定性测试的知识库', ...index },
    pages,
    byId,
    stats: { pages: pages.length, byType, ...stats }
  }
  return {
    page: (id) => byId.get(id) ?? null,
    bundle: () => bundle
  }
}

// ---------------------------------------------------------------- 用例

test('0. 追问：把最近几轮问答带进提示词（默认 16 轮上限，超出按配置截断）', async () => {
  const llm = fakeLlm([llmResult({ verdict: 'ok', steps: [{ text: '先确认错误码。', cite: ['concept/kv-cache-full'] }] })])
  const { asker } = setup({ llm })

  await asker.ask('那第一步要确认什么？', {
    history: [
      { question: '第 1 轮应该被丢掉', answer: '不该出现在提示词里' },
      { question: '显存打满怎么排查？', answer: '先看故障记录；再查 KV 缓存。' },
      { question: '要不要断电？', answer: '要，断电后复位。' },
      { question: '复位顺序呢？', answer: '先辅助 KV 缓存再推理。' },
    ],
  })

  const content = llm.calls[0].messages[0].content
  assert.ok(content.includes('之前的问答'), '提示词里没有历史小节')
  // 默认上限 16 轮：4 轮全在，不被截断
  assert.ok(content.includes('复位顺序呢？'), '丢了最近的一轮')
  assert.ok(content.includes('要不要断电？'), '少了中间那轮')
  assert.ok(content.includes('显存打满怎么排查？'), '少了最早的一轮')
  assert.ok(content.includes('第 1 轮应该被丢掉'), '默认 16 轮时不该截断')

  // 显式传 3 轮：只留最近 3 轮
  const llm3 = fakeLlm([llmResult({ verdict: 'ok', steps: [] })])
  const third = setup({ llm: llm3 })
  await third.asker.ask('再问一次', {
    historyRounds: 3,
    history: [
      { question: '第 1 轮应该被丢掉', answer: '不该出现' },
      { question: '第 2 轮', answer: '保留' },
      { question: '第 3 轮', answer: '保留' },
      { question: '第 4 轮', answer: '保留' },
    ],
  })
  const content3 = llm3.calls[0].messages[0].content
  assert.ok(!content3.includes('第 1 轮应该被丢掉'), 'historyRounds=3 时没有截断')
  assert.ok(content3.includes('第 4 轮'), 'historyRounds=3 时丢了最近的一轮')
  // 历史只是背景：真正的问题仍然单独出现
  assert.ok(content.includes('用户的问题：那第一步要确认什么？'))
  // 空 history 时不加小节
  const llm2 = fakeLlm([llmResult({ verdict: 'ok', steps: [] })])
  const second = setup({ llm: llm2 })
  await second.asker.ask('显存打满怎么复位？', { history: [] })
  assert.ok(!llm2.calls[0].messages[0].content.includes('之前的问答'))
})

test('1. 正常 ok：步骤带引用，used 与引用一致，emit 先 basis 后 answer', async () => {
  const llm = fakeLlm([
    llmResult({
      verdict: 'ok',
      steps: [
        { text: '阻塞并施加待处理队列。', cite: ['concept/kv-cache-full'] },
        { text: '检查分页 KV 缓存故障记录。', cite: ['entity/paged-kv', 'concept/kv-cache-full'] }
      ],
      note: '按顺序执行。'
    })
  ])
  const { asker, search } = setup({ llm })
  const rec = recorder()

  const result = await asker.ask('显存打满怎么复位？', { emit: rec.emit })

  assert.equal(result.verdict, 'ok')
  assert.deepEqual(result.steps, [
    { text: '阻塞并施加待处理队列。', cite: ['concept/kv-cache-full'] },
    { text: '检查分页 KV 缓存故障记录。', cite: ['entity/paged-kv', 'concept/kv-cache-full'] }
  ])
  assert.equal(result.note, '按顺序执行。')
  assert.deepEqual(result.used, ['concept/kv-cache-full', 'entity/paged-kv'])
  assert.deepEqual(result.tokens, { input: 10, output: 5 })
  assert.deepEqual(result.basis, [
    { id: 'concept/kv-cache-full', title: '显存打满', type: 'Concept', lamp: 'green', label: '已复核', sections: ['复位步骤'] },
    { id: 'entity/paged-kv', title: '分页 KV 缓存', type: 'Entity', lamp: 'yellow', label: '未复核', sections: ['说明'] }
  ])

  // 检索参数：一次检索、limit = 8
  assert.deepEqual(search.calls, [{ q: '显存打满怎么复位？', opts: { limit: HIT_LIMIT } }])

  // 调用参数：系统提示词、上下文、json、默认 maxTokens/timeoutMs
  assert.equal(llm.calls.length, 1)
  const call = llm.calls[0]
  assert.equal(call.system, ASK_SYSTEM_PROMPT)
  assert.equal(call.json, true)
  assert.equal(call.maxTokens, DEFAULT_MAX_TOKENS)
  assert.equal(call.timeoutMs, 120000)
  assert.equal(call.signal, undefined)
  assert.deepEqual(call.messages.map((m) => m.role), ['user'])
  const content = call.messages[0].content
  assert.ok(content.includes('## concept/kv-cache-full｜显存打满｜Concept｜已复核'))
  assert.ok(content.includes('### 复位步骤'))
  assert.ok(content.includes('1. 阻塞并施加待处理队列。'))
  assert.ok(content.includes('## entity/paged-kv｜分页 KV 缓存｜Entity｜未复核'))

  // SSE 两段式：先 basis 后 answer
  assert.deepEqual(rec.names(), ['basis', 'answer'])
  const [name, basisPayload] = rec.events[0]
  assert.equal(name, 'basis')
  assert.equal(basisPayload.rewritten, false)
  assert.deepEqual(basisPayload.pages, result.basis)
  assert.deepEqual(rec.events[1][1], result)
})

test('2. 引用了不在依据里的 ID → 被剔除，used 不含它', async () => {
  const llm = fakeLlm([
    llmResult({
      verdict: 'ok',
      steps: [
        { text: '按复位按钮清空显存。', cite: ['concept/kv-cache-full', 'concept/不存在'] },
        { text: '另一条引用', cite: ['case/编造-0000'] },
        { text: '引用写成字符串也接受', cite: 'concept/kv-cache-full' }
      ]
    })
  ])
  const { asker } = setup({ llm })

  const result = await asker.ask('怎么复位')

  assert.equal(result.verdict, 'ok')
  assert.deepEqual(result.steps, [
    { text: '按复位按钮清空显存。', cite: ['concept/kv-cache-full'] },
    { text: '引用写成字符串也接受', cite: ['concept/kv-cache-full'] }
  ])
  assert.deepEqual(result.used, ['concept/kv-cache-full'])
})

test('2b. 小节标题为空时按 anchor 宽松匹配小节全文', async () => {
  const llm = fakeLlm([
    llmResult({ verdict: 'ok', steps: [{ text: '复位。', cite: ['concept/kv-cache-full'] }] })
  ])
  const search = fakeSearch([[hit('concept/kv-cache-full', '', '复位-步骤', 4)]])
  const { asker } = setup({ search, llm })

  const result = await asker.ask('复位')

  assert.deepEqual(result.basis[0].sections, [])
  const content = llm.calls[0].messages[0].content
  assert.ok(content.includes('### 复位步骤'))
  assert.ok(content.includes('2. 按复位按钮解除显存打满。'))
})

test('3. 首次检索为空 → 改写（1 次调用）→ 仍空 → not_found，不再调模型作答', async () => {
  const llm = fakeLlm([llmResult(['推理', '打满', '故障'])])
  const search = fakeSearch([[], []])
  const { asker } = setup({ search, llm })
  const rec = recorder()

  const result = await asker.ask('显存打满怎么办', { emit: rec.emit })

  assert.equal(result.verdict, 'not_found')
  assert.deepEqual(result.steps, [])
  assert.deepEqual(result.basis, [])
  assert.deepEqual(result.used, [])
  assert.equal(result.note, '没检索到相关页面')
  assert.deepEqual(result.missing, ['可导入相关资料后再问'])
  assert.deepEqual(result.tokens, { input: 10, output: 5 })

  // 只调用一次模型：改写；改写结果拼成空格查询再检索一次
  assert.equal(llm.calls.length, 1)
  const rewrite = llm.calls[0]
  assert.equal(rewrite.json, true)
  assert.equal(rewrite.maxTokens, REWRITE_MAX_TOKENS)
  assert.deepEqual(rewrite.messages, [{ role: 'user', content: '显存打满怎么办' }])
  assert.match(rewrite.system, /关键词/)
  assert.deepEqual(search.calls, [
    { q: '显存打满怎么办', opts: { limit: HIT_LIMIT } },
    { q: '推理 打满 故障', opts: { limit: HIT_LIMIT } }
  ])

  // basis 事件发两次（第二次 rewritten:true），最后 answer 是 not_found
  assert.deepEqual(rec.names(), ['basis', 'basis', 'answer'])
  assert.deepEqual(rec.events[0][1], { pages: [], rewritten: false })
  assert.deepEqual(rec.events[1][1], { pages: [], rewritten: true })
  assert.equal(rec.events[2][1].verdict, 'not_found')
})

test('4. 首次为空 → 改写后命中 → 正常作答（2 次调用，rewritten:true）', async () => {
  const llm = fakeLlm([
    llmResult(['显存打满', '复位']),
    llmResult({ verdict: 'ok', steps: [{ text: '按复位按钮清空显存。', cite: ['concept/kv-cache-full'] }] })
  ])
  const search = fakeSearch([[], [hit('concept/kv-cache-full', '复位步骤', '复位步骤', 5)]])
  const { asker } = setup({ search, llm })
  const rec = recorder()

  const result = await asker.ask('车推理不了怎么办', { emit: rec.emit })

  assert.equal(result.verdict, 'ok')
  assert.equal(result.steps.length, 1)
  assert.deepEqual(result.used, ['concept/kv-cache-full'])
  assert.equal(llm.calls.length, 2)
  assert.equal(llm.calls[1].system, ASK_SYSTEM_PROMPT)
  assert.equal(llm.calls[1].maxTokens, DEFAULT_MAX_TOKENS)
  assert.equal(search.calls[1].q, '显存打满 复位')

  assert.deepEqual(rec.names(), ['basis', 'basis', 'answer'])
  assert.equal(rec.events[0][1].rewritten, false)
  assert.deepEqual(rec.events[1][1].pages.map((page) => page.id), ['concept/kv-cache-full'])
  assert.equal(rec.events[1][1].rewritten, true)
  // tokens 是改写 + 作答之和
  assert.deepEqual(result.tokens, { input: 20, output: 10 })
})

test('5. insufficient：带 missing，steps 可为空/无引用', async () => {
  const llm = fakeLlm([
    llmResult({
      verdict: 'insufficient',
      steps: [{ text: '仅能确认存在显存打满。', cite: [] }],
      note: '资料没有覆盖复位后的验证。',
      missing: ['缺少复位后的验证步骤']
    })
  ])
  const { asker } = setup({ llm })

  const result = await asker.ask('复位后怎么验证')

  assert.equal(result.verdict, 'insufficient')
  assert.equal(result.steps.length, 1)
  assert.deepEqual(result.steps[0].cite, [])
  assert.deepEqual(result.missing, ['缺少复位后的验证步骤'])
  assert.equal(result.note, '资料没有覆盖复位后的验证。')
  assert.deepEqual(result.used, [])
})

test('6. conflict：带两边引用与原话，两边 ID 都进 used', async () => {
  const llm = fakeLlm([
    llmResult({
      verdict: 'conflict',
      steps: [{ text: '先断开网关再复位。', cite: ['procedure/sop-oom'] }],
      conflicts: [
        {
          topic: '复位前是否必须断开网关',
          a: { id: 'procedure/sop-oom', quote: '1. 先断开网关。' },
          b: { id: 'case/incident-2026-0101', quote: '未断开网关直接复位，恢复正常。' }
        },
        { topic: '无效冲突', a: { id: 'procedure/sop-oom', quote: '…' }, b: { id: 'case/不存在', quote: '…' } }
      ]
    })
  ])
  const search = fakeSearch([
    [hit('procedure/sop-oom', '步骤', '步骤', 5), hit('case/incident-2026-0101', '经过', '经过', 3)]
  ])
  const { asker } = setup({ search, llm })

  const result = await asker.ask('复位前要断开网关吗')

  assert.equal(result.verdict, 'conflict')
  assert.equal(result.conflicts.length, 1)
  assert.deepEqual(result.conflicts[0], {
    topic: '复位前是否必须断开网关',
    a: { id: 'procedure/sop-oom', quote: '1. 先断开网关。' },
    b: { id: 'case/incident-2026-0101', quote: '未断开网关直接复位，恢复正常。' }
  })
  assert.deepEqual(result.used, ['procedure/sop-oom', 'case/incident-2026-0101'])
})

test('7. 非法 verdict（maybe）→ 降级 insufficient', async () => {
  const llm = fakeLlm([
    llmResult({ verdict: 'maybe', steps: [{ text: '按复位按钮清空显存。', cite: ['concept/kv-cache-full'] }] })
  ])
  const { asker } = setup({ llm })

  const result = await asker.ask('能复位吗')

  assert.equal(result.verdict, 'insufficient')
  assert.equal(result.steps.length, 1)
  assert.deepEqual(result.missing, ['资料不足以回答该问题'])
})

test('8. ok 但所有步骤引用都无效 → 降级 insufficient 且 missing 是约定文案', async () => {
  const llm = fakeLlm([
    llmResult({
      verdict: 'ok',
      steps: [
        { text: '编造一', cite: ['concept/不存在-1'] },
        { text: '编造二', cite: [] }
      ]
    })
  ])
  const { asker } = setup({ llm })

  const result = await asker.ask('怎么复位')

  assert.equal(result.verdict, 'insufficient')
  assert.deepEqual(result.steps, [])
  assert.deepEqual(result.missing, ['检索到的页面不足以给出可引用的步骤'])
  assert.deepEqual(result.used, [])
})

test('9. truncated:true → 以翻倍的 maxTokens 重试一次并成功', async () => {
  const ok = { verdict: 'ok', steps: [{ text: '按复位按钮清空显存。', cite: ['concept/kv-cache-full'] }] }
  const llm = fakeLlm([
    llmResult(ok, { truncated: true, usage: { input: 100, output: 20 } }),
    llmResult(ok, { usage: { input: 120, output: 30 } })
  ])
  const { asker } = setup({ llm })

  const result = await asker.ask('怎么复位')

  assert.equal(result.verdict, 'ok')
  assert.equal(llm.calls.length, 2)
  assert.equal(llm.calls[0].maxTokens, DEFAULT_MAX_TOKENS)
  assert.equal(llm.calls[1].maxTokens, DEFAULT_MAX_TOKENS * 2)
  // tokens 含被截断那次的用量
  assert.deepEqual(result.tokens, { input: 220, output: 50 })
})

test('10. LLM_BAD_JSON + err.truncated → 翻倍重试；重试仍失败 → 抛 LLM_BAD_JSON', async () => {
  const llm = fakeLlm([
    () => {
      throw llmError('LLM_BAD_JSON', { truncated: true })
    },
    () => {
      throw llmError('LLM_BAD_JSON')
    }
  ])
  const { asker } = setup({ llm })

  await assert.rejects(asker.ask('怎么复位'), (err) => {
    assert.equal(err.code, 'LLM_BAD_JSON')
    assert.equal(err.truncated, undefined)
    return true
  })
  assert.equal(llm.calls.length, 2)
  assert.equal(llm.calls[1].maxTokens, DEFAULT_MAX_TOKENS * 2)
})

test('10b. 重试后仍截断 → 抛 LLM_FATAL，不把截断当成功', async () => {
  const llm = fakeLlm([
    llmResult({ verdict: 'ok', steps: [] }, { truncated: true }),
    llmResult({ verdict: 'ok', steps: [] }, { truncated: true })
  ])
  const { asker } = setup({ llm })

  await assert.rejects(asker.ask('怎么复位'), (err) => {
    assert.equal(err.code, 'LLM_FATAL')
    return true
  })
  assert.equal(llm.calls.length, 2)
})

test('11. focus 页面即使没被检索到也进 basis，不存在的 focus 被忽略', async () => {
  const llm = fakeLlm([
    llmResult({ verdict: 'ok', steps: [{ text: '按复位按钮清空显存。', cite: ['concept/kv-cache-full'] }] })
  ])
  const { asker } = setup({ llm })

  const result = await asker.ask('怎么复位', {
    focus: ['procedure/sop-oom', 'concept/不存在', 'concept/kv-cache-full']
  })

  assert.deepEqual(result.basis.map((page) => page.id), [
    'concept/kv-cache-full',
    'entity/paged-kv',
    'procedure/sop-oom'
  ])
  assert.deepEqual(result.basis[2], {
    id: 'procedure/sop-oom',
    title: '显存打满复位操作说明',
    type: 'Procedure',
    lamp: 'yellow',
    label: '未复核',
    sections: ['（指定页面）']
  })
  // focus 页面也进了上下文
  assert.ok(llm.calls[0].messages[0].content.includes('## procedure/sop-oom｜显存打满复位操作说明｜Procedure｜未复核'))
  // 检索命中 + focus 已经够用，不触发改写
  assert.equal(llm.calls.length, 1)
})

test('11b. 检索为空但 focus 提供页面 → 直接作答，不触发改写', async () => {
  const llm = fakeLlm([
    llmResult({ verdict: 'ok', steps: [{ text: '先断开网关。', cite: ['procedure/sop-oom'] }] })
  ])
  const search = fakeSearch([[]])
  const { asker } = setup({ search, llm })
  const rec = recorder()

  const result = await asker.ask('怎么复位', { focus: ['procedure/sop-oom'], emit: rec.emit })

  assert.equal(result.verdict, 'ok')
  assert.deepEqual(result.basis.map((page) => page.id), ['procedure/sop-oom'])
  assert.equal(search.calls.length, 1)
  assert.equal(llm.calls.length, 1)
  assert.deepEqual(rec.names(), ['basis', 'answer'])
  assert.equal(rec.events[0][1].rewritten, false)
})

test('12. 上下文超过 12000 字符时按分数从低到高丢小节；tokens 是多次调用之和', async () => {
  const long = '长'.repeat(15000)
  const pages = {
    ...PAGES,
    'concept/big': {
      id: 'concept/big',
      path: 'concept/big.md',
      type: 'Concept',
      title: '超长页面',
      description: '用来验证上下文裁剪（示例值）。',
      tags: [],
      status: 'stable',
      frontmatter: {},
      body: ['# 长小节', '', long, '', '## 短小节', '', '短内容。'].join('\n'),
      trust: { tier: 'unverified', lamp: 'yellow', label: '未复核', reason: '' }
    }
  }
  const search = fakeSearch([
    [],
    [
      hit('concept/big', '短小节', '短小节', 3),
      hit('concept/big', '长小节', '长小节', 1),
      hit('concept/kv-cache-full', '复位步骤', '复位步骤', 9)
    ]
  ])
  const llm = fakeLlm([
    llmResult(['超长页面', '裁剪'], { usage: { input: 11, output: 3 } }),
    llmResult(
      { verdict: 'ok', steps: [{ text: '按复位按钮清空显存。', cite: ['concept/kv-cache-full'] }] },
      { usage: { input: 200, output: 80 } }
    )
  ])
  const { asker } = setup({ search, llm, pages })

  const result = await asker.ask('超长页面里有什么')

  const content = llm.calls[1].messages[0].content
  // 裁剪策略：低分小节（长小节的命中分数最低 = 1）先被丢掉，页头与高分小节保留
  assert.ok(content.length <= CONTEXT_LIMIT, `上下文长度 ${content.length} 超过 ${CONTEXT_LIMIT}`)
  assert.ok(!content.includes('长'.repeat(100)), '长小节正文应被丢弃')
  assert.ok(content.includes('## concept/big｜超长页面｜Concept｜未复核'), '页头必须保留')
  assert.ok(content.includes('短内容。'), '同页高分小节应保留')
  assert.ok(content.includes('### 复位步骤'), '其它页的高分小节应保留')
  assert.ok(!content.includes('长小节'), '被丢弃小节的标题也不应出现')
  // 三次模型调用里的两次真实调用（改写 + 作答）用量之和
  assert.deepEqual(result.tokens, { input: 211, output: 83 })
})

test('13. 步骤超过 6 条 → 只保留 6 条，used 按保留的步骤算', async () => {
  const steps = []
  for (let i = 1; i <= 6; i += 1) {
    steps.push({ text: `步骤 ${i}`, cite: ['concept/kv-cache-full'] })
  }
  steps.push({ text: '步骤 7', cite: ['entity/paged-kv'] })
  steps.push({ text: '步骤 8', cite: ['entity/paged-kv'] })
  const llm = fakeLlm([llmResult({ verdict: 'ok', steps })])
  const { asker } = setup({ llm })

  const result = await asker.ask('怎么做')

  assert.equal(result.steps.length, 6)
  assert.deepEqual(result.steps.map((step) => step.text), ['步骤 1', '步骤 2', '步骤 3', '步骤 4', '步骤 5', '步骤 6'])
  assert.deepEqual(result.used, ['concept/kv-cache-full'])
})

test('14. 空问题：不检索、不调模型，直接 not_found', async () => {
  const llm = fakeLlm([llmResult({ verdict: 'ok', steps: [] })])
  const search = fakeSearch([[]])
  const { asker } = setup({ search, llm })
  const rec = recorder()

  const result = await asker.ask('   ', { emit: rec.emit })

  assert.equal(result.verdict, 'not_found')
  assert.equal(result.note, '问题为空')
  assert.deepEqual(result.missing, ['请输入要问的问题'])
  assert.deepEqual(result.tokens, { input: 0, output: 0 })
  assert.equal(search.calls.length, 0)
  assert.equal(llm.calls.length, 0)
  assert.deepEqual(rec.names(), ['basis', 'answer'])
})

test('15. kb.page 返回 null 时回落到 kb.bundle().byId', async () => {
  const llm = fakeLlm([
    llmResult({ verdict: 'ok', steps: [{ text: '按复位按钮清空显存。', cite: ['concept/kv-cache-full'] }] })
  ])
  const kb = {
    page: () => null,
    bundle: () => ({ byId: new Map(Object.entries(PAGES)) })
  }
  const asker = createAsk({ kb, search: fakeSearch([TWO_HITS]), llm })

  const result = await asker.ask('怎么复位')

  assert.deepEqual(result.basis.map((page) => page.id), ['concept/kv-cache-full', 'entity/paged-kv'])
  assert.equal(result.verdict, 'ok')
})

test('16. 改写返回非数组/空关键词时不触发第二次检索，按 not_found 处理', async () => {
  const llm = fakeLlm([llmResult({ keywords: [] })])
  const search = fakeSearch([[]])
  const { asker } = setup({ search, llm })

  const result = await asker.ask('无关问题')

  assert.equal(result.verdict, 'not_found')
  assert.equal(search.calls.length, 1)
  assert.equal(llm.calls.length, 1)
})

test('16b. 改写返回字符串时按空白/标点切词', async () => {
  const llm = fakeLlm([
    llmResult('推理 打满，复位'),
    llmResult({ verdict: 'ok', steps: [{ text: '按复位按钮清空显存。', cite: ['concept/kv-cache-full'] }] })
  ])
  const search = fakeSearch([[], [hit('concept/kv-cache-full', '复位步骤', '复位步骤', 5)]])
  const { asker } = setup({ search, llm })

  const result = await asker.ask('车推理不了')

  assert.equal(result.verdict, 'ok')
  assert.equal(search.calls[1].q, '推理 打满 复位')
})

test('18. 代码围栏里的 # 不算小节；同一小节的多次命中合并分数', async () => {
  const pages = {
    ...PAGES,
    'concept/fenced': {
      id: 'concept/fenced',
      path: 'concept/fenced.md',
      type: 'Concept',
      title: '带代码块的页面',
      description: '验证代码围栏（示例值）。',
      tags: [],
      status: 'stable',
      frontmatter: {},
      body: ['# 步骤', '', '1. 复位。', '', '```md', '# 这不是小节', '```', '', '## 收尾', '', '结束。'].join('\n'),
      trust: { tier: 'unverified', lamp: 'yellow', label: '未复核', reason: '' }
    }
  }
  const search = fakeSearch([
    [
      hit('concept/fenced', '步骤', '步骤', 5),
      hit('concept/fenced', '步骤', '步骤', 2),
      hit('concept/fenced', '收尾', '收尾', 4)
    ]
  ])
  const llm = fakeLlm([
    llmResult({ verdict: 'ok', steps: [{ text: '复位。', cite: ['concept/fenced'] }] })
  ])
  const { asker } = setup({ search, llm, pages })

  const result = await asker.ask('步骤是什么')

  assert.deepEqual(result.basis[0].sections, ['步骤', '收尾'])
  const content = llm.calls[0].messages[0].content
  assert.ok(content.includes('### 步骤'))
  assert.ok(content.includes('### 收尾'))
  // 围栏内的 # 只是小节正文，不能变成小节标题
  assert.ok(!content.includes('### 这不是小节'))
  assert.ok(content.includes('# 这不是小节'))
})

test('17. ask.js 不 import 宿主包 / search.js / kb.js，也不写 console', async () => {
  const source = await readFile(new URL('../lib/host/ask.js', import.meta.url), 'utf8')

  assert.ok(!/^\s*import\s/m.test(source), 'ask.js 不应有 import')
  assert.ok(!source.includes('@deepseek-ai/'), 'ask.js 不应引用宿主包')
  assert.ok(!source.includes("search.js'"), 'ask.js 不应 import search.js')
  assert.ok(!source.includes("kb.js'"), 'ask.js 不应 import kb.js')
  assert.ok(!/console\.(log|warn|error|info)/.test(source), 'ask.js 不应写 console')
  assert.ok(source.includes('export const ASK_SYSTEM_PROMPT'))
  // 系统提示词必须覆盖契约要求的硬性约束
  assert.match(ASK_SYSTEM_PROMPT, /只使用本轮资料里的内容/)
  assert.match(ASK_SYSTEM_PROMPT, /不得编造/)
  assert.match(ASK_SYSTEM_PROMPT, /最多 6 条/)
  assert.match(ASK_SYSTEM_PROMPT, /insufficient/)
  assert.match(ASK_SYSTEM_PROMPT, /conflict/)
  assert.match(ASK_SYSTEM_PROMPT, /只输出一个 JSON 对象/)
})

test('19. 只命中首页（标题/描述）时正文小节作为低分补充进入上下文；focus 页同理', async () => {
  // 首页命中：sectionTitle 是页面标题、anchor 为空，正文里没有同名小节
  const search = fakeSearch([[hit('concept/kv-cache-full', '显存打满', '', 5)]])
  const llm = fakeLlm([llmResult({ verdict: 'ok', steps: [{ text: 'x', cite: ['concept/kv-cache-full'] }] })])
  const { asker } = setup({ search, llm })

  await asker.ask('显存打满')

  const content = llm.calls[0].messages[0].content
  assert.ok(content.includes('### 复位步骤'), '首页命中时应带上正文小节，而不是只有一句描述')
  assert.ok(content.includes('按复位按钮解除显存打满'))

  // focus 页：没被检索到，但上下文里要有它的正文
  const search2 = fakeSearch([[]])
  const llm2 = fakeLlm([llmResult({ verdict: 'ok', steps: [] })])
  const { asker: asker2 } = setup({ search: search2, llm: llm2 })

  await asker2.ask('这一页讲了什么', { focus: ['entity/paged-kv'] })

  assert.equal(llm2.calls.length, 1, '有 focus 时不触发改写')
  assert.ok(llm2.calls[0].messages[0].content.includes('KV 缓存负责推理变流'))
})

test('20. 作答请求里必须带用户问题本身（否则模型只能对着摘录泛泛而谈）', async () => {
  const search = fakeSearch([TWO_HITS])
  const llm = fakeLlm([llmResult({ verdict: 'ok', steps: [{ text: 'x', cite: ['concept/kv-cache-full'] }] })])
  const { asker } = setup({ search, llm })

  await asker.ask('显存打满怎么复位？')

  const content = llm.calls[0].messages[0].content
  // 提示词先给本轮任务说明，但问题本身必须原样出现在 user 消息里。
  assert.ok(content.includes('用户的问题：显存打满怎么复位？'), 'user 消息里必须带用户问题本身')
  assert.ok(content.includes('## concept/kv-cache-full'), '问题之后仍要带上摘录')
})

test('21. 已登记的冲突显式写进上下文（否则模型只会看到两页各说各话而判成 ok）', async () => {
  const pages = {
    ...PAGES,
    'procedure/sop-batch': {
      id: 'procedure/sop-batch',
      path: 'procedure/sop-batch.md',
      type: 'Procedure',
      title: 'SOP-批处理-03 Runner 复位与自检',
      description: '复位后必须重新自检。',
      tags: [],
      status: 'stable',
      frontmatter: {},
      body: '# 步骤\n\n1. 断电复位。\n2. 重新自检。\n',
      conflicts: [{ with: '/case/incident-2026-0412.md', topic: 'Runner 复位后是否需要重新自检', claim: '复位后必须重新自检。', theirs: '复位后未自检直接上线，当次未复发。' }],
      trust: { tier: 'unverified', lamp: 'red', label: '有矛盾', reason: 'Runner 复位后是否需要重新自检' }
    }
  }
  const search = fakeSearch([[hit('procedure/sop-batch', '步骤', '步骤', 8)]])
  const llm = fakeLlm([llmResult({ verdict: 'conflict', steps: [], conflicts: [{ topic: 'x', a: { id: 'procedure/sop-batch', quote: 'q' }, b: { id: 'procedure/sop-batch', quote: 'q' } }] })])
  const { asker } = setup({ search, llm, pages })

  await asker.ask('Runner 复位后要不要重新自检？')

  const content = llm.calls[0].messages[0].content
  assert.ok(content.includes('⚠ 本页与 case/incident-2026-0412 存在已登记的冲突：Runner 复位后是否需要重新自检'), '上下文要写出冲突对象与争点')
  assert.ok(content.includes('本页主张：复位后必须重新自检。'))
  assert.ok(content.includes('对方主张：复位后未自检直接上线，当次未复发。'))
})

// ---------------------------------------------------------------- 意图路由 / 依据继承 / 概括 / 通用模式

/** 固定正文哈希桩：与 ask.js 注入的 computeContentHash 保持同一口径。 */
const hashOf = (body) => `h:${String(body ?? '').length}`

test('22. 概括：只读 bundle（不检索、不改写），目录统计来自 bundle，空库不调模型', async () => {
  const pages = [
    clonePage('concept/kv-cache-full', { id: 'overview/all', type: 'Overview', title: '总览', description: '全库总览' }),
    clonePage('concept/kv-cache-full'),
    clonePage('entity/paged-kv'),
  ]
  const kb = bundleKb(pages)
  const search = fakeSearch([[hit('concept/kv-cache-full', '复位步骤', '复位步骤', 9)]])
  const llm = fakeLlm([llmResult({
    verdict: 'ok',
    steps: [],
    explanation: [{ text: '本库围绕显存打满与 KV 缓存。', cite: ['overview/all'], kind: 'grounded' }],
  })])
  const { asker } = setup({ kb, search, llm, computeContentHash: hashOf })
  const rec = recorder()

  const result = await asker.ask('这个知识库是什么内容的', { emit: rec.emit })

  assert.equal(result.intent, 'summarize')
  assert.equal(search.calls.length, 0, '概括分支不应走 FTS 检索')
  assert.equal(llm.calls.length, 1, '概括只调一次作答模型（不调改写）')
  assert.equal(result.catalog.title, '测试知识库')
  assert.equal(result.catalog.pages, 3)
  assert.deepEqual(result.catalog.byType, { Source: 0, Entity: 1, Concept: 1, Procedure: 0, Case: 0, Overview: 1 })
  assert.ok(result.basis.some((page) => page.id === 'overview/all'), 'Overview 页应进入依据')
  assert.ok(result.basis.some((page) => page.id === 'concept/kv-cache-full'))
  const prompt = llm.calls[0].messages[0].content
  assert.match(prompt, /概括知识库/)
  assert.match(prompt, /"pages":3/, '机器统计要以 JSON 交给模型')

  const empty = setup({ kb: bundleKb([]), search: fakeSearch([[]]), llm: fakeLlm([llmResult({ verdict: 'ok' })]), computeContentHash: hashOf })
  const emptyResult = await empty.asker.ask('这个库都讲了什么')
  assert.equal(emptyResult.verdict, 'insufficient')
  assert.equal(emptyResult.catalog.pages, 0)
  assert.equal(empty.llm.calls.length, 0, '空库不应调用模型编造主题')
})

test('23. 解释：命中哈希的上一轮依据直接重读当前页面，不再检索', async () => {
  const page = clonePage('concept/kv-cache-full')
  const kb = { page: (id) => (id === page.id ? page : null), bundle: () => ({ byId: new Map([[page.id, page]]) }) }
  const search = fakeSearch([TWO_HITS])
  const llm = fakeLlm([llmResult({
    verdict: 'ok',
    steps: [],
    explanation: [{ text: '简单说：先阻塞，再按复位按钮。', cite: ['concept/kv-cache-full'], kind: 'grounded' }],
  })])
  const { asker } = setup({ kb, search, llm, computeContentHash: hashOf })
  const rec = recorder()

  const result = await asker.ask('讲的通俗一些，我看不太懂', {
    history: [{ question: '显存打满怎么复位', answer: '先阻塞再复位', basis: [{ id: page.id, contentHash: hashOf(page.body) }] }],
    emit: rec.emit,
  })

  assert.equal(result.intent, 'explain')
  assert.equal(search.calls.length, 0, '解释分支应复用上一轮依据而不是重新检索')
  assert.deepEqual(result.basis.map((item) => item.id), ['concept/kv-cache-full'])
  assert.equal(result.basis[0].inherited, true, '依据页要标出是承接上一轮的')
  const basisEvent = rec.events.find((event) => event[0] === 'basis')[1]
  assert.equal(basisEvent.intent, 'explain')
  assert.equal(basisEvent.inherited, true)
  assert.equal(result.verdict, 'ok')
  assert.deepEqual(result.used, ['concept/kv-cache-full'])
  const prompt = llm.calls[0].messages[0].content
  assert.match(prompt, /只供理解指代/, '历史只能用于理解指代')
  assert.match(prompt, /通俗解释|explanation/)
})

test('24. 解释：哈希不符 / 页面已删 / 无 hash 的历史依据都不继承，回退普通检索', async () => {
  const page = clonePage('concept/kv-cache-full')
  const kb = { page: (id) => (id === page.id ? page : null), bundle: () => ({ byId: new Map([[page.id, page]]) }) }
  const llm = fakeLlm([llmResult({ verdict: 'ok', steps: [{ text: 'x', cite: ['concept/kv-cache-full'] }] })])

  for (const basis of [
    [{ id: page.id, contentHash: 'h:0' }],
    [{ id: 'concept/deleted', contentHash: hashOf(page.body) }],
    [{ id: page.id }],
  ]) {
    const search = fakeSearch([TWO_HITS])
    const { asker } = setup({ kb, search, llm: fakeLlm([llmResult({ verdict: 'ok', steps: [{ text: 'x', cite: ['concept/kv-cache-full'] }] })]), computeContentHash: hashOf })
    const result = await asker.ask('换个说法解释一下', {
      history: [{ question: 'q', answer: 'a', basis }],
    })
    assert.equal(search.calls.length, 1, '无法继承时要回退到当前检索')
    assert.equal(result.intent, 'explain')
    assert.ok(result.basis.every((item) => item.inherited !== true), '不应把失效页面标成继承')
  }
})

test('25. 追问新实体：当前检索不到该实体时，不用上一轮页面冒充证据', async () => {
  const page = clonePage('concept/kv-cache-full')
  const kb = { page: (id) => (id === page.id ? page : null), bundle: () => ({ byId: new Map([[page.id, page]]) }) }
  const search = fakeSearch([[]])
  const llm = fakeLlm([llmResult(['gqa', '分组查询注意力'])])
  const { asker } = setup({ kb, search, llm, computeContentHash: hashOf })
  const rec = recorder()

  const result = await asker.ask('那 GQA 呢', {
    history: [{ question: '注意力变体有哪些', answer: 'MHA / MQA', basis: [{ id: page.id, contentHash: hashOf(page.body) }] }],
    emit: rec.emit,
  })

  assert.equal(result.intent, 'followup')
  assert.equal(result.verdict, 'not_found')
  assert.deepEqual(result.basis, [], '没有 GQA 证据时不能把上一轮页面当依据')
  assert.match(result.note, /GQA/)
  assert.equal(llm.calls.length, 1, '只允许一次改写尝试，不额外作答')
})

test('26. 追问新实体：当前命中排在前，上一轮依据只做补充且去重限量', async () => {
  const gqa = clonePage('concept/kv-cache-full', {
    id: 'concept/gqa',
    title: 'GQA 分组查询注意力',
    description: 'GQA 通过分组共享 KV 头降低推理开销。',
    body: '# GQA\n\n分组共享 KV 头。\n',
  })
  const prev = clonePage('concept/kv-cache-full')
  const pages = { [gqa.id]: gqa, [prev.id]: prev }
  const kb = { page: (id) => pages[id] ?? null, bundle: () => ({ byId: new Map(Object.entries(pages)) }) }
  const search = fakeSearch([[hit('concept/gqa', 'GQA', 'GQA', 8)]])
  const llm = fakeLlm([llmResult({ verdict: 'ok', steps: [{ text: 'GQA 分组共享 KV 头。', cite: ['concept/gqa'] }] })])
  const { asker } = setup({ kb, search, llm, computeContentHash: hashOf })

  const result = await asker.ask('那 GQA 呢', {
    history: [{ question: '注意力变体', answer: 'MHA/MQA', basis: [{ id: prev.id, contentHash: hashOf(prev.body) }] }],
  })

  assert.equal(result.intent, 'followup')
  assert.equal(result.basis[0].id, 'concept/gqa', '当前问题命中的页面必须排第一')
  assert.ok(result.basis.length <= 8)
  assert.equal(result.verdict, 'ok')
})

test('27. 解释段落：非法 cite 被剔除；只剩类比时 ok 降级 insufficient；类比不计入 used', async () => {
  const bad = fakeLlm([llmResult({
    verdict: 'ok',
    steps: [],
    explanation: [
      { text: '依据不在本轮资料里。', cite: ['concept/not-in-basis'], kind: 'grounded' },
      { text: '可以把它想成快递分拣。', cite: [], kind: 'analogy' },
    ],
  })])
  const first = setup({ llm: bad })
  const downgraded = await first.asker.ask('解释一下复位步骤')
  assert.equal(downgraded.verdict, 'insufficient', '没有带有效引用的 grounded 段落不能保持 ok')
  assert.deepEqual(downgraded.used, [], '类比与非法引用都不进 used')

  const good = fakeLlm([llmResult({
    verdict: 'ok',
    steps: [],
    explanation: [
      { text: '先阻塞并施加待处理队列。', cite: ['concept/kv-cache-full'], kind: 'grounded' },
      { text: '像先把车停稳再动手。', cite: [], kind: 'analogy' },
    ],
  })])
  const second = setup({ llm: good })
  const kept = await second.asker.ask('解释一下复位步骤')
  assert.equal(kept.verdict, 'ok')
  assert.deepEqual(kept.used, ['concept/kv-cache-full'])
  assert.equal(kept.explanation.length, 2)
  assert.equal(kept.explanation[1].kind, 'analogy')
})

test('28. 显式通用模式：走独立提示词、返回 generalText、不检索、basis 为空', async () => {
  const search = fakeSearch([TWO_HITS])
  const llm = fakeLlm([{ json: { text: '通用解释：这一类方法通常以空间换时间。' }, usage: { input: 3, output: 7 }, attempts: 1 }])
  const { asker } = setup({ search, llm })
  const rec = recorder()

  const result = await asker.ask('MoE 的通信开销大在哪', { mode: 'general', emit: rec.emit })

  assert.equal(result.intent, 'general')
  assert.equal(result.verdict, 'ok')
  assert.match(result.generalText, /通用解释/)
  assert.deepEqual(result.basis, [])
  assert.equal(search.calls.length, 0, '通用模式不检索知识库')
  assert.notEqual(llm.calls[0].system, ASK_SYSTEM_PROMPT, '通用模式必须用独立提示词')
  assert.doesNotMatch(llm.calls[0].messages[0].content, /## concept\//)
})
