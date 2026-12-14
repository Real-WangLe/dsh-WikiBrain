/**
 * lint.js — 知识库健康检查（约定 §3.7、§5.14；设计文档 §5.4）。
 *
 * 两级：
 * - `lintBundle(bundle, { now })`：12 项**确定性**检查（不调模型），需要读盘核对 `raw/` 文件；
 * - `deepLint({ bundle, llm, sample })`：按页面类型抽样页面，让模型找跨页矛盾与缺失概念，结果**不落盘**。
 *
 * 级别约定：缺必需字段 / `raw` 文件不存在 / `index.md` 与文件不一致 → `error`；
 * 信任类（冲突、哈希不符、过期、未复核）→ `todo`，**每页最多一条**；
 * 死链、孤页、已废弃仍被链接 → `hint`。
 * `index-drift` 由 `kb.reindex()` 自愈，这里只负责报告。
 *
 * 本模块不 `console.*`、不写盘、不修改传入的 bundle。
 */
import { access } from 'node:fs/promises';

import { resolveInRoot } from './fsx.js';

/**
 * @typedef {Object} Finding
 * @property {string} check    固定取值之一（约定 §3.7）
 * @property {'error'|'todo'|'hint'} level
 * @property {string} [id]     相关页面 ID（index-drift 为 'index.md'）
 * @property {string} message  给用户看的中文说明
 * @property {string} [detail] 补充信息（如信任判定的 reason）
 */

/**
 * @typedef {Object} LintResult
 * @property {string} at
 * @property {Finding[]} findings
 * @property {{ errors:number, todos:number, hints:number }} summary
 */

/** 级别排序：error 最前。 */
const LEVEL_ORDER = { error: 0, todo: 1, hint: 2 };

/** deepLint 给每页的正文摘录长度（字符数）。 */
const DEEP_LINT_BODY_LIMIT = 600;

/** deepLint 的输出 token 上限（截断时翻倍重试一次）。 */
const DEEP_LINT_MAX_TOKENS = 8000;

/** deepLint 的系统提示词（约定 §5.14）。 */
export const DEEP_LINT_PROMPT = `你是知识库的审稿人。下面给出若干知识页的摘录（每页以 "### 页面ID｜标题｜描述" 开头），
它们来自同一个知识库，页面之间用 Markdown 链接互相引用。

只在给定摘录里做两件事：

1. 找**跨页矛盾**：两页或更多页面对同一事实给出了不一致的结论、数值、步骤或适用条件。
   - 如果页面摘录里已标注"已有冲突"，不要重复报告同一组冲突（除非你发现了不同的矛盾点）。
2. 找**缺失的重要概念**：多页反复提到、但从摘录看没有任何页面承载的关键概念。

硬性要求：
- 只能依据给出的摘录，**不得编造**不存在的事实、页面、数值或来源。
- 每条建议都必须能指到具体的页面 ID；ID 必须来自摘录里的 "###" 标题。
- 证据不足时宁可不报；不要为了凑数而输出。
- 最多输出 5 条建议，按重要性排序；topic 不超过 30 字，detail 不超过 80 字。
- 页面 ID 原样使用，不要改成标题或文件路径。

只输出 JSON，不要输出解释文字、不要加代码围栏，格式严格为：

{"suggestions":[{"kind":"conflict|missing","pages":["页面ID"],"topic":"…","detail":"…"}]}

字段说明：
- kind：conflict（跨页矛盾）或 missing（缺失的重要概念）。
- pages：涉及的页面 ID 数组；conflict 至少两页，missing 至少一页。
- topic：一句话点出主题（不超过 30 字）。
- detail：具体说明矛盾点在哪、或缺失的概念为什么重要（不超过 80 字）。`;

/** @param {unknown} value @returns {string} */
function str(value) {
  return value == null ? '' : String(value);
}

/** @param {unknown} value @returns {Date} */
function resolveNow(now) {
  const value = typeof now === 'function' ? now() : now;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (value != null) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return new Date();
}

/**
 * RFC 3339（带本地时区偏移，秒精度）。
 * @param {Date} date
 * @returns {string}
 */
function rfc3339(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/**
 * findings 排序：error → todo → hint，同级按 id 再按 check。
 * @param {Finding} a
 * @param {Finding} b
 */
function compareFindings(a, b) {
  const byLevel = LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level];
  if (byLevel !== 0) return byLevel;
  const ida = str(a.id);
  const idb = str(b.id);
  if (ida !== idb) return ida < idb ? -1 : 1;
  const checkA = str(a.check);
  const checkB = str(b.check);
  if (checkA !== checkB) return checkA < checkB ? -1 : 1;
  return 0;
}

/** @param {unknown} bundle @returns {any[]} */
function pagesOf(bundle) {
  return Array.isArray(bundle?.pages) ? bundle.pages : [];
}

/** @param {unknown} bundle @returns {Map<string, any>} */
function byIdOf(bundle) {
  if (bundle?.byId instanceof Map) return bundle.byId;
  return new Map(pagesOf(bundle).map((page) => [page.id, page]));
}

/** @param {unknown} bundle @returns {any[]} */
function edgesOf(bundle) {
  return Array.isArray(bundle?.edges) ? bundle.edges : [];
}

/**
 * `sources[].resource` 以 `/raw/` 开头时，核对文件是否存在。
 * @param {string} root
 * @param {string} resource
 * @returns {Promise<boolean>}
 */
async function rawFileExists(root, resource) {
  const rel = str(resource).replace(/^\/+/, '');
  if (rel === '' || !rel.startsWith('raw/')) return true;
  let abs;
  try {
    abs = resolveInRoot(root, rel);
  } catch {
    return false; // 越界 / 非法路径一律按“文件不存在”报错
  }
  try {
    await access(abs);
    return true;
  } catch {
    return false;
  }
}

/**
 * 单页的“信任类” todo：每页最多一条，按 conflict > hash-mismatch > stale > unverified 取最具体的一条。
 * @param {import('./wiki.js').Page} page
 * @returns {Finding|null}
 */
function trustFinding(page) {
  const trust = page?.trust ?? {};
  const reason = str(trust.reason);
  const conflicts = Array.isArray(page?.conflicts) ? page.conflicts : [];
  if (conflicts.length > 0) {
    const topic = str(conflicts[0]?.topic);
    return {
      check: 'conflict',
      level: 'todo',
      id: str(page.id),
      message:
        topic === ''
          ? `页面标记了 ${conflicts.length} 处与其它页面的矛盾`
          : `页面与其它页面存在矛盾：「${topic}」`,
      detail: reason
    };
  }
  if (page?.contentHash !== null && page?.contentHash !== undefined && !page?.hashMatches) {
    return {
      check: 'hash-mismatch',
      level: 'todo',
      id: str(page.id),
      message: '正文与记录的内容哈希不符，现有复核已失效',
      detail: reason
    };
  }
  if (trust.label === '已过期') {
    return {
      check: 'stale',
      level: 'todo',
      id: str(page.id),
      message: `页面已过期（stale_after = ${str(page?.staleAfter)}）`,
      detail: reason
    };
  }
  if (trust.tier !== 'human-reviewed') {
    const label = str(trust.label);
    let message = '页面尚未人工复核';
    if (label === '机器复核') message = '页面只有机器复核记录，按未复核处理';
    else if (label === '复核已失效') message = '复核早于最近一次内容生成，复核已失效';
    else if (label === '未记录哈希') message = '页面没有内容哈希记录，尚未人工复核';
    return { check: 'unverified', level: 'todo', id: str(page.id), message, detail: reason };
  }
  return null;
}

/**
 * 12 项确定性检查。
 *
 * @param {import('./bundle.js').Bundle} bundle
 * @param {{ now?: Date|string|number|(() => Date) }} [opts]
 * @returns {Promise<LintResult>}
 */
export async function lintBundle(bundle, { now } = {}) {
  const at = rfc3339(resolveNow(now));
  const root = str(bundle?.root);
  const pages = pagesOf(bundle);
  const byId = byIdOf(bundle);
  /** @type {Finding[]} */
  const findings = [];

  for (const page of pages) {
    const id = str(page.id);

    // 1–3：必需 frontmatter 字段缺失或为空串。
    if (str(page?.type).trim() === '') {
      findings.push({ check: 'missing-type', level: 'error', id, message: '缺少 type 字段或为空' });
    }
    if (str(page?.title).trim() === '') {
      findings.push({ check: 'missing-title', level: 'error', id, message: '缺少 title 字段或为空' });
    }
    if (str(page?.description).trim() === '') {
      findings.push({ check: 'missing-description', level: 'error', id, message: '缺少 description 字段或为空' });
    }

    // 4：sources 指向的 raw 文件不存在。
    const sources = Array.isArray(page?.sources) ? page.sources : [];
    const seenResources = new Set();
    for (const source of sources) {
      const resource = str(source?.resource);
      if (!resource.startsWith('/raw/')) continue;
      if (seenResources.has(resource)) continue;
      seenResources.add(resource);
      if (await rawFileExists(root, resource)) continue;
      findings.push({
        check: 'missing-source-file',
        level: 'error',
        id,
        message: `来源文件不存在：${resource.replace(/^\/+/, '')}`,
        detail: `页面 ${id} 的 sources[].resource 指向 bundle 内不存在的文件`
      });
    }

    // 6：信任类 todo（每页最多一条）。
    const trustOne = trustFinding(page);
    if (trustOne) findings.push(trustOne);

    // 7：死链（链接目标不在 bundle 里），按目标去重。
    const links = Array.isArray(page?.links) ? page.links : [];
    const seenTargets = new Set();
    for (const link of links) {
      const target = link?.target;
      if (target == null || target === '') continue;
      if (byId.has(target) || seenTargets.has(target)) continue;
      seenTargets.add(target);
      findings.push({
        check: 'dead-link',
        level: 'hint',
        id,
        message: `链接指向尚不存在的页面 ${target}`,
        detail: str(link.href)
      });
    }
  }

  // 5：index.md 与实际文件不一致（由 kb.reindex 自愈，这里只报告一条）。
  const problems = Array.isArray(bundle?.problems) ? bundle.problems : [];
  const drift = problems.find((problem) => problem?.code === 'index-drift');
  if (drift) {
    findings.push({
      check: 'index-drift',
      level: 'error',
      id: str(drift.id) || 'index.md',
      message: str(drift.message) || 'index.md 与页面清单不一致，需要重算',
      detail: '调用 kb.reindex() 可自动重写 index.md'
    });
  }

  // 入边统计（orphan / deprecated-linked 共用）。
  const edges = edgesOf(bundle);
  /** @type {Map<string, Set<string>>} */
  const incoming = new Map();
  for (const edge of edges) {
    const target = str(edge?.target);
    const source = str(edge?.source);
    if (target === '' || source === '' || target === source) continue;
    if (!incoming.has(target)) incoming.set(target, new Set());
    incoming.get(target).add(source);
  }

  for (const page of pages) {
    const id = str(page.id);
    // 8：孤页（没有任何入边），已废弃的页面不算孤页。
    if (page?.status !== 'deprecated' && !incoming.has(id)) {
      findings.push({
        check: 'orphan',
        level: 'hint',
        id,
        message: '页面没有任何入链（孤页），可能尚未被其它页面引用',
        detail: '没有任何页面链接到本页'
      });
    }
    // 9：已废弃的页面仍被其它页面链接。
    if (page?.status === 'deprecated') {
      const sources = [...(incoming.get(id) ?? [])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      if (sources.length > 0) {
        findings.push({
          check: 'deprecated-linked',
          level: 'hint',
          id,
          message: `页面已废弃但仍被链接：${sources.join('、')}`,
          detail: sources.join(', ')
        });
      }
    }
  }

  findings.sort(compareFindings);

  return {
    at,
    findings,
    summary: {
      errors: findings.filter((f) => f.level === 'error').length,
      todos: findings.filter((f) => f.level === 'todo').length,
      hints: findings.filter((f) => f.level === 'hint').length
    }
  };
}

/** @param {unknown} a @param {unknown} b */
function compareIds(a, b) {
  const left = str(a);
  const right = str(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

/** 冲突里的 `with`（`/case/x.md`）→ 页面 ID（`case/x`）。 @param {unknown} value */
function conflictTargetId(value) {
  return str(value)
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
    .replace(/\.md$/i, '');
}

/**
 * 必选页：已登记冲突的端点页（`conflicts[].with` 指向的页面）与红灯页。
 * 抽样不能因为"每种类型只取字典序第一页"而漏掉这些页，否则深度检查永远看不到它们。
 * @param {any[]} pages
 * @param {Map<string, any>} byId
 * @returns {string[]} 按 id 升序
 */
function mustIncludeIds(pages, byId) {
  /** @type {Set<string>} */
  const ids = new Set();
  for (const page of pages) {
    const id = str(page?.id);
    if (id !== '' && page?.trust?.lamp === 'red') ids.add(id);
    for (const conflict of Array.isArray(page?.conflicts) ? page.conflicts : []) {
      const target = conflictTargetId(conflict?.with);
      if (target !== '' && byId.has(target)) ids.add(target);
    }
  }
  return [...ids].filter((id) => byId.has(id)).sort(compareIds);
}

/** 按页面类型轮转 + 类型内等距取，返回按 id 升序的页面。 @param {any[]} pages @param {number} want */
function pickByType(pages, want) {
  if (want <= 0 || pages.length === 0) return [];

  // 按页面类型分组，类型键用 ''（缺 type 的页）或 type；每组内按 id 排序。
  /** @type {Map<string, any[]>} */
  const groups = new Map();
  for (const page of pages) {
    const key = page?.type == null ? '' : str(page.type);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(page);
  }
  const keys = [...groups.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const key of keys) groups.get(key).sort((a, b) => compareIds(a?.id, b?.id));

  // 名额按页面类型轮转分配，尽量让每种类型都被覆盖。
  /** @type {Map<string, number>} */
  const counts = new Map(keys.map((key) => [key, 0]));
  let assigned = 0;
  let cursor = 0;
  while (assigned < want) {
    const key = keys[cursor % keys.length];
    const list = groups.get(key);
    const count = counts.get(key) ?? 0;
    if (count >= list.length) {
      if (keys.every((k) => (counts.get(k) ?? 0) >= groups.get(k).length)) break;
      cursor += 1;
      continue;
    }
    counts.set(key, count + 1);
    assigned += 1;
    cursor += 1;
  }

  // 每种类型内等距取：k 个名额在 n 个页面里均匀落下。
  /** @type {any[]} */
  const picked = [];
  for (const key of keys) {
    const list = groups.get(key);
    const count = counts.get(key) ?? 0;
    for (let i = 0; i < count; i += 1) {
      const index = Math.min(list.length - 1, Math.floor((i * list.length) / count));
      picked.push(list[index]);
    }
  }
  return picked.sort((a, b) => compareIds(a?.id, b?.id));
}

/**
 * 抽样：先必选冲突端点与红灯页（按 id 升序，`sample` 不足时按 id 截断），
 * 再按页面类型轮转补足到 `sample`；总数 ≤ sample，顺序固定（必选页在前）。
 * @param {unknown} pages @param {number} limit
 */
function samplePages(pages, limit) {
  if (!Array.isArray(pages) || pages.length === 0) return [];
  const want = Math.min(Math.max(0, Math.floor(limit)), pages.length);
  if (want === 0) return [];

  /** @type {Map<string, any>} */
  const byId = new Map();
  /** @type {any[]} */
  const unique = [];
  for (const page of pages) {
    const id = str(page?.id);
    if (id === '' || byId.has(id)) continue;
    byId.set(id, page);
    unique.push(page);
  }

  const mustIds = mustIncludeIds(unique, byId).slice(0, want);
  const pickedIds = new Set(mustIds);
  const rest = unique.filter((page) => !pickedIds.has(str(page?.id)));
  const fill = pickByType(rest, want - mustIds.length);
  return [...mustIds.map((id) => byId.get(id)), ...fill];
}

/** 单行化（标题/描述里若有换行会破坏摘录格式）。 */
function oneLine(value) {
  return str(value).replace(/\s+/g, ' ').trim();
}

/**
 * 页面摘录块。
 * @param {import('./wiki.js').Page} page
 */
function pageBlock(page) {
  const body = Array.from(str(page?.body));
  const excerpt = body.slice(0, DEEP_LINT_BODY_LIMIT).join('');
  const truncated = body.length > DEEP_LINT_BODY_LIMIT;
  const lines = [
    `### ${str(page?.id)}｜${oneLine(page?.title)}｜${oneLine(page?.description)}`,
    '正文摘录：',
    truncated ? `${excerpt}…` : excerpt
  ];
  const conflicts = Array.isArray(page?.conflicts) ? page.conflicts : [];
  if (conflicts.length > 0) {
    lines.push('已有冲突：');
    for (const conflict of conflicts) {
      lines.push(
        `- 与 ${str(conflict?.with)}：${oneLine(conflict?.topic)}` +
          `（本页主张：${oneLine(conflict?.claim)}；对方主张：${oneLine(conflict?.theirs)}）`
      );
    }
  }
  return lines.join('\n');
}

/**
 * 校验并规整模型给的 suggestions。
 * @param {unknown} payload
 * @param {Map<string, any>} byId
 * @returns {{kind:'conflict'|'missing', pages:string[], topic:string, detail:string}[]}
 */
function normalizeSuggestions(payload, byId) {
  const raw = Array.isArray(payload?.suggestions) ? payload.suggestions : Array.isArray(payload) ? payload : [];
  /** @type {{kind:'conflict'|'missing', pages:string[], topic:string, detail:string}[]} */
  const out = [];
  for (const item of raw) {
    if (item == null || typeof item !== 'object' || Array.isArray(item)) continue;
    /** @type {'conflict'|'missing'|null} */
    const kind = item.kind === 'conflict' ? 'conflict' : item.kind === 'missing' ? 'missing' : null;
    if (kind === null) continue;
    const pages = Array.isArray(item.pages)
      ? [...new Set(item.pages.map((p) => str(p)).filter((p) => p !== ''))]
      : [];
    if (pages.length === 0) continue;
    if (!pages.every((id) => byId.has(id))) continue; // 编造的页面 ID：整条丢弃
    const topic = oneLine(item.topic);
    if (topic === '') continue;
    out.push({ kind, pages, topic, detail: oneLine(item.detail) });
  }
  return out;
}

/**
 * 深度检查（调模型，不落盘）。LLM 出错时原样抛出。
 *
 * @param {{ bundle: import('./bundle.js').Bundle, llm: { call: Function }, sample?: number }} deps
 * @returns {Promise<{ suggestions: {kind:'conflict'|'missing', pages:string[], topic:string, detail:string}[] }>}
 */
export async function deepLint({ bundle, llm, sample = 12, timeoutMs = 300000 } = {}) {
  if (!llm || typeof llm.call !== 'function') {
    throw new TypeError('deepLint 需要 llm.call');
  }
  const pages = pagesOf(bundle);
  const byId = byIdOf(bundle);
  const picked = samplePages(pages, Number.isFinite(sample) ? sample : 12);
  if (picked.length === 0) return { suggestions: [] };

  const context = picked.map((page) => pageBlock(page)).join('\n\n');
  const title = oneLine(bundle?.index?.title) || '知识库';
  const content =
    `知识库「${title}」共 ${pages.length} 页，本次抽取 ${picked.length} 页：\n\n` +
    `${context}\n\n` +
    '请按系统提示的格式只输出 JSON。';

  // 输出被 maxTokens 截断（JSON 不完整）时翻倍重试一次——真模型在长上下文下常把建议写得很长。
  let maxTokens = DEEP_LINT_MAX_TOKENS;
  let response;
  for (let attempt = 1; ; attempt += 1) {
    try {
      response = await llm.call({
        system: DEEP_LINT_PROMPT,
        messages: [{ role: 'user', content }],
        maxTokens,
        timeoutMs,
        json: true,
        // 深度检查是分析型任务：默认档位下模型会把整个输出预算花在推理上、迟迟不给 JSON；
        // 优先用 low 档（不支持就按宿主默认，配合翻倍重试兜底）。
        reasoningEffort: ['low']
      });
    } catch (err) {
      const truncatedJson = /** @type {any} */ (err)?.code === 'LLM_BAD_JSON' && /** @type {any} */ (err)?.truncated === true;
      if (truncatedJson && attempt === 1) {
        maxTokens *= 2;
        continue;
      }
      throw err;
    }
    if (response?.truncated && attempt === 1) {
      maxTokens *= 2;
      continue;
    }
    break;
  }

  let payload = response?.json;
  if (payload == null && typeof response?.text === 'string') {
    // llm.call 在 json:true 时已经解析过；这里只是给“只返回文本”的桩/实现兜底。
    const text = response.text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  return { suggestions: normalizeSuggestions(payload, byId) };
}
