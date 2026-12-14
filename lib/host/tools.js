// 六个 `wiki_*` Agent 工具（约定 §5.19）。
//
// 宿主包（`@deepseek-ai/dsh-tools`）不静态 import（约定 §2）：这里手写
// `ToolDefinition` 字面量，只依赖 registry 校验的两个字段
// `output.schema` 与 `output.render`（DSH 接口笔记 4）。
//
// 原则：
// - 给模型的永远是精简 JSON（ID / 标题 / 信任 / 摘录），单次 ≤ 6000 字符。
// - 出错转成中文 `Error`（带 code），**不把堆栈给模型**。
// - 六个工具，**没有** `wiki_verify`（人工复核只能由人在 UI 里做）。
const MAX_JSON_CHARS = 6000;
const MAX_SEARCH_HITS = 20;
const MAX_BODY_CHARS = 6000;
const MAX_FINDINGS = 50;

const NOOP_LOGGER = Object.freeze({ info() {}, warn() {}, error() {} });

/** @param {unknown} logger */
function normalizeLogger(logger) {
  if (!logger || typeof logger !== 'object') return NOOP_LOGGER;
  const noop = () => {};
  return {
    info: typeof logger.info === 'function' ? logger.info.bind(logger) : noop,
    warn: typeof logger.warn === 'function' ? logger.warn.bind(logger) : noop,
    error: typeof logger.error === 'function' ? logger.error.bind(logger) : noop,
  };
}

/** @param {unknown} err @returns {string} */
function messageOf(err) {
  if (err instanceof Error && typeof err.message === 'string' && err.message !== '') return err.message;
  if (typeof err === 'string' && err !== '') return err;
  return '未知错误';
}

/**
 * 统一的工具错误：中文说明 + code，不携带堆栈。
 * @param {unknown} err
 * @param {string} what 动作说明（如「读取页面」）
 * @returns {Error & { code: string }}
 */
function toolError(err, what) {
  const code = typeof (err && err.code) === 'string' && err.code !== '' ? err.code : 'WIKI_TOOL_FAILED';
  const wrapped = /** @type {Error & { code: string }} */ (new Error(`${what}失败：${messageOf(err)}（${code}）`));
  wrapped.code = code;
  return wrapped;
}

/**
 * 输出净化 + JSON 体积上限。
 *
 * 净化：宿主（`@deepseek-ai/dsh-tools`）要求工具返回值是 **lossless JSON**
 * （`dsh-util-values` 的 `isJsonValue`：只接受 null / 布尔 / 有限且非 -0 的数 / 字符串 /
 * 稠密数组 / 纯对象；`undefined`、NaN、Infinity、类实例、稀疏数组一律拒绝），否则整次
 * 工具调用被判 `value is not lossless JSON`。工具结果里的可选字段常是 `undefined`
 * （例如问答的 `note` / `conflicts` / `missing`、导入的 `reason` / `historyAt`），
 * 所以这里先做一次 JSON 往返：丢掉 `undefined`、NaN/Infinity → null、-0 → 0、Date → 字符串。
 *
 * 体积：超出就把完整 JSON 收进 `json` 字段并截断，标注 `truncated`。
 *
 * @param {Record<string, any>} value
 * @returns {Record<string, any>}
 */
function capJson(value) {
  let text;
  /** @type {any} */
  let safe;
  try {
    text = JSON.stringify(value);
    safe = JSON.parse(text);
  } catch {
    return { ok: false, truncated: true, message: '结果无法序列化成 JSON' };
  }
  if (typeof text !== 'string' || safe === null || typeof safe !== 'object' || Array.isArray(safe)) {
    return { ok: false, truncated: true, message: '结果无法序列化成 JSON' };
  }
  if (text.length <= MAX_JSON_CHARS) return safe;
  // 外层 JSON 会转义 `json` 字段里的引号，所以预算要留出余量并实测收敛。
  let budget = MAX_JSON_CHARS - 240;
  for (let attempt = 0; attempt < 6 && budget > 500; attempt += 1) {
    const candidate = {
      ok: safe.ok !== false,
      truncated: true,
      note: `结果超过 ${MAX_JSON_CHARS} 字符，已截断；请缩小查询范围或分批读取`,
      json: text.slice(0, budget),
    };
    if (JSON.stringify(candidate).length <= MAX_JSON_CHARS) return candidate;
    budget = Math.floor(budget * 0.85);
  }
  return {
    ok: false,
    truncated: true,
    note: `结果超过 ${MAX_JSON_CHARS} 字符且无法安全截断；请缩小查询范围`,
  };
}

/** 所有工具共用的 output 定义。 */
const OUTPUT = Object.freeze({
  schema: { type: 'object', additionalProperties: true },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
});

/** @param {string} name @param {string} description @param {any} parameters @param {(args:any, exec:any)=>Promise<any>} execute */
function defineTool(name, description, parameters, execute) {
  return { name, description, parameters, output: OUTPUT, execute };
}

/**
 * 注册六个 `wiki_*` 工具。
 *
 * @param {{
 *   ctx: { tools?: { register?: (definition:any) => (() => void) | undefined } },
 *   getKb: (name?: string) => any,
 *   getSearch?: (kb:any) => any,
 *   getAsk?: (kb:any) => any,
 *   getIngest?: (kb:any) => any,
 *   lint?: { lintBundle: Function, deepLint?: Function },
 *   queue?: any,
 *   watcher?: any,
 *   getModel?: () => { provider: string, model: string } | null,
 *   config?: any,
 *   logger?: { info?: Function, warn?: Function, error?: Function },
 * }} deps
 * @returns {() => void} dispose（可重复调用）
 */
export function registerTools(deps = /** @type {any} */ ({})) {
  const log = normalizeLogger(deps.logger);
  const getKb = typeof deps.getKb === 'function' ? deps.getKb : () => { throw toolError(new Error('缺少 getKb 依赖'), '获取知识库'); };
  const getSearch = typeof deps.getSearch === 'function' ? deps.getSearch : null;
  const getAsk = typeof deps.getAsk === 'function' ? deps.getAsk : null;
  const getIngest = typeof deps.getIngest === 'function' ? deps.getIngest : null;
  const getModel = typeof deps.getModel === 'function' ? deps.getModel : () => null;

  /** 统一取 kb：`getKb` 可能 async。 */
  async function resolveKb() {
    try {
      const value = getKb();
      const kb = value && typeof value.then === 'function' ? await value : value;
      if (!kb || typeof kb !== 'object') throw new Error('知识库不可用');
      return kb;
    } catch (err) {
      throw toolError(err, '获取知识库');
    }
  }

  /** @returns {{ id:string, title:string, type:string, lamp:string, label:string }} */
  function trustOf(page) {
    return {
      id: String(page?.id ?? ''),
      title: String(page?.title ?? ''),
      type: String(page?.type ?? ''),
      lamp: String(page?.trust?.lamp ?? ''),
      label: String(page?.trust?.label ?? ''),
    };
  }

  // ── wiki_status ────────────────────────────────────────────────────────
  const statusTool = defineTool(
    'wiki_status',
    '查看本地知识库的整体状态：页面/边/类型计数、规模告警、目录监听模式、写入队列与当前模型。用户问「知识库怎么样了 / 有多少页」时用。',
    { type: 'object', additionalProperties: false, properties: {}, required: [] },
    async () => {
      const kb = await resolveKb();
      let status;
      try {
        status = typeof kb.status === 'function' ? kb.status() ?? {} : {};
      } catch (err) {
        throw toolError(err, '读取知识库状态');
      }
      const watcherStatus =
        deps.watcher && typeof deps.watcher.status === 'function' ? deps.watcher.status() ?? {} : { mode: 'off', lastEventAt: null };
      const queueStatus = deps.queue && typeof deps.queue.status === 'function' ? deps.queue.status() ?? {} : {};
      return capJson({
        kb: {
          name: String(status.name ?? kb.name ?? ''),
          root: String(status.root ?? kb.root ?? ''),
          title: String(status.title ?? ''),
        },
        counts: status.counts ?? null,
        scale: status.scale ?? null,
        watcher: {
          mode: String(watcherStatus.mode ?? 'off'),
          lastEventAt: watcherStatus.lastEventAt ?? null,
        },
        queue: {
          busy: queueStatus.busy === true,
          pending: Number(queueStatus.pending) || 0,
          running: queueStatus.running ?? null,
        },
        model: getModel() ?? null,
        lastIndexedAt: status.lastIndexedAt ?? null,
        lastError: status.lastError ?? null,
      });
    },
  );

  // ── wiki_search ────────────────────────────────────────────────────────
  const searchTool = defineTool(
    'wiki_search',
    '在本地知识库里按关键词检索小节，最多 20 条。命中行给出页面 ID、标题、类型、信任灯与小节摘录；进一步读全文用 wiki_read。',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        q: { type: 'string', description: '查询关键词（中文或英文，自然语言即可）' },
        limit: { type: 'number', description: '最多返回几条，默认 8，上限 20' },
      },
      required: ['q'],
    },
    async (args) => {
      const q = typeof args?.q === 'string' ? args.q.trim() : '';
      if (q === '') throw toolError(new Error('q 不能为空'), '检索知识库');
      if (getSearch === null) throw toolError(new Error('检索模块未装配'), '检索知识库');
      const requested = Number(args?.limit);
      const limit = Number.isFinite(requested) ? Math.min(Math.max(1, Math.floor(requested)), MAX_SEARCH_HITS) : 8;
      const kb = await resolveKb();
      let hits;
      try {
        const search = await getSearch(kb);
        if (!search || typeof search.query !== 'function') throw new Error('检索模块缺少 query');
        hits = await search.query(q, { limit });
      } catch (err) {
        throw toolError(err, '检索知识库');
      }
      const bundle = typeof kb.bundle === 'function' ? kb.bundle() : null;
      const byId = bundle?.byId instanceof Map ? bundle.byId : null;
      const rows = (Array.isArray(hits) ? hits : []).slice(0, MAX_SEARCH_HITS).map((hit) => {
        const page = (typeof kb.page === 'function' ? kb.page(hit?.pageId) : null) ?? byId?.get?.(hit?.pageId) ?? null;
        return {
          id: String(hit?.pageId ?? ''),
          title: String(page?.title ?? ''),
          type: String(page?.type ?? ''),
          lamp: String(page?.trust?.lamp ?? ''),
          label: String(page?.trust?.label ?? ''),
          section: String(hit?.sectionTitle ?? ''),
          snippet: String(hit?.snippet ?? ''),
        };
      });
      return capJson({ q, hits: rows });
    },
  );

  // ── wiki_read ──────────────────────────────────────────────────────────
  const readTool = defineTool(
    'wiki_read',
    `按页面 ID 读取一页的正文与信任信息；正文超过 ${MAX_BODY_CHARS} 字符会截断并标 truncated。ID 形如 concept/kv-cache-full。`,
    {
      type: 'object',
      additionalProperties: false,
      properties: { id: { type: 'string', description: '页面 ID，例如 concept/kv-cache-full（不带 .md）' } },
      required: ['id'],
    },
    async (args) => {
      const id = typeof args?.id === 'string' ? args.id.trim() : '';
      if (id === '') throw toolError(new Error('id 不能为空'), '读取页面');
      const kb = await resolveKb();
      let page;
      try {
        page = typeof kb.page === 'function' ? kb.page(id) : null;
      } catch (err) {
        throw toolError(err, '读取页面');
      }
      if (!page) throw toolError(Object.assign(new Error(`页面不存在：${id}`), { code: 'WIKI_NOT_FOUND' }), '读取页面');

      const body = String(page.body ?? '');
      let truncated = body.length > MAX_BODY_CHARS;
      let bodyOut = truncated ? body.slice(0, MAX_BODY_CHARS) : body;
      /** @type {Record<string, any>} */
      const payload = {
        id: String(page.id ?? id),
        title: String(page.title ?? ''),
        type: String(page.type ?? ''),
        trust: trustOf(page),
        body: bodyOut,
        truncated,
        links: (Array.isArray(page.links) ? page.links : []).map((link) => ({
          text: String(link?.text ?? ''),
          target: link?.target ?? null,
        })),
        sources: (Array.isArray(page.sources) ? page.sources : []).map((source) => ({
          id: String(source?.id ?? ''),
          resource: String(source?.resource ?? ''),
          title: String(source?.title ?? ''),
        })),
      };
      // 正文截到 6000 之后整体 JSON 还可能超限：继续压缩正文，保住其它字段
      // （比整体丢进 `json` 字段对模型更有用）。
      while (bodyOut.length > 400 && JSON.stringify(payload).length > MAX_JSON_CHARS) {
        bodyOut = bodyOut.slice(0, Math.max(400, Math.floor(bodyOut.length * 0.8)));
        payload.body = bodyOut;
        payload.truncated = true;
        truncated = true;
      }
      return capJson(payload);
    },
  );

  // ── wiki_ask ───────────────────────────────────────────────────────────
  const askTool = defineTool(
    'wiki_ask',
    '基于本地知识库回答一个问题，返回带引用（页面 ID）的步骤。答案只能依据库内页面；资料不足时 verdict 为 insufficient。',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        question: { type: 'string', description: '要问的问题（中文）' },
        focus: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：限定参考的页面 ID 列表',
        },
      },
      required: ['question'],
    },
    async (args) => {
      const question = typeof args?.question === 'string' ? args.question.trim() : '';
      if (question === '') throw toolError(new Error('question 不能为空'), '问答');
      if (getAsk === null) throw toolError(new Error('问答模块未装配'), '问答');
      const focus = Array.isArray(args?.focus) ? args.focus.filter((item) => typeof item === 'string' && item.trim() !== '') : [];
      const kb = await resolveKb();
      let result;
      try {
        const ask = await getAsk(kb);
        if (!ask || typeof ask.ask !== 'function') throw new Error('问答模块缺少 ask');
        result = await ask.ask(question, { focus });
      } catch (err) {
        throw toolError(err, '问答');
      }
      const answer = result && typeof result === 'object' ? result : {};
      return capJson({
        verdict: String(answer.verdict ?? 'insufficient'),
        steps: Array.isArray(answer.steps)
          ? answer.steps.map((step) => ({ text: String(step?.text ?? ''), cite: Array.isArray(step?.cite) ? step.cite.map(String) : [] }))
          : [],
        note: answer.note,
        conflicts: answer.conflicts,
        missing: answer.missing,
        used: Array.isArray(answer.used) ? answer.used.map(String) : [],
        basis: (Array.isArray(answer.basis) ? answer.basis : []).map((item) => ({
          id: String(item?.id ?? ''),
          title: String(item?.title ?? ''),
          lamp: String(item?.lamp ?? ''),
        })),
        tokens: answer.tokens ?? { input: 0, output: 0 },
      });
    },
  );

  // ── wiki_ingest ────────────────────────────────────────────────────────
  const ingestTool = defineTool(
    'wiki_ingest',
    '把 raw/ 里的一份原始资料编译进知识库（两阶段：规划 → 写页）。dryRun 只返回规划不落盘。路径必须是 raw/ 内的文件。',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: 'raw/ 内的文件，如 raw/serving-notes.md' },
        dryRun: { type: 'boolean', description: 'true = 只规划，不写盘' },
      },
      required: ['path'],
    },
    async (args) => {
      const rawPath = typeof args?.path === 'string' ? args.path.trim() : '';
      if (rawPath === '') throw toolError(new Error('path 不能为空'), '导入资料');
      if (getIngest === null) throw toolError(new Error('导入模块未装配'), '导入资料');
      const kb = await resolveKb();
      let result;
      try {
        const ingest = await getIngest(kb);
        if (!ingest || typeof ingest.run !== 'function') throw new Error('导入模块缺少 run');
        result = await ingest.run(rawPath, { dryRun: args?.dryRun === true });
      } catch (err) {
        throw toolError(err, '导入资料');
      }
      const value = result && typeof result === 'object' ? result : {};
      const plan = value.plan && typeof value.plan === 'object' ? value.plan : {};
      const compactPlan = (list) =>
        (Array.isArray(list) ? list : []).map((item) => ({
          id: String(item?.id ?? ''),
          op: String(item?.op ?? ''),
          title: String(item?.title ?? ''),
        }));
      return capJson({
        runId: value.runId ?? null,
        path: String(value.path ?? rawPath),
        skipped: value.skipped === true,
        reason: value.reason,
        plan: {
          create: compactPlan(plan.create),
          update: compactPlan(plan.update),
          conflicts: Array.isArray(plan.conflicts) ? plan.conflicts : [],
        },
        written: Array.isArray(value.written)
          ? value.written.map((item) => ({ id: String(item?.id ?? ''), op: String(item?.op ?? ''), historyAt: item?.historyAt }))
          : [],
        errors: Array.isArray(value.errors) ? value.errors : [],
        tokens: value.tokens ?? { input: 0, output: 0 },
        resumed: value.resumed === true,
        ...(value.performance !== undefined ? { performance: value.performance } : {}),
      });
    },
  );

  // ── wiki_lint ──────────────────────────────────────────────────────────
  const lintTool = defineTool(
    'wiki_lint',
    '对知识库做健康检查（缺字段、死链、孤页、信任类问题等），返回 summary 与最多 50 条 findings；deep 为 true 时额外调用模型给改进建议。',
    {
      type: 'object',
      additionalProperties: false,
      properties: { deep: { type: 'boolean', description: 'true = 额外做一次模型深度检查（较慢）' } },
      required: [],
    },
    async (args) => {
      const lint = deps.lint;
      if (!lint || typeof lint.lintBundle !== 'function') throw toolError(new Error('健康检查模块未装配'), '健康检查');
      const kb = await resolveKb();
      const bundle = typeof kb.bundle === 'function' ? kb.bundle() : null;
      if (!bundle) throw toolError(Object.assign(new Error('知识库尚未加载完成，请稍后重试'), { code: 'KB_NOT_FOUND' }), '健康检查');
      let result;
      try {
        result = await lint.lintBundle(bundle, { now: new Date() });
      } catch (err) {
        throw toolError(err, '健康检查');
      }
      const findings = Array.isArray(result?.findings) ? result.findings : [];
      /** @type {Record<string, any>} */
      const payload = {
        summary: result?.summary ?? { errors: 0, todos: 0, hints: 0 },
        findings: findings.slice(0, MAX_FINDINGS),
        totalFindings: findings.length,
      };
      if (args?.deep === true) {
        if (typeof lint.deepLint !== 'function') throw toolError(new Error('深度检查不可用'), '健康检查');
        try {
          payload.deep = await lint.deepLint({ bundle, llm: deps.llm, sample: 12 });
        } catch (err) {
          throw toolError(err, '深度检查');
        }
      }
      return capJson(payload);
    },
  );

  const definitions = [statusTool, searchTool, readTool, askTool, ingestTool, lintTool];

  /** @type {(() => void)[]} */
  const disposers = [];
  let disposed = false;
  const tools = deps.ctx?.tools;
  if (!tools || typeof tools.register !== 'function') {
    log.warn('ctx.tools 不可用，wiki_* 工具未注册');
    return () => {};
  }

  for (const definition of definitions) {
    try {
      const disposer = tools.register(definition);
      if (typeof disposer === 'function') disposers.push(disposer);
    } catch (err) {
      log.error(`工具注册失败 ${definition.name}`, { message: messageOf(err) });
    }
  }
  log.info(`已注册 ${definitions.length} 个 wiki_* 工具`);

  return function dispose() {
    if (disposed) return;
    disposed = true;
    for (const disposer of disposers) {
      try {
        disposer();
      } catch (err) {
        log.warn('注销工具失败', { message: messageOf(err) });
      }
    }
    disposers.length = 0;
  };
}
