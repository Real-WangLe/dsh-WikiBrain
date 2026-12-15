/**
 * ask.js — 检索 + 带引用的问答（约定 §3.6 AskResult、§5.12）。
 *
 * 流程（约定 §5.12 / 设计文档 §5.3）：
 *   关键词检索（≤ 8 小节，可叠加 focus）→ emit('basis', {rewritten:false})
 *   → 空结果时让模型改写成 3–6 个关键词再检索一次 → emit('basis', {rewritten:true})
 *   → 仍空则 verdict:'not_found'（不再调模型作答）
 *   → 拼上下文（每页 ID/标题/类型/信任/描述/命中小节全文，总量 ≤ 12000 字符）
 *   → 调模型要 JSON → 校验（引用 ID 必须在依据里）→ emit('answer') → 返回。
 *
 * 依赖全部由调用方注入（`kb` / `search` / `llm`），本模块不 import 任何宿主包，
 * 也不 import `search.js` / `kb.js`；不写 `console.*`，日志只走注入的 `logger`。
 *
 * @typedef {{ id:string, title:string, type:string, lamp:string, label:string, sections:string[] }} BasisPage
 * @typedef {{ text:string, cite:string[] }} AskStep
 * @typedef {{ topic:string, a:{id:string, quote:string}, b:{id:string, quote:string} }} AskConflict
 * @typedef {Object} AskResult
 * @property {'ok'|'insufficient'|'conflict'|'not_found'} verdict
 * @property {AskStep[]} steps
 * @property {string} [note]
 * @property {AskConflict[]} [conflicts]
 * @property {string[]} [missing]
 * @property {string[]} used
 * @property {BasisPage[]} basis
 * @property {{input:number, output:number}} tokens
 */

export const ASK_SYSTEM_PROMPT = `你是本地知识库的问答助手。默认只能依据本轮「资料」里的知识页作答；历史问答只帮助理解用户的指代，不能作为事实、证据或引用来源。

硬性规则：
1. 只使用本轮资料里的内容，不得引入外部知识、常识、推测或资料里没有的细节。
2. 每条事实性步骤或解释段落都必须带 cite；ID 必须原样来自本轮资料中「## <ID>｜…」的标题，不得编造、缩写或改写。
3. 事实查询可用 steps；解释或追问可用 explanation 段落，先用清楚口语重述资料结论。只有明确放在 explanation 中且 kind 为 "analogy" 的句子才是类比；类比不能代替事实，也不需要 cite。
4. 资料不足以回答时，verdict 用 "insufficient"，并在 missing 里逐条说明缺少什么。不能用通用常识补齐精确值。
5. 页面之间有矛盾时，verdict 用 "conflict"，在 conflicts 里给出两边页面 ID 与资料原文；不要把其中一方当成定论。
6. 可以依据资料回答时 verdict 用 "ok"。不得把无引用的内容包装成库内事实。
7. 只输出一个 JSON 对象，不要输出解释、Markdown 围栏或 JSON 以外文字。
8. steps 最多 6 条，每条不超过 60 字；explanation 最多 8 段，每段不超过 600 字；note 不超过 120 字；missing 最多 3 条，每条不超过 40 字；conflicts 的 quote 每边不超过 100 字。保持简洁，避免输出截断。

输出 schema：
{"verdict":"ok|insufficient|conflict","steps":[{"text":"…","cite":["page/id"]}],"explanation":[{"text":"…","cite":["page/id"],"kind":"grounded|analogy"}],"note":"…","conflicts":[{"topic":"…","a":{"id":"…","quote":"…"},"b":{"id":"…","quote":"…"}}],"missing":["…"]}`

/** 改写问题的系统提示词（仅在首次检索为空时使用，不导出）。 */
const REWRITE_SYSTEM_PROMPT = `你在为本地知识库检索系统改写查询。把用户的问题改写成 3–6 个检索关键词：
- 关键词之间互相独立，覆盖问题里的关键实体、动作、故障现象与部件名；
- 不要疑问词、不要虚词、不要整句；
- 只输出一个 JSON 字符串数组，例如 ["混合专家","路由","负载均衡"]，不要输出解释或 Markdown 围栏。`

const DEFAULT_MAX_TOKENS = 1600
const DEFAULT_TIMEOUT_MS = 120000
const SEARCH_LIMIT = 8
const REWRITE_MAX_TOKENS = 200
const MAX_KEYWORDS = 6
const CONTEXT_LIMIT = 12000
const MAX_STEPS = 6
const MAX_SECTIONS_PER_PAGE = 4
const FOCUS_SECTION = '（指定页面）'
const VERDICTS = new Set(['ok', 'insufficient', 'conflict'])
const NOT_FOUND_NOTE = '没检索到相关页面'
const NOT_FOUND_MISSING = '可导入相关资料后再问'
const NO_STEPS_MISSING = '检索到的页面不足以给出可引用的步骤'
const DEFAULT_MISSING = '资料不足以回答该问题'
const MAX_EXPLANATIONS = 8
const MAX_EXPLANATION_CHARS = 600
const GENERAL_SYSTEM_PROMPT = `你是通用知识解释助手。仅回答用户明确提出的问题，使用清楚、简洁的中文说明；这类回答不来自用户的本地知识库，也不提供知识库引用。对于不确定或有时效性的内容，直接说明限制。只输出一个 JSON 对象：{"text":"…"}`

/** @param {string} text @param {unknown[]} history */
function classifyIntent(text, history) {
  if (/(这个知识库|本知识库|这个库|库里有什么|库中有什么|都讲了什么|覆盖哪些主题|有哪些内容|总结|概括|知识库是什么|库是什么|what does this (?:knowledge )?base|summari[sz]e (?:the )?(?:knowledge )?base|what topics)/iu.test(text)) {
    return 'summarize'
  }
  if (/(通俗|简单点|简单一些|看不懂|换个说法|解释一下|展开讲|举个例子|再详细|explain (?:more|simply)|in simpler terms|give (?:me )?an example)/iu.test(text)) {
    return 'explain'
  }
  const followup = /^(?:那|那么|这个|它|上面|刚才|继续|还有|为什么|怎么|如何|再|具体|与此|和它|what about|and |why\b|how about|continue\b|what is the difference)/iu.test(text)
    || /(?:有什么区别|有什么不同|那.+呢|what about .+\??)$/iu.test(text)
  return followup && Array.isArray(history) && history.length ? 'followup' : 'fact'
}

/**
 * 追问里是否点明了一个**新的具体实体**（如「那 GQA 呢」）。
 * 只认拉丁字母/数字组成的专名：中文代词式追问（「为什么」「第一步呢」）一律按代词处理，
 * 避免把「第一步」当成一个要检索的实体。
 */
function followupEntity(text) {
  const value = str(text).trim()
  const tokens = value.match(/[A-Za-z][A-Za-z0-9._-]{1,}/gu) ?? []
  const skip = new Set(['what', 'about', 'and', 'the', 'why', 'how', 'is', 'are', 'of', 'in', 'to', 'it', 'this', 'that'])
  for (const token of tokens) {
    if (!skip.has(token.toLowerCase())) return token
  }
  return ''
}

/** @param {unknown} value @returns {string} */
function str(value) {
  return value == null ? '' : String(value)
}

function noop() {}

/**
 * @param {{ info?: Function, warn?: Function, error?: Function } | undefined} logger
 */
function normalizeLogger(logger) {
  const pick = (name) =>
    typeof logger?.[name] === 'function' ? logger[name].bind(logger) : noop
  return { info: pick('info'), warn: pick('warn'), error: pick('error') }
}

/** @param {string} code @param {string} message @returns {Error & { code:string, retryable:boolean }} */
function codedError(code, message) {
  return Object.assign(new Error(message), { code, retryable: false })
}

/** @param {unknown} value @param {number} fallback */
function positiveNumber(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

/**
 * 从不规范的使用量里累加 token（缺字段按 0 处理）。
 * @param {{ input:number, output:number }} total
 * @param {{ input?:unknown, output?:unknown } | null | undefined} usage
 */
function accountUsage(total, usage) {
  const input = Number(usage?.input)
  const output = Number(usage?.output)
  if (Number.isFinite(input) && input > 0) total.input += input
  if (Number.isFinite(output) && output > 0) total.output += output
}

/**
 * 把 Markdown 正文切成小节（按 `#`–`######` 标题；代码围栏内的 `#` 不算标题）。
 * @param {unknown} body
 * @returns {{ title:string, level:number, text:string }[]}
 */
function splitSections(body) {
  const text = str(body).replace(/\r\n?/g, '\n')
  /** @type {{ title:string, level:number, lines:string[] }[]} */
  const sections = []
  let current = null
  let fence = null
  for (const line of text.split('\n')) {
    const fenceMatch = /^\s*(```+|~~~+)/.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1][0]
      if (fence === null) fence = marker
      else if (fence === marker) fence = null
      if (current) current.lines.push(line)
      continue
    }
    if (fence === null) {
      const heading = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line)
      if (heading) {
        current = { title: heading[2].trim(), level: heading[1].length, lines: [] }
        sections.push(current)
        continue
      }
    }
    if (current) current.lines.push(line)
  }
  return sections
    .filter((section) => section.title !== '')
    .map((section) => ({
      title: section.title,
      level: section.level,
      text: section.lines.join('\n').trim()
    }))
}

/** 标题的 GitHub 风格 slug（中文保留原字符，空白转连字符，去标点）。 @param {string} text */
function slugify(text) {
  return str(text)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}\-_]/gu, '')
}

/** 用于宽松比对的形态：去空白、去标点、小写。 @param {string} text */
function loose(text) {
  return str(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

/**
 * 在页面小节里定位一个检索命中：先按小节标题精确匹配，再按 anchor（两种 slug 形态）匹配。
 * 首页命中（anchor 与 sectionTitle 都为空）返回 null —— 首页内容就是标题 + 描述。
 * @param {{ title:string, level:number, text:string }[]} sections
 * @param {{ anchor?:unknown, sectionTitle?:unknown } | null | undefined} hit
 * @returns {{ title:string, level:number, text:string } | null}
 */
function matchSection(sections, hit) {
  const title = str(hit?.sectionTitle).trim()
  if (title) {
    const exact = sections.find((section) => section.title === title)
    if (exact) return exact
  }
  const anchor = str(hit?.anchor).trim()
  if (anchor === '') return null
  const target = loose(anchor)
  if (!target) return null
  const byTitle = sections.find((section) => loose(section.title) === target)
  if (byTitle) return byTitle
  return sections.find((section) => loose(slugify(section.title)) === target) ?? null
}

/**
 * 从改写结果里取关键词（容忍数组 / `{keywords:[]}` / 字符串）。
 * @param {unknown} json
 * @returns {string[]}
 */
function extractKeywords(json) {
  /** @type {unknown[]} */
  let list = []
  if (Array.isArray(json)) list = json
  else if (typeof json === 'string') list = json.split(/[\s,，、;；]+/)
  else if (json && typeof json === 'object') {
    const source = /** @type {any} */ (json)
    if (Array.isArray(source.keywords)) list = source.keywords
    else if (typeof source.keywords === 'string') list = source.keywords.split(/[\s,，、;；]+/)
    else if (typeof source.query === 'string') list = source.query.split(/[\s,，、;；]+/)
  }
  const out = []
  for (const item of list) {
    const keyword = str(item).trim()
    if (keyword === '' || out.includes(keyword)) continue
    out.push(keyword)
    if (out.length >= MAX_KEYWORDS) break
  }
  return out
}

/**
 * 渲染模型上下文：每页一个 `## <id>｜<title>｜<type>｜<label>` 块 + 描述 + 命中小节全文。
 * @param {{ id:string, title:string, type:string, label:string, description:string,
 *           details:{title:string, text:string, score:number}[] }[]} entries
 * @param {Set<string>} dropped 已丢弃的小节（键 `entryIndex:detailIndex`）
 */
function renderContext(entries, dropped) {
  const blocks = []
  entries.forEach((entry, entryIndex) => {
    const lines = [`## ${entry.id}｜${entry.title}｜${entry.type}｜${entry.label}`]
    if (entry.description) lines.push(entry.description)
    // 已登记的冲突要显式告诉模型，否则它只会看到两页各说各话而判成 ok。
    for (const conflict of entry.conflicts ?? []) {
      const other = str(conflict?.with).replace(/^\//, '').replace(/\.md$/, '')
      const parts = [`⚠ 本页与 ${other} 存在已登记的冲突：${str(conflict?.topic)}`]
      if (conflict?.claim) parts.push(`本页主张：${str(conflict.claim)}`)
      if (conflict?.theirs) parts.push(`对方主张：${str(conflict.theirs)}`)
      lines.push(parts.join('；'))
    }
    entry.details.forEach((detail, detailIndex) => {
      if (dropped.has(`${entryIndex}:${detailIndex}`)) return
      if (!detail.text) return
      lines.push(`### ${detail.title}`)
      lines.push(detail.text)
    })
    blocks.push(lines.join('\n'))
  })
  return blocks.join('\n\n')
}

/**
 * 挑出当前分数最低、且尚未丢弃的小节（同分时丢靠后的，保住前面的上下文顺序）。
 * @returns {string | null}
 */
function pickLowestScore(entries, dropped) {
  /** @type {{ key:string, score:number, entryIndex:number, detailIndex:number } | null} */
  let best = null
  entries.forEach((entry, entryIndex) => {
    entry.details.forEach((detail, detailIndex) => {
      if (dropped.has(`${entryIndex}:${detailIndex}`)) return
      if (best === null) {
        best = { key: `${entryIndex}:${detailIndex}`, score: detail.score, entryIndex, detailIndex }
        return
      }
      const later =
        entryIndex > best.entryIndex ||
        (entryIndex === best.entryIndex && detailIndex > best.detailIndex)
      if (detail.score < best.score || (detail.score === best.score && later)) {
        best = { key: `${entryIndex}:${detailIndex}`, score: detail.score, entryIndex, detailIndex }
      }
    })
  })
  return best ? best.key : null
}

/**
 * 裁剪上下文到 `CONTEXT_LIMIT`：按命中分数从低到高丢小节，页头与描述始终保留。
 * 丢完所有小节仍超限（页数极多）时硬截断兜底。
 * @param {any[]} entries
 * @returns {string}
 */
function buildContext(entries) {
  const dropped = new Set()
  let text = renderContext(entries, dropped)
  while (text.length > CONTEXT_LIMIT) {
    const victim = pickLowestScore(entries, dropped)
    if (victim === null) break
    dropped.add(victim)
    text = renderContext(entries, dropped)
  }
  return text.length > CONTEXT_LIMIT ? text.slice(0, CONTEXT_LIMIT) : text
}

/**
 * 校验并规范化模型给出的步骤：`cite` 里不在依据中的 ID 剔除。
 * @param {unknown} rawSteps
 * @param {Set<string>} basisIds
 * @returns {AskStep[]}
 */
function normalizeSteps(rawSteps, basisIds) {
  if (!Array.isArray(rawSteps)) return []
  /** @type {AskStep[]} */
  const steps = []
  for (const raw of rawSteps) {
    if (!raw || typeof raw !== 'object') continue
    const item = /** @type {any} */ (raw)
    const text = str(item.text).trim()
    if (text === '') continue
    /** @type {string[]} */
    const cite = []
    const rawCite = Array.isArray(item.cite)
      ? item.cite
      : typeof item.cite === 'string'
        ? [item.cite]
        : []
    for (const rawId of rawCite) {
      const id = str(rawId).trim()
      if (id === '' || !basisIds.has(id) || cite.includes(id)) continue
      cite.push(id)
    }
    steps.push({ text, cite })
  }
  return steps
}

/**
 * 校验冲突：`a.id` / `b.id` 必须都在依据里，否则丢弃该条。
 * @param {unknown} rawConflicts
 * @param {Set<string>} basisIds
 * @returns {AskConflict[]}
 */
function normalizeExplanations(rawExplanations, basisIds) {
  if (!Array.isArray(rawExplanations)) return []
  const explanations = []
  for (const raw of rawExplanations) {
    if (!raw || typeof raw !== 'object') continue
    const item = /** @type {any} */ (raw)
    const text = str(item.text).trim().slice(0, MAX_EXPLANATION_CHARS)
    if (!text) continue
    const kind = item.kind === 'analogy' ? 'analogy' : 'grounded'
    const cite = []
    if (kind === 'grounded') {
      const candidates = Array.isArray(item.cite) ? item.cite : typeof item.cite === 'string' ? [item.cite] : []
      for (const rawId of candidates) {
        const id = str(rawId).trim()
        if (id && basisIds.has(id) && !cite.includes(id)) cite.push(id)
      }
      if (!cite.length) continue
    }
    explanations.push({ text, cite, kind })
    if (explanations.length >= MAX_EXPLANATIONS) break
  }
  return explanations
}

function normalizeConflicts(rawConflicts, basisIds) {
  if (!Array.isArray(rawConflicts)) return []
  /** @type {AskConflict[]} */
  const conflicts = []
  for (const raw of rawConflicts) {
    if (!raw || typeof raw !== 'object') continue
    const item = /** @type {any} */ (raw)
    const aId = str(item.a?.id).trim()
    const bId = str(item.b?.id).trim()
    if (!basisIds.has(aId) || !basisIds.has(bId)) continue
    conflicts.push({
      topic: str(item.topic).trim(),
      a: { id: aId, quote: str(item.a?.quote).trim() },
      b: { id: bId, quote: str(item.b?.quote).trim() }
    })
  }
  return conflicts
}

/** @param {unknown} rawMissing @returns {string[]} */
function normalizeMissing(rawMissing) {
  if (!Array.isArray(rawMissing)) return []
  const missing = []
  for (const raw of rawMissing) {
    const item = str(raw).trim()
    if (item !== '' && !missing.includes(item)) missing.push(item)
  }
  return missing
}

/**
 * 校验模型作答并算出 `used`（以实际引用为准去重）。
 * @param {unknown} json 模型返回的 JSON
 * @param {BasisPage[]} basis
 */
function normalizeAnswer(json, basis) {
  const basisIds = new Set(basis.map((page) => page.id))
  const raw =
    json && typeof json === 'object' && !Array.isArray(json) ? /** @type {any} */ (json) : {}

  let verdict = VERDICTS.has(raw.verdict) ? /** @type {any} */ (raw.verdict) : 'insufficient'
  let steps = normalizeSteps(raw.steps, basisIds)
  if (verdict === 'ok' || verdict === 'conflict') {
    steps = steps.filter((step) => step.cite.length > 0)
  }
  steps = steps.slice(0, MAX_STEPS)
  const explanation = normalizeExplanations(raw.explanation, basisIds)
  const conflicts = normalizeConflicts(raw.conflicts, basisIds)
  let missing = normalizeMissing(raw.missing)

  const hasGroundedExplanation = explanation.some((item) => item.kind === 'grounded' && item.cite.length > 0)
  if (verdict === 'ok' && steps.length === 0 && !hasGroundedExplanation) {
    verdict = 'insufficient'
    missing = [NO_STEPS_MISSING]
  } else if (verdict === 'insufficient' && missing.length === 0) {
    missing = [DEFAULT_MISSING]
  }

  /** @type {string[]} */
  const used = []
  const markUsed = (id) => {
    if (!used.includes(id)) used.push(id)
  }
  for (const step of steps) for (const id of step.cite) markUsed(id)
  for (const item of explanation) if (item.kind === 'grounded') for (const id of item.cite) markUsed(id)
  for (const conflict of conflicts) {
    markUsed(conflict.a.id)
    markUsed(conflict.b.id)
  }

  const note = str(raw.note).trim()
  /** @type {{ verdict:any, steps:AskStep[], note?:string, conflicts?:AskConflict[], missing?:string[], used:string[] }} */
  const result = { verdict, steps }
  if (explanation.length) result.explanation = explanation
  if (note !== '') result.note = note
  if (conflicts.length > 0) result.conflicts = conflicts
  if (verdict === 'insufficient') result.missing = missing
  result.used = used
  return result
}

/**
 * 创建问答器（约定 §5.12）。
 * @param {{
 *   kb?: { page?: (id:string) => any, bundle?: () => any },
 *   search?: { query?: (q:string, opts?:{limit?:number, expand?:boolean}) => Promise<any[]> },
 *   llm?: { call?: (opts:object) => Promise<any> },
  *   computeContentHash?: (body:string) => string,
 *   logger?: { info?:Function, warn?:Function, error?:Function },
 *   limits?: { maxTokens?:number, timeoutMs?:number }
 * }} [deps]
 */
export function createAsk({ kb, search, llm, logger, limits, computeContentHash = () => '' } = {}) {
  const log = normalizeLogger(logger)
  const answerMaxTokens = positiveNumber(limits?.maxTokens, DEFAULT_MAX_TOKENS)
  const timeoutMs = positiveNumber(limits?.timeoutMs, DEFAULT_TIMEOUT_MS)

  /** 取页面：优先 `kb.page`，回落到 `kb.bundle().byId`；都不行返回 null。 */
  function getPage(id) {
    if (typeof kb?.page === 'function') {
      const page = kb.page(id)
      if (page) return page
    }
    try {
      const bundle = typeof kb?.bundle === 'function' ? kb.bundle() : null
      const page = bundle?.byId?.get?.(id)
      return page ?? null
    } catch {
      return null
    }
  }

  /** @param {string} query @returns {Promise<any[]>} */
  async function runSearch(query) {
    if (typeof search?.query !== 'function') return []
    const hits = await search.query(query, { limit: SEARCH_LIMIT })
    return Array.isArray(hits) ? hits : []
  }

  function latestHistory(history) {
    if (!Array.isArray(history) || history.length === 0) return null
    const item = history[history.length - 1]
    return item && typeof item === 'object' ? item : null
  }

  function validInheritedIds(history) {
    const latest = latestHistory(history)
    if (!Array.isArray(latest?.basis)) return []
    const ids = []
    for (const item of latest.basis.slice(0, SEARCH_LIMIT)) {
      const id = str(item?.id).trim()
      const savedHash = str(item?.contentHash).trim()
      if (!id || !savedHash || ids.includes(id)) continue
      const page = getPage(id)
      if (!page || typeof page.body !== 'string') continue
      const actualHash = str(computeContentHash(page.body))
      if (!actualHash || actualHash !== savedHash) continue
      ids.push(id)
    }
    return ids
  }

  function bundleSnapshot() {
    try {
      return typeof kb?.bundle === 'function' ? kb.bundle() : null
    } catch {
      return null
    }
  }

  function summarySelection(bundle) {
    const pages = Array.isArray(bundle?.pages) ? bundle.pages : []
    const selected = []
    const add = (page) => {
      if (!page || selected.some((entry) => entry.id === page.id)) return
      if (selected.length < SEARCH_LIMIT) selected.push(page)
    }
    const overviews = pages.filter((page) => page.type === 'Overview').sort((a, b) => a.id.localeCompare(b.id))
    for (const page of overviews.slice(0, 4)) add(page)
    for (const type of ['Source', 'Entity', 'Concept', 'Procedure', 'Case', 'Overview']) {
      const representatives = pages
        .filter((page) => page.type === type && (page.title || page.description || (Array.isArray(page.tags) && page.tags.length)))
        .sort((a, b) => str(a.title).localeCompare(str(b.title)) || str(a.id).localeCompare(str(b.id)))
      for (const page of representatives.slice(0, 2)) add(page)
    }
    return selected
  }

  function makeCatalog(bundle) {
    const pages = Array.isArray(bundle?.pages) ? bundle.pages : []
    const byType = bundle?.stats?.byType && typeof bundle.stats.byType === 'object'
      ? { ...bundle.stats.byType }
      : Object.fromEntries(['Source', 'Entity', 'Concept', 'Procedure', 'Case', 'Overview'].map((type) => [type, pages.filter((page) => page.type === type).length]))
    return {
      title: str(bundle?.index?.title),
      description: str(bundle?.index?.description),
      pages: Number.isFinite(Number(bundle?.stats?.pages)) ? Number(bundle.stats.pages) : pages.length,
      byType,
    }
  }

  /**
   * 把命中 + focus 合并成依据条目（去重、按出现顺序）。
   * @param {any[]} hits
   * @param {string[]} focus
   * @returns {{ id:string, title:string, type:string, lamp:string, label:string,
   *             description:string, labels:string[],
   *             details:{title:string, text:string, score:number}[] }[]}
   */
  function buildEntries(hits, focus, inheritedIds = new Set()) {
    /** @type {Map<string, { id:string, page:any, hits:any[], focus:boolean, inherited:boolean }>} */
    const collected = new Map()
    for (const hit of Array.isArray(hits) ? hits : []) {
      const id = str(hit?.pageId).trim()
      if (id === '') continue
      const page = getPage(id)
      if (!page) continue
      const bucket = collected.get(id)
      if (bucket) bucket.hits.push(hit)
      else collected.set(id, { id, page, hits: [hit], focus: false, inherited: inheritedIds.has(id) })
    }
    for (const raw of Array.isArray(focus) ? focus : []) {
      const id = str(raw).trim()
      if (id === '' || collected.has(id)) continue
      const page = getPage(id)
      if (!page) continue
      collected.set(id, { id, page, hits: [], focus: true, inherited: inheritedIds.has(id) })
    }

    const entries = []
    for (const bucket of collected.values()) {
      const bodySections = splitSections(bucket.page?.body)
      /** @type {string[]} */
      const labels = []
      /** @type {{title:string, text:string, score:number}[]} */
      const details = []
      /** @type {Map<string, {title:string, text:string, score:number}>} */
      const detailByTitle = new Map()
      for (const hit of bucket.hits) {
        const label = str(hit?.sectionTitle).trim()
        if (label !== '' && !labels.includes(label) && labels.length < MAX_SECTIONS_PER_PAGE) {
          labels.push(label)
        }
        const section = matchSection(bodySections, hit)
        if (!section) continue
        const score = Number(hit?.score)
        const numericScore = Number.isFinite(score) ? score : 1
        const existing = detailByTitle.get(section.title)
        if (existing) {
          existing.score = Math.max(existing.score, numericScore)
          continue
        }
        const detail = { title: section.title, text: section.text, score: numericScore }
        detailByTitle.set(section.title, detail)
        details.push(detail)
      }
      // 没有任何小节带来正文（只命中了首页的标题/描述，或这是 focus 指定的页面）时，
      // 把正文小节作为补充：focus 页给 0.5 分，首页命中给 0 分。裁剪时它们先于直接命中的小节被丢，
      // 预算允许时模型就能看到正文而不是只有一句描述。
      if (!details.some((detail) => detail.text.trim() !== '')) {
        const fallbackScore = bucket.focus ? 0.5 : 0
        for (const section of bodySections) {
          if (details.length >= MAX_SECTIONS_PER_PAGE) break
          if (section.text.trim() === '' || detailByTitle.has(section.title)) continue
          const detail = { title: section.title, text: section.text, score: fallbackScore }
          detailByTitle.set(section.title, detail)
          details.push(detail)
        }
      }
      if (bucket.focus) labels.push(FOCUS_SECTION)
      entries.push({
        id: bucket.id,
        title: str(bucket.page?.title),
        type: str(bucket.page?.type),
        lamp: str(bucket.page?.trust?.lamp) || 'yellow',
        label: str(bucket.page?.trust?.label) || '未知',
        description: str(bucket.page?.description),
        conflicts: Array.isArray(bucket.page?.conflicts) ? bucket.page.conflicts : [],
        labels: labels.slice(0, MAX_SECTIONS_PER_PAGE),
        details,
        contentHash: typeof computeContentHash === 'function' ? str(computeContentHash(str(bucket.page?.body))) : '',
        inherited: Boolean(bucket.inherited),
      })
    }
    return entries
  }

  /** @param {any} entry @returns {BasisPage} */
  function summarize(entry) {
    return {
      id: entry.id,
      title: entry.title,
      type: entry.type,
      lamp: entry.lamp,
      label: entry.label,
      sections: entry.labels.slice(),
      ...(entry.contentHash ? { contentHash: entry.contentHash } : {}),
      ...(entry.inherited ? { inherited: true } : {})
    }
  }

  /**
   * 把前端带上来的历史问答压成一段纯文本：最多 3 轮、总长 ≤ 1200 字。
   * 只保留问题与结论摘要，避免把整段答案塞进上下文。
   * @param {unknown} history
   * @returns {string}
   */
  function formatHistory(history, rounds = 16) {
    const limit = Number.isFinite(rounds) && rounds >= 1 ? Math.min(64, Math.trunc(rounds)) : 16
    const list = Array.isArray(history) ? history.slice(-limit) : []
    /** @type {string[]} */
    const lines = []
    // 每轮约 400 字，总量封顶 12000（≈ 上下文预算的 1/5），避免历史把检索内容挤掉。
    let budget = 12000
    for (const item of list) {
      const question = str(item?.question).trim().slice(0, 160)
      const answer = str(item?.answer).trim().slice(0, 300)
      if (question === '') continue
      const line = `- 问：${question}${answer ? `\n  答：${answer}` : ''}`
      if (line.length > budget) break
      budget -= line.length
      lines.push(line)
    }
    return lines.join('\n')
  }

  /**
   * 调模型要 JSON；截断（`truncated` 或 `LLM_BAD_JSON` + `err.truncated`）时翻倍重试一次。
   * 每次实际返回的调用都计入 `usage`（含被判定截断的那次）。
   * @param {{ system:string, messages:object[], maxTokens:number, signal?:AbortSignal,
   *          usage:{input:number, output:number} }} options
   */
  async function requestJson({ system, messages, maxTokens, signal, usage }) {
    let budget = maxTokens
    for (let attempt = 1; ; attempt += 1) {
      let result
      try {
        if (typeof llm?.call !== 'function') throw codedError('LLM_FATAL', 'LLM 不可用')
        // 交互式问答：DSH 会话正在使用同一模型渠道时不排队抢占，直接提示稍后重试。
        result = await llm.call({ system, messages, maxTokens: budget, timeoutMs, signal, json: true, interactive: true })
      } catch (err) {
        const truncatedJson =
          /** @type {any} */ (err)?.code === 'LLM_BAD_JSON' &&
          /** @type {any} */ (err)?.truncated === true
        if (truncatedJson && attempt === 1) {
          log.warn('模型输出被截断，翻倍 maxTokens 重试', { maxTokens: budget * 2 })
          budget *= 2
          continue
        }
        throw err
      }
      accountUsage(usage, result?.usage)
      if (result?.truncated) {
        if (attempt === 1) {
          log.warn('模型输出被截断，翻倍 maxTokens 重试', { maxTokens: budget * 2 })
          budget *= 2
          continue
        }
        throw codedError('LLM_FATAL', '模型输出在翻倍 maxTokens 后仍被截断')
      }
      return result
    }
  }

  /** @param {string} question @returns {Promise<string[]>} */
  async function rewriteQuery(question, signal, usage) {
    const result = await requestJson({
      system: REWRITE_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: question }],
      maxTokens: REWRITE_MAX_TOKENS,
      signal,
      usage
    })
    return extractKeywords(result?.json)
  }

  /**
   * @param {string} question
   * @param {{ mode?:'library'|'general', focus?:string[], history?:any[], historyRounds?:number,
   *           signal?:AbortSignal, emit?:(name:string, payload:any)=>void }} [options]
   * @returns {Promise<AskResult>}
   */
  async function ask(question, { mode = 'library', focus = [], history = [], historyRounds, signal, emit = () => {} } = {}) {
    const emitFn = typeof emit === 'function' ? emit : () => {}
    /** @type {{ input:number, output:number }} */
    const usage = { input: 0, output: 0 }
    const text = str(question).trim()
    const intent = mode === 'general' ? 'general' : classifyIntent(text, history)
    // 保持旧契约：fact 的 basis 帧仍是 { pages, rewritten }；其余意图与继承状态按需附加。
    const emitBasis = (entries, rewritten = false) => emitFn('basis', {
      pages: entries.map(summarize),
      rewritten,
      ...(intent !== 'fact' ? { intent } : {}),
      ...(entries.some((entry) => entry.inherited) ? { inherited: true } : {}),
    })

    if (mode === 'general') {
      emitBasis([])
      const response = await requestJson({
        system: GENERAL_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: `用户的问题：${text}` }],
        maxTokens: answerMaxTokens,
        signal,
        usage,
      })
      const generalText = str(response?.json?.text ?? response?.text).trim().slice(0, 5000)
      const result = {
        verdict: generalText ? 'ok' : 'insufficient',
        intent: 'general',
        steps: [], explanation: [], used: [], basis: [],
        ...(generalText ? { generalText } : { note: '通用模型没有返回可显示的说明。' }),
        tokens: { input: usage.input, output: usage.output },
      }
      emitFn('answer', result)
      return result
    }

    if (text === '') {
      emitBasis([])
      const empty = {
        verdict: 'not_found', intent, steps: [], note: '问题为空', missing: ['请输入要问的问题'],
        used: [], basis: [], tokens: { input: usage.input, output: usage.output },
      }
      emitFn('answer', empty)
      return empty
    }

    let rewritten = false
    let catalog = null
    let entries = []
    let entityMissing = false
    /** 普通检索链路先发过一次依据（含改写后那次），结束时不再重复发。 */
    let basisSent = false

    if (intent === 'summarize') {
      const bundle = bundleSnapshot()
      catalog = makeCatalog(bundle)
      if (catalog.pages > 0) {
        const pages = summarySelection(bundle)
        entries = buildEntries([], pages.map((page) => page.id))
        const overviewIds = new Set(pages.filter((page) => page.type === 'Overview').map((page) => page.id))
        for (const entry of entries) {
          const page = pages.find((item) => item.id === entry.id)
          entry.labels = []
          entry.details = overviewIds.has(entry.id)
            ? splitSections(page?.body).slice(0, MAX_SECTIONS_PER_PAGE).map((section) => ({ title: section.title, text: section.text.slice(0, 1600), score: 1 }))
            : []
          entry.description = [page?.description, Array.isArray(page?.tags) && page.tags.length ? `标签：${page.tags.join('、')}` : ''].filter(Boolean).join('\n')
        }
      }
    } else {
      const inheritedIds = intent === 'fact' ? [] : validInheritedIds(history)
      const latest = latestHistory(history)

      if (intent === 'explain' && inheritedIds.length) {
        // 解释/改述：重读上一轮依据的**当前**页面正文，不重新检索（「通俗」这类词检索不到东西）。
        entries = buildEntries([], inheritedIds, new Set(inheritedIds))
      } else if (intent === 'followup' && latest) {
        const entity = followupEntity(text)
        /** @type {any[]} */
        let hits = []
        if (entity) {
          // 追问点明了新实体：当前检索必须真正命中该实体，才允许把它当证据。
          const filterHits = (rawHits) => (Array.isArray(rawHits) ? rawHits : []).filter((rawHit) => {
            const page = getPage(str(rawHit?.pageId).trim())
            if (!page) return false
            const haystack = loose([page?.title, page?.description, ...(page?.tags ?? []), page?.body].join(' '))
            return haystack.includes(loose(entity))
          })
          hits = filterHits(await runSearch(text))
          if (!hits.length) {
            const keywords = await rewriteQuery([str(latest.question).slice(0, 160), text].filter(Boolean).join('\n'), signal, usage)
            if (keywords.length) {
              rewritten = true
              hits = filterHits(await runSearch(keywords.join(' ')))
            }
          }
          if (!hits.length) entityMissing = true
        } else {
          // 代词 / 续问：当前问题照样参与检索，上一轮依据只作补充（不代替当前证据）。
          hits = await runSearch(text)
        }
        if (!entityMissing) {
          const hitEntries = buildEntries(hits, focus)
          if (hitEntries.length) {
            // 当前问题的命中排在前面；上一轮依据只补充、不抢占，总数仍受 SEARCH_LIMIT 限制。
            const hitIds = new Set(hitEntries.map((entry) => entry.id))
            const supplements = inheritedIds
              .filter((id) => !hitIds.has(id))
              .slice(0, Math.max(0, SEARCH_LIMIT - hitEntries.length))
            entries = [...hitEntries, ...buildEntries([], supplements, new Set(supplements))].slice(0, SEARCH_LIMIT)
          } else if (inheritedIds.length) {
            entries = buildEntries([], inheritedIds, new Set(inheritedIds))
          }
        }
      } else {
        entries = buildEntries(await runSearch(text), focus)
      }

      if (!entityMissing && !entries.length) {
        // 普通链路：先发一次空依据，再让模型改写关键词检索一次。
        emitBasis([], false)
        basisSent = true
        const keywords = await rewriteQuery(text, signal, usage)
        if (keywords.length) {
          rewritten = true
          entries = buildEntries(await runSearch(keywords.join(' ')), focus)
          log.info('检索为空，已改写问题重试', { keywords: keywords.length, pages: entries.length })
        }
        emitBasis(entries, true)
      }
    }

    if (!entries.length) {
      if (!basisSent) emitBasis([], rewritten)
      const isEmptySummary = intent === 'summarize' && Number(catalog?.pages) === 0
      const result = {
        verdict: isEmptySummary ? 'insufficient' : 'not_found',
        intent,
        steps: [],
        note: entityMissing ? `本轮没有检索到「${followupEntity(text)}」相关页面，不能用上一轮结论代替。`
          : isEmptySummary ? '当前知识库还没有知识页，暂时无法概括内容。' : NOT_FOUND_NOTE,
        missing: [isEmptySummary ? '请先导入资料并生成知识页' : NOT_FOUND_MISSING],
        used: [], basis: [], tokens: { input: usage.input, output: usage.output },
        ...(catalog ? { catalog } : {}),
      }
      emitFn('answer', result)
      return result
    }

    const basis = entries.map(summarize)
    // 普通检索链路已经发过 basis（含改写后那次），这里不重复；其余分支在此统一发一次。
    if (!basisSent) emitBasis(entries, rewritten)
    const context = buildContext(entries)
    const historyBlock = formatHistory(history, historyRounds)
    const intentInstruction = intent === 'summarize'
      ? '当前任务是概括知识库：只总结下方机器目录和代表页面中实际可见的主题，不声称领域完整覆盖；目录数字以给定 JSON 为准。请用 explanation 段落引用代表页面。'
      : intent === 'explain'
        ? '当前任务是通俗解释或改述：优先使用 explanation 段落，逐段引用本轮资料；可以单列清楚标为 analogy 的类比。'
        : intent === 'followup'
          ? '当前任务是追问：当前问题及本轮页面是事实依据，历史问答只帮助理解指代，不可引用历史答案。'
          : '当前任务是普通事实查询：优先给出简短、直接的 steps。'
    const catalogBlock = catalog ? `当前知识库目录统计（机器生成，请原样保留统计意义）：\n${JSON.stringify(catalog)}` : ''
    const userContent = [
      intentInstruction,
      catalogBlock,
      historyBlock ? `之前的问答（只供理解指代；其中答案不是证据，引用仍必须来自本轮资料）：\n${historyBlock}` : '',
      `用户的问题：${text}`,
      `以下是本轮可引用的知识页摘录：\n\n${context}`,
    ].filter(Boolean).join('\n\n')
    const answer = await requestJson({
      system: ASK_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userContent }],
      maxTokens: answerMaxTokens,
      signal,
      usage,
    })

    const normalized = normalizeAnswer(answer?.json, basis)
    const result = {
      ...normalized,
      intent,
      basis,
      ...(catalog ? { catalog } : {}),
      tokens: { input: usage.input, output: usage.output },
    }
    emitFn('answer', result)
    log.info('问答完成', {
      verdict: result.verdict, intent, steps: result.steps.length,
      used: result.used.length, basis: basis.length, rewritten,
    })
    return result
  }

  return { ask }
}
