/**
 * llm.js — 宿主 `ctx.llm` 的唯一封装（约定 §5.7）。
 *
 * - 不静态 import 任何宿主（DSH）包：自己汇编 stream chunk（约定 §2）。
 * - 模型选择：优先知识库自己的偏好（`modelOverride(kb)`，见 model-pref.js），
 *   没有就回退 `agentDefaultModel.currentSelection()`；始终不设 `purpose`。
 * - 失败分级：HTTP 429 / ≥500 / 网络类 → `LLM_RETRYABLE`；超时 → `LLM_TIMEOUT`；
 *   其余 → `LLM_FATAL`；调用方主动取消 → `LLM_ABORTED`（不可重试）。
 * - 可重试错误退避 300ms、900ms，最多 3 次尝试；`attempts` 计入返回值。
 * - 截断检测：`finish.kind === 'max-tokens'`，或 JSON 解析失败且输出 token 逼近 `maxTokens`。
 * - JSON 被输出上限截断时，调用方可用 `maxContinuations` 开启自动续写：把已输出的
 *   半截文本作为 assistant 消息放回对话，让模型从断点继续，直到 JSON 收尾。
 * - 日志只走注入的 `logger`（默认 no-op），不打印到控制台。
 *
 * @typedef {{ provider: string, model: string }} Selection
 * @typedef {{ input: number, output: number }} LlmUsage
 * @typedef {Object} LlmCallOptions
 * @property {string} [system]            系统提示词
 * @property {object[]} [messages]        消息数组（原样透传）
 * @property {number} [maxTokens]         输出 token 上限
 * @property {number} [timeoutMs]         本次调用的超时（毫秒，缺省 120000）
 * @property {AbortSignal} [signal]       调用方取消信号
 * @property {boolean} [json]             是否从文本里抽取 JSON
 * @property {string|string[]} [reasoningEffort] 期望的推理档位（如 'low'；数组按优先顺序）；只有模型支持的档位才会传给宿主，缺省按宿主默认
 * @property {number} [maxContinuations]  JSON 被截断时最多自动续写几次（缺省 0 = 不续写）
 * @property {boolean} [interactive]      交互式调用（问答）：DSH 会话正在运行时立即让行而不是排队
 * @typedef {Object} LlmResult
 * @property {string} text                模型输出文本
 * @property {unknown} [json]             json 模式下的解析结果
 * @property {LlmUsage} usage             token 用量
 * @property {string|null} finishKind     模型结束原因（缺省 null）
 * @property {boolean} truncated          是否判定为截断
 * @property {number} attempts            实际尝试次数
 * @property {number} continuations       自动续写次数（正常单次调用为 0）
 * @typedef {{ info?: Function, warn?: Function, error?: Function }} LlmLogger
 * @typedef {{ currentSelection?: () => ({ provider?: string, model?: string } | null) }} AgentDefaultModel
 */

const DEFAULT_TIMEOUT_MS = 120000
const MAX_ATTEMPTS = 3
const BACKOFF_MS = [300, 900]
/**
 * 429 / 供应商限流时的退避：比普通错误长得多。网关（第三方中转）通常按并发/账户
 * 额度排队，短退避只会继续挤占别人的槽位，反而把同一账号上的其它会话（比如聊天）
 * 堵得更久。
 */
const RATE_LIMIT_BACKOFF_MS = [2000, 8000]
const RAW_LIMIT = 2000
const TRUNCATION_RATIO = 0.95
/** 默认采样温度：低温度让结构化 JSON 更稳定、更少编造。 */
const DEFAULT_TEMPERATURE = 0.2
/** 截断续写时追加的用户指令：要求紧接断点补完 JSON。 */
const CONTINUATION_PROMPT =
  '你上一条输出在末尾被截断了。请紧接着断点继续输出剩余内容：不要重复已经输出的任何字符，不要解释，' +
  '不要加代码围栏，不要额外换行或空格，直到 JSON 完整收尾。'

/** 构造「原始对话 + 半截输出 + 续写指令」的消息数组。 */
function continuationMessages(messages, partial) {
  return [
    ...messages,
    { role: 'assistant', content: partial },
    { role: 'user', content: CONTINUATION_PROMPT },
  ]
}

/** 超时类 failure.code（比较前统一小写、空白/连字符转下划线）。 */
const TIMEOUT_CODES = new Set([
  'timeout',
  'timedout',
  'etimedout',
  'request_timeout',
  'deadline_exceeded',
  'llm_timeout',
])

/** 网络 / 限流 / 服务端过载类 failure.code —— 按可重试处理。 */
const NETWORK_CODES = new Set([
  'network',
  'network_error',
  'econnreset',
  'econnrefused',
  'econnaborted',
  'epipe',
  'enotfound',
  'eai_again',
  'enetunreach',
  'ehostunreach',
  'socket_hang_up',
  'fetch_error',
  'connection_error',
  'rate_limit',
  'rate_limited',
  'ratelimit',
  'too_many_requests',
  'overloaded',
  'overloaded_error',
  'server_error',
  'service_unavailable',
  'unavailable',
  'api_error',
])

/** 已知且无需告警的结束原因（aborted/error 在更早处抛错）。 */
const QUIET_FINISH_KINDS = new Set(['stop', 'tool-calls', 'max-tokens'])

function noop() {}

function normalizeLogger(logger) {
  const pick = (name) =>
    typeof logger?.[name] === 'function' ? logger[name].bind(logger) : noop
  return { info: pick('info'), warn: pick('warn'), error: pick('error') }
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 创建一个带 `code` / `retryable` 的 Error（约定 §2 的错误约定）。
 * @param {string} code
 * @param {string} message
 * @param {{ retryable?: boolean, failure?: unknown, cause?: unknown, rateLimited?: boolean, status?: number }} [extra]
 * @returns {Error & { code: string, retryable: boolean, failure?: unknown, cause?: unknown, attempts?: number, rateLimited?: boolean, status?: number }}
 */
function llmError(code, message, { retryable = false, failure, cause, rateLimited, status } = {}) {
  const err = new Error(message)
  err.code = code
  err.retryable = retryable === true
  if (failure !== undefined) err.failure = failure
  if (cause !== undefined) err.cause = cause
  if (rateLimited === true) err.rateLimited = true
  if (Number.isFinite(status) && status > 0) err.status = status
  return err
}

function abortError() {
  return llmError('LLM_ABORTED', '模型调用已被调用方取消', { retryable: false })
}

/** 从任意 failure / 抛出的错误里取可读消息。 */
function failureMessage(failure) {
  if (typeof failure?.message === 'string' && failure.message.trim()) return failure.message
  if (typeof failure === 'string' && failure.trim()) return failure
  return '未知错误'
}

/** failure.code 归一化：'ECONNRESET' / 'rate-limit' → 'econnreset' / 'rate_limit'。 */
function normalizeFailureCode(code) {
  if (code === undefined || code === null) return ''
  return String(code).trim().toLowerCase().replace(/[\s-]+/g, '_')
}

/**
 * 失败分级（约定 §5.7）。
 * @param {{ status?: unknown, code?: unknown, message?: unknown } | null | undefined} failure
 * @returns {{ code: 'LLM_RETRYABLE'|'LLM_TIMEOUT'|'LLM_FATAL', retryable: boolean, message: string, rateLimited?: boolean, status?: number }}
 */
function classifyFailure(failure) {
  const message = failureMessage(failure)
  const status = Number(failure?.status)
  const normalizedCode = normalizeFailureCode(failure?.code)

  if (status === 429) {
    return {
      code: 'LLM_RETRYABLE',
      retryable: true,
      rateLimited: true,
      status,
      message: `模型调用被限流（429）：${message}`,
    }
  }
  if (Number.isFinite(status) && status >= 500) {
    return {
      code: 'LLM_RETRYABLE',
      retryable: true,
      message: `模型服务错误（${status}）：${message}`,
    }
  }
  if (TIMEOUT_CODES.has(normalizedCode)) {
    return {
      code: 'LLM_TIMEOUT',
      retryable: true,
      message: `模型调用超时：${message}`,
    }
  }
  if (NETWORK_CODES.has(normalizedCode)) {
    return {
      code: 'LLM_RETRYABLE',
      retryable: true,
      message: `模型调用网络错误（${String(failure?.code)}）：${message}`,
    }
  }
  // 没有 status/code、但消息里明说是超时的（供应商侧超时 / 流被中止）也按可重试的超时处理。
  if (/timeout|timed out|aborted due to timeout/i.test(String(message))) {
    return {
      code: 'LLM_TIMEOUT',
      retryable: true,
      message: `模型调用超时：${message}`,
    }
  }
  const statusText = Number.isFinite(status) && status > 0 ? `（${status}）` : ''
  return {
    code: 'LLM_FATAL',
    retryable: false,
    message: `模型调用失败${statusText}：${message}`,
  }
}

/** 去掉 Markdown ``` 围栏标记（含紧跟其后的语言标记），保留围栏内容。 */
function stripCodeFences(text) {
  if (!text.includes('```')) return text
  return text.replace(/```[A-Za-z0-9_+.-]*/g, '')
}

/**
 * 从文本里取第一个括号配对完整的 `{…}` 或 `[…]`。
 * 字符串内的括号、转义引号正确处理；未闭合或括号错配 → null。
 * @param {string} text
 * @returns {string|null}
 */
function extractJsonCandidate(text) {
  const start = text.search(/[{[]/)
  if (start < 0) return null

  const stack = []
  let inString = false
  let escaped = false

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch)
      continue
    }
    if (ch === '}' || ch === ']') {
      const open = stack.pop()
      if ((ch === '}' && open !== '{') || (ch === ']' && open !== '[')) return null
      if (stack.length === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

/**
 * 宽松 JSON 解析：剥围栏 → 取第一个完整 JSON 值 → JSON.parse。
 * 失败抛 `LLM_BAD_JSON`，`err.raw` 为原文前 2000 字符。
 * @param {string} text
 * @returns {unknown}
 */
function parseJsonLoose(text) {
  const source = typeof text === 'string' ? text : ''
  const candidate = extractJsonCandidate(stripCodeFences(source))
  const fail = (message, cause) => {
    const err = llmError('LLM_BAD_JSON', message, { retryable: false, cause })
    err.raw = source.slice(0, RAW_LIMIT)
    return err
  }
  if (!candidate) throw fail('模型返回里没有完整的 JSON 对象或数组')
  try {
    return JSON.parse(candidate)
  } catch (err) {
    throw fail('模型返回的 JSON 无法解析', err)
  }
}

/** 输出 token 是否逼近 maxTokens（截断的旁证）。 */
function looksTokenTruncated(outputTokens, maxTokens) {
  if (!Number.isFinite(maxTokens) || maxTokens <= 0) return false
  if (!Number.isFinite(outputTokens) || outputTokens <= 0) return false
  return outputTokens >= maxTokens * TRUNCATION_RATIO
}

function normalizeTokenCount(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function normalizeTimeout(timeoutMs) {
  const n = Number(timeoutMs)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_TIMEOUT_MS
}

/**
 * @param {{ llm?: { stream?: Function }, agentDefaultModel?: AgentDefaultModel, resolveOverride?: (kb: string) => ({ provider:string, model:string } | null), channel?: { acquire?: (provider:string, signal?:AbortSignal, opts?:{interactive?:boolean}) => Promise<{signal?:AbortSignal, release?:()=>void}> }, logger?: LlmLogger, sleep?: (ms: number) => Promise<unknown>, now?: () => Date }} [deps]
 */
export function createLlm({ llm, agentDefaultModel, resolveOverride, channel, logger, sleep, now, temperature = DEFAULT_TEMPERATURE } = {}) {
  const log = normalizeLogger(logger)
  const doSleep = typeof sleep === 'function' ? sleep : defaultSleep
  const clock = typeof now === 'function' ? now : () => new Date()

  /**
   * 当前生效的模型选择。
   * 顺序：① 该知识库自己指定的模型（`resolveOverride`）→ ② DSH 的默认模型。
   * @param {string} [kb] 知识库名（缺省 = 不查偏好）
   * @returns {{ provider:string, model:string, source:'kb'|'default' } | null}
   */
  function selection(kb) {
    const override = readOverride(kb)
    if (override) return { ...override, source: 'kb' }
    try {
      const sel = agentDefaultModel?.currentSelection?.()
      if (!sel || typeof sel.provider !== 'string' || !sel.provider) return null
      if (typeof sel.model !== 'string' || !sel.model) return null
      return { provider: sel.provider, model: sel.model, source: 'default' }
    } catch (err) {
      log.warn('读取默认模型选择失败', { error: String(err?.message ?? err).slice(0, 200) })
      return null
    }
  }

  /** 读知识库级模型偏好；没注入解析器 / 读不出就是 null。 */
  function readOverride(kb) {
    if (typeof resolveOverride !== 'function' || typeof kb !== 'string' || kb === '') return null
    try {
      const got = resolveOverride(kb)
      if (!got || typeof got.provider !== 'string' || typeof got.model !== 'string') return null
      if (got.provider === '' || got.model === '') return null
      return { provider: got.provider, model: got.model }
    } catch (err) {
      log.warn('读取知识库模型偏好失败', { error: String(err?.message ?? err).slice(0, 200) })
      return null
    }
  }

  /** 把流里抛出的错误映射成带 code 的 LLM 错误。 */
  function mapStreamError(rawErr, { timeoutSignal, signal, budget, provider, model }) {
    if (signal?.aborted) return abortError()
    if (timeoutSignal.aborted) {
      return llmError('LLM_TIMEOUT', `模型调用超时（${budget}ms）`, { retryable: true })
    }
    const failure = rawErr?.failure ?? {
      message: rawErr?.message,
      code: rawErr?.code,
      status: rawErr?.status,
    }
    const mapped = classifyFailure(failure)
    log.warn('模型调用失败', { provider, model, code: mapped.code, failure })
    return llmError(mapped.code, mapped.message, {
      retryable: mapped.retryable,
      failure,
      cause: rawErr,
      rateLimited: mapped.rateLimited,
      status: mapped.status,
    })
  }

  /**
   * 模型能力缓存：`Map<route, Promise<LlmResolvedModelInfo|null>>`。
   * 推理档位和默认输出上限都要用同一次 `resolveModelInfo`，所以共用一份缓存，
   * 避免每次调用都多问一次宿主（也避免测试/宿主侧重复计数）。
   */
  const modelInfoCache = new Map()

  /**
   * 取某条路由的模型能力；拿不到 / 报错返回 null（不阻塞调用）。
   * @param {{ provider: string, model: string }} selected
   * @param {AbortSignal} [signal]
   * @returns {Promise<any|null>}
   */
  async function modelInfo(selected, signal) {
    const key = `${selected.provider}\u0000${selected.model}`
    const cached = modelInfoCache.get(key)
    if (cached !== undefined) return cached
    const pending = (async () => {
      try {
        if (typeof llm?.resolveModelInfo !== 'function') return null
        return await llm.resolveModelInfo(selected.provider, selected.model, signal)
      } catch (err) {
        log.warn('读取模型能力失败，按宿主默认处理', { error: String(err?.message ?? err).slice(0, 200) })
        // 失败不缓存：下一轮再试（可能只是一次超时/取消）。
        modelInfoCache.delete(key)
        return null
      }
    })()
    modelInfoCache.set(key, pending)
    return pending
  }

  /**
   * 解析本次调用要传的推理档位。只有模型明确支持的档位才传（宿主适配器对不支持的档位会抛
   * `UNSUPPORTED_REASONING_EFFORT`）；拿不到能力或没给档位时**不传**，按宿主默认。
   * @param {{ provider: string, model: string }} selected
   * @param {string|string[]|undefined} wanted 期望档位（数组 = 按优先顺序取第一个支持的）
   * @param {AbortSignal} [signal]
   * @returns {Promise<string|undefined>}
   */
  async function resolveEffort(selected, wanted, signal) {
    const preferences = (Array.isArray(wanted) ? wanted : [wanted]).filter((id) => typeof id === 'string' && id !== '')
    if (preferences.length === 0) return undefined
    const info = await modelInfo(selected, signal)
    const efforts = info?.reasoning?.efforts
    if (!Array.isArray(efforts)) return undefined
    const supported = new Set(efforts.map((entry) => entry?.id).filter(Boolean))
    return preferences.find((id) => supported.has(id))
  }

  /**
   * 把消息规整成宿主适配器要的形状：`content` 必须是**内容块数组**
   * （`dsh-llm-pi-ai` 直接对 `message.content` 调 `.some(...)`，传字符串会报
   * `content.some is not a function`）。字符串内容自动包成 `[{ type: 'text', text }]`；
   * 已经是数组的（含图片块）原样保留。
   * @param {unknown} messages
   * @returns {object[]}
   */
  function normalizeMessages(messages) {
    if (!Array.isArray(messages)) return []
    return messages.map((message) => {
      if (!message || typeof message !== 'object') return message
      const content = /** @type {any} */ (message).content
      if (typeof content === 'string') return { ...message, content: [{ type: 'text', text: content }] }
      if (Array.isArray(content)) return message
      if (content === undefined || content === null) return { ...message, content: [] }
      return { ...message, content: [content] }
    })
  }

  /** 路由的宿主默认输出上限缓存：`Map<route, number|null>`（null = 宿主没给 / 拿不到）。 */
  const defaultCapCache = new Map()

  /**
   * 宿主给这条路由物化的默认输出上限（`LlmResolvedModelInfo.defaultMaxTokens`）。
   * 调用方不传 maxTokens 时由适配器决定，我们拿它的值来判断「输出是否逼近上限」，
   * 也把它写进结果与错误里，方便界面显示「被截断了多少」。
   * @param {{ provider: string, model: string }} selected
   * @param {AbortSignal} [signal]
   * @returns {Promise<number|null>}
   */
  async function resolveDefaultCap(selected, signal) {
    const key = `${selected.provider}\u0000${selected.model}`
    if (defaultCapCache.has(key)) return defaultCapCache.get(key)
    const info = await modelInfo(selected, signal)
    const value = Number(info?.defaultMaxTokens)
    const cap = Number.isFinite(value) && value > 0 ? value : null
    defaultCapCache.set(key, cap)
    return cap
  }

  /** 单次尝试：调 stream、汇编 chunk、判定结束原因、抽取 JSON。 */
  async function runOnce({ selected, system, messages, maxTokens, signal, json, budget, reasoningEffort }) {
    const timeoutSignal = AbortSignal.timeout(budget)
    // 本地 abort 只在本次尝试结束时触发：即使适配器/流已经收尾，也保证底层请求
    // 不会以 keep-alive / 悬挂连接的形式继续占着模型网关的槽位。
    const localAbort = new AbortController()
    const combined = AbortSignal.any([...(signal ? [signal] : []), timeoutSignal, localAbort.signal])
    const options = {
      provider: selected.provider,
      model: selected.model,
      messages: normalizeMessages(messages),
      signal: combined,
    }
    const effort = await resolveEffort(selected, reasoningEffort, combined)
    if (effort !== undefined) options.reasoningEffort = effort
    // 结构化抽取类任务用低温度：输出更稳定、更少编造（传 null 可关闭）。
    if (Number.isFinite(temperature)) options.temperature = temperature
    // system / maxTokens 为空时不传（避免把空串或非法值塞给适配器）
    if (typeof system === 'string' && system.length > 0) options.system = system
    const declaredCap = Number.isFinite(maxTokens) && maxTokens > 0 ? maxTokens : undefined
    if (declaredCap !== undefined) options.maxTokens = declaredCap
    // 没显式给上限时向宿主问一次「这条路由的默认上限」，只用于截断判定与诊断展示。
    const effectiveCap = declaredCap ?? (await resolveDefaultCap(selected, combined))

    let text = ''
    let usage = { input: 0, output: 0 }
    let finishKind = null
    let finishFailure = null

    let stream
    try {
      stream = llm.stream(options)
    } catch (rawErr) {
      throw mapStreamError(rawErr, {
        timeoutSignal,
        signal,
        budget,
        provider: selected.provider,
        model: selected.model,
      })
    }
    if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') {
      throw llmError('LLM_FATAL', 'llm.stream 未返回可迭代的流', { retryable: false })
    }

    try {
      for await (const chunk of stream) {
        const type = chunk?.type
        if (type === 'text-delta') {
          // reasoning-delta / block-start / block-end / tool-call-delta 一律忽略
          if (typeof chunk.text === 'string') text += chunk.text
        } else if (type === 'usage') {
          usage = {
            input: normalizeTokenCount(chunk.usage?.inputTokens),
            output: normalizeTokenCount(chunk.usage?.outputTokens),
          }
        } else if (type === 'finish') {
          finishKind = typeof chunk.reason?.kind === 'string' ? chunk.reason.kind : null
          finishFailure = chunk.reason?.failure ?? null
        }
      }
    } catch (rawErr) {
      throw mapStreamError(rawErr, {
        timeoutSignal,
        signal,
        budget,
        provider: selected.provider,
        model: selected.model,
      })
    } finally {
      localAbort.abort()
    }

    // 结束原因 → 抛错 / 截断 / 正常
    if (finishKind === 'error') {
      const mapped = classifyFailure(finishFailure)
      throw llmError(mapped.code, mapped.message, {
        retryable: mapped.retryable,
        failure: finishFailure,
        rateLimited: mapped.rateLimited,
        status: mapped.status,
      })
    }
    if (finishKind === 'aborted') {
      if (signal?.aborted) throw abortError()
      if (timeoutSignal.aborted) {
        throw llmError('LLM_TIMEOUT', `模型调用超时（${budget}ms）`, { retryable: true })
      }
      const mapped = finishFailure
        ? classifyFailure(finishFailure)
        : { code: 'LLM_FATAL', retryable: false, message: '模型调用被中止' }
      throw llmError(mapped.code, mapped.message, {
        retryable: mapped.retryable,
        failure: finishFailure ?? undefined,
        rateLimited: mapped.rateLimited,
        status: mapped.status,
      })
    }

    if (finishKind === null) {
      log.warn('模型流没有返回结束原因', {
        provider: selected.provider,
        model: selected.model,
      })
    } else if (!QUIET_FINISH_KINDS.has(finishKind)) {
      log.warn('未知的模型结束原因', {
        provider: selected.provider,
        model: selected.model,
        finishKind,
      })
    }

    let truncated = finishKind === 'max-tokens'

    let jsonValue
    if (json === true) {
      try {
        jsonValue = parseJsonLoose(text)
      } catch (err) {
        if (!truncated && looksTokenTruncated(usage.output, effectiveCap)) truncated = true
        if (truncated) err.truncated = true
        if (usage.output > 0) err.outputTokens = usage.output
        if (effectiveCap !== null && effectiveCap !== undefined) err.maxTokens = effectiveCap
        err.usage = { input: usage.input, output: usage.output }
        // 续写需要从断点原文接着拼；普通坏 JSON 仍只依赖前 2000 字的 raw。
        if (truncated) err.text = text
        throw err
      }
    }

    return { text, json: jsonValue, usage, finishKind, truncated, maxTokens: effectiveCap ?? null }
  }

  /**
   * 一次性调用（带超时与退避重试）。
   * @param {LlmCallOptions} [opts]
   * @returns {Promise<LlmResult>}
   */
  async function call({
    system,
    messages,
    maxTokens,
    timeoutMs,
    signal,
    json = false,
    reasoningEffort,
    kb,
    maxContinuations = 0,
    interactive = false,
  } = {}) {
    const selected = selection(kb)
    if (!selected) {
      const err = llmError('LLM_FATAL', 'LLM 模型未配置：agentDefaultModel.currentSelection() 不可用', {
        retryable: false,
      })
      err.attempts = 0
      throw err
    }
    if (!llm || typeof llm.stream !== 'function') {
      const err = llmError('LLM_FATAL', '宿主 llm.stream 不可用', { retryable: false })
      err.attempts = 0
      throw err
    }
    if (signal?.aborted) {
      const err = abortError()
      err.attempts = 0
      throw err
    }

    const budget = normalizeTimeout(timeoutMs)
    const requestMessages = Array.isArray(messages) ? messages : []
    const requestMaxTokens = Number.isFinite(maxTokens) && maxTokens > 0 ? maxTokens : undefined
    const continuationLimit =
      Number.isFinite(maxContinuations) && maxContinuations > 0 ? Math.trunc(maxContinuations) : 0

    let lease = null
    try {
      if (channel && typeof channel.acquire === 'function') {
        lease = await channel.acquire(selected.provider, signal, { interactive })
      }
      const callSignal =
        lease && lease.signal ? AbortSignal.any([...(signal ? [signal] : []), lease.signal]) : signal

      let attempt = 0
      let continuations = 0
      let assembling = false
      let accumulated = ''
      let messagesForCall = requestMessages
      let jsonForCall = json
      const usage = { input: 0, output: 0 }
      while (true) {
        attempt += 1
        try {
          const result = await runOnce({
            selected,
            system,
            messages: messagesForCall,
            maxTokens: requestMaxTokens,
            signal: callSignal,
            json: jsonForCall,
            budget,
            reasoningEffort,
          })
          usage.input += result.usage.input
          usage.output += result.usage.output
          if (!assembling) return { ...result, usage, attempts: attempt, continuations: 0 }

          accumulated += result.text
          try {
            const parsed = parseJsonLoose(accumulated)
            return {
              text: accumulated,
              json: parsed,
              usage,
              finishKind: result.finishKind,
              truncated: false,
              maxTokens: result.maxTokens,
              attempts: attempt,
              continuations,
            }
          } catch (parseErr) {
            const hitCap = result.truncated || looksTokenTruncated(result.usage.output, result.maxTokens)
            if (hitCap && continuations < continuationLimit) {
              continuations += 1
              messagesForCall = continuationMessages(requestMessages, accumulated)
              continue
            }
            parseErr.text = accumulated
            parseErr.truncated = hitCap
            parseErr.outputTokens = result.usage.output
            if (result.maxTokens !== null && result.maxTokens !== undefined) parseErr.maxTokens = result.maxTokens
            parseErr.continuations = continuations
            parseErr.attempts = attempt
            parseErr.usage = usage
            throw parseErr
          }
        } catch (rawErr) {
          const err = rawErr instanceof Error ? rawErr : new Error(String(rawErr))
          if (typeof err.attempts !== 'number') err.attempts = attempt

          // DSH 会话插进来用了同一个模型渠道：本次星图调用主动让行，交给用户重试。
          if (lease && lease.signal?.aborted && !(signal?.aborted)) {
            const reason = lease.signal.reason
            const yielded = llmError(
              reason?.code || 'LLM_CHANNEL_YIELDED',
              reason?.message || 'DSH 会话开始后，知识星图已让出模型通道，请稍后重试',
              { retryable: reason?.retryable === true }
            )
            yielded.attempts = attempt
            throw yielded
          }

          // JSON 撞上输出上限：进入自动续写（只对 json 模式、且错误里带着完整半截文本时）。
          if (
            !assembling &&
            jsonForCall &&
            continuationLimit > 0 &&
            err.code === 'LLM_BAD_JSON' &&
            err.truncated === true &&
            typeof err.text === 'string'
          ) {
            assembling = true
            jsonForCall = false
            accumulated = err.text
            if (err.usage) {
              usage.input += Number(err.usage.input) || 0
              usage.output += Number(err.usage.output) || 0
            }
            continuations = 1
            messagesForCall = continuationMessages(requestMessages, accumulated)
            continue
          }

          if (!err.retryable || attempt >= MAX_ATTEMPTS) throw err
          if (callSignal?.aborted) {
            const aborted = abortError()
            aborted.attempts = attempt
            throw aborted
          }

          // 限流（429）走长退避：第三方网关常按并发/额度排队，短退避等于继续挤占槽位，
          // 会把同一账号上的其它调用（例如正在聊天的会话）一起拖住。
          const rateLimited = /** @type {any} */ (err).rateLimited === true
          const table = rateLimited ? RATE_LIMIT_BACKOFF_MS : BACKOFF_MS
          const delay = table[Math.min(attempt - 1, table.length - 1)]
          log.warn(rateLimited ? '模型调用被限流，退避后重试' : '模型调用失败，退避后重试', {
            code: err.code,
            attempt,
            delayMs: delay,
            at: clock().toISOString(),
          })
          await doSleep(delay)
          if (callSignal?.aborted) {
            const aborted = abortError()
            aborted.attempts = attempt
            throw aborted
          }
        }
      }

      // 理论上不可达（每次失败要么返回要么抛出）。
      throw llmError('LLM_FATAL', '模型调用未产生结果', { retryable: false })
    } finally {
      try {
        lease?.release?.()
      } catch {
        /* 释放失败不影响调用结果 */
      }
    }
  }

  return { call, selection }
}
