// 前端数据层：按 设计约定文档 §6 封装 HTTP API。
// `?demo=1` 时换成内联假数据（web/src/demo-data.js），没有后端也能开发。

import {
  createDemoDb,
  demoApplyCohesion,
  demoAskScript,
  demoGraph,
  demoReadCohesion,
  demoStatus,
  demoPage,
  demoSearch,
  demoRaw,
  demoLint,
  demoHistory,
  demoDiagnostics,
  demoTrust,
  rehashDemoPage,
  DEMO_COHESION_DEFAULT,
  DEMO_COHESION_MAX,
  DEMO_COHESION_MIN,
  DEMO_COHESION_STEP,
  DEMO_IMAGE_DATA_URI,
} from './demo-data.js';

export const API_BASE = '/api/wiki-brain';

/** 未登录 DSH（HTTP 401）。 */
export class UnauthorizedError extends Error {
  constructor(message = '未登录 DSH') {
    super(message);
    this.name = 'UnauthorizedError';
    this.code = 'UNAUTHORIZED';
  }
}

/** 其它 API / 网络错误。 */
export class ApiError extends Error {
  constructor(message, { code = 'API_ERROR', status = 0 } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

function withKb(url, kb) {
  if (!kb) return url;
  return url + (url.includes('?') ? '&' : '?') + 'kb=' + encodeURIComponent(kb);
}

export function createApi({ demo = false, kb = null, base = API_BASE, fetchImpl = globalThis.fetch } = {}) {
  return demo ? createDemoApi() : createHttpApi({ kb, base, fetchImpl });
}

// ───────────────────────── 真 API ─────────────────────────

function createHttpApi({ kb, base, fetchImpl }) {
  const assetBase = base;
  const url = (path) => withKb(base + path, kb);
  /** 不带 `?kb=` 的请求（知识库管理类接口操作的是 root 本身）。 */
  const requestBase = (path, options) => request(path, { ...options, noKb: true });

  async function request(path, { method = 'GET', body, signal, noKb = false } = {}) {
    const headers = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const target = noKb ? base + path : url(path);
    let res;
    try {
      res = await fetchImpl(target, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
        credentials: 'same-origin',
      });
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      throw new ApiError('网络请求失败：' + (err?.message || '未知错误'), { code: 'NETWORK' });
    }
    if (res.status === 401) throw new UnauthorizedError();
    let payload = null;
    try {
      payload = await res.json();
    } catch {
      if (!res.ok) throw new ApiError(`请求失败（HTTP ${res.status}）`, { status: res.status });
    }
    if (!res.ok || (payload && payload.ok === false)) {
      const error = payload?.error || {};
      throw new ApiError(error.message || `请求失败（HTTP ${res.status}）`, {
        code: error.code || 'API_ERROR',
        status: res.status,
      });
    }
    return payload ?? {};
  }

  async function stream(path, body, onEvent, { signal } = {}) {
    let res;
    try {
      res = await fetchImpl(url(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify(body),
        signal,
        credentials: 'same-origin',
      });
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      throw new ApiError('网络请求失败：' + (err?.message || '未知错误'), { code: 'NETWORK' });
    }
    if (res.status === 401) throw new UnauthorizedError();
    if (!res.ok || !res.body) {
      let payload = null;
      try { payload = await res.json(); } catch { /* ignore */ }
      throw new ApiError(payload?.error?.message || `请求失败（HTTP ${res.status}）`, {
        code: payload?.error?.code || 'API_ERROR',
        status: res.status,
      });
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let last = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        let event = 'message';
        const dataLines = [];
        for (const rawLine of chunk.split('\n')) {
          const line = rawLine.replace(/\r$/, '');
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (!dataLines.length) continue;
        let parsed;
        try { parsed = JSON.parse(dataLines.join('\n')); } catch { continue; }
        if (event === 'error') {
          throw new ApiError(parsed?.message || '流式请求失败', { code: parsed?.code || 'API_ERROR' });
        }
        last = parsed;
        onEvent?.(event, parsed);
      }
    }
    return last;
  }

  /**
   * SSE 问答流。自己用 fetch + `response.body.getReader()` 解析 `event:` / `data:` 帧
   * （约定 §6，不用 EventSource，因为它不能带 POST body 与自定义请求头）。
   * 与 `ask()` 的区别：`error` 事件不抛错，而是通过 onEvent 交给界面渲染错误卡片 + 重试。
   * @param {string} question
   * @param {{ mode?: 'library'|'general', history?: any[], focus?: string[], onEvent?: (event:string, payload:any)=>void, signal?: AbortSignal }} [options]
   * @returns {Promise<{ answer: any|null, error: {message:string, retryable?:boolean, code?:string}|null }>}
   */
  async function askStream(question, { mode = 'library', focus = [], history = [], onEvent, signal } = {}) {
    const body = { question, mode: mode === 'general' ? 'general' : 'library', stream: true };
    if (Array.isArray(focus) && focus.length) body.focus = focus;
    // 追问要用上文：只带最近几轮（后端还会再截断一次）。
    if (Array.isArray(history) && history.length) body.history = history;
    let res;
    try {
      res = await fetchImpl(url('/ask'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify(body),
        signal,
        credentials: 'same-origin',
      });
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      throw new ApiError('网络请求失败：' + (err?.message || '未知错误'), { code: 'NETWORK' });
    }
    if (res.status === 401) throw new UnauthorizedError();
    if (!res.ok || !res.body) {
      let payload = null;
      try { payload = await res.json(); } catch { /* 非 JSON */ }
      throw new ApiError(payload?.error?.message || `请求失败（HTTP ${res.status}）`, {
        code: payload?.error?.code || 'API_ERROR',
        status: res.status,
      });
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let answer = null;
    let error = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let index;
      while ((index = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, index);
        buf = buf.slice(index + 2);
        let event = 'message';
        const dataLines = [];
        for (const rawLine of chunk.split('\n')) {
          const line = rawLine.replace(/\r$/, '');
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (!dataLines.length) continue;
        let payload;
        try { payload = JSON.parse(dataLines.join('\n')); } catch { continue; }
        if (event === 'answer') answer = payload;
        else if (event === 'error') error = payload;
        onEvent?.(event, payload);
      }
    }
    return { answer, error };
  }

  return {
    mode: 'api',
    kb,
    base,
    askStream,
    assetUrl(relPath) {
      return assetBase + '/asset?path=' + encodeURIComponent(relPath) + (kb ? '&kb=' + encodeURIComponent(kb) : '');
    },
    status: () => request('/status'),
    graph: () => request('/graph'),
    page: (id) => request('/page?id=' + encodeURIComponent(id)),
    pageHistory: (id, at) =>
      request('/page/history?id=' + encodeURIComponent(id) + (at ? '&at=' + encodeURIComponent(at) : '')),
    search: (q, { limit = 8 } = {}) =>
      request('/search?q=' + encodeURIComponent(q) + '&limit=' + encodeURIComponent(limit)),
    async ask(question, { focus = [], onEvent, signal } = {}) {
      return stream('/ask', { question, focus, stream: true }, onEvent, { signal });
    },
    async ingest(path, { dryRun = false, onEvent, signal } = {}) {
      return stream('/ingest', { path, dryRun, stream: true }, onEvent, { signal });
    },
    ingestStatus: (runId) => request('/ingest/status?runId=' + encodeURIComponent(runId)),
    raw: () => request('/raw'),
    deleteRaw: (paths) => request('/raw/delete', { method: 'POST', body: { paths } }),
    // 读一份 raw 资料的正文（文本类）/ 元信息（二进制类）：`{ data:{ path, kind, bytes, truncated, text, note? } }`
    rawFile: (relPath) => request('/raw/file?path=' + encodeURIComponent(relPath)),
    // AI 会话记录（历史会话 / 新建会话）：一个知识库一份，存在服务端，刷新后仍在。
    askSessions: () => request('/ask/sessions'),
    askSession: (id) => request('/ask/sessions?id=' + encodeURIComponent(id)),
    saveAskSession: (body) => request('/ask/sessions', { method: 'POST', body }),
    deleteAskSession: (id) => request('/ask/sessions/delete', { method: 'POST', body: { id } }),
    verify: (id, by) => request('/verify', { method: 'POST', body: { id, by } }),
    retire: (id, supersededBy) =>
      request('/page/retire', { method: 'POST', body: { id, superseded_by: supersededBy } }),
    remove: (id) => request('/page/delete', { method: 'POST', body: { id } }),
    restore: (id, at) => request('/page/restore', { method: 'POST', body: { id, at } }),
    rollback: (id, at) => request('/page/rollback', { method: 'POST', body: { id, at } }),
    lint: (deep = false) => request('/lint', { method: 'POST', body: { deep } }),
    lintCached: () => request('/lint'),
    reindex: (layout = 'incremental') => request('/reindex', { method: 'POST', body: { layout } }),
    diagnostics: () => request('/diagnostics'),
    // 知识库管理：不依赖已有知识库（干净安装时的“开始使用”引导用）。
    // kb* 接口**不**带 `?kb=`（它们操作的是 root 与库目录本身）。
    kbList: () => requestBase('/kb/list'),
    settings: () => requestBase('/settings'),
    // 设置读写（类型吸附系数走这两个；`settings/saveSettings` 是同一对接口的旧名字）。
    getSettings: () => requestBase('/settings'),
    saveSettings: (body) => requestBase('/settings', { method: 'POST', body }),
    setSettings: (patch) => requestBase('/settings', { method: 'POST', body: patch }),
    models: () => requestBase('/models'),
    setModel: (body) => requestBase('/model', { method: 'POST', body }),
    createKb: ({ name, title, description, domains }) =>
      requestBase('/kb/create', { method: 'POST', body: { name, title, description, domains } }),
    // 删除知识库：**物理删除整个目录，不可恢复**。`confirm` 必须与 `name` 严格相等（后端强制校验）。
    deleteKb: ({ name, confirm }) =>
      requestBase('/kb/delete', { method: 'POST', body: { name, confirm } }),
    importRaw: (files) => request('/raw/import', { method: 'POST', body: { files } }),
  };
}

// ───────────────────────── demo 模式 ─────────────────────────

function createDemoApi() {
  const db = createDemoDb();
  const later = (fn) => new Promise((resolve, reject) => {
    setTimeout(() => {
      try { resolve(fn()); } catch (err) { reject(err); }
    }, 0);
  });
  const wrap = (fn) => later(fn);
  const graphOf = () => demoGraph(db);
  const pageOf = (id) => demoPage(db, id);

  const api = {
    mode: 'demo',
    kb: db.kb.name,
    base: '',
    assetUrl(relPath) {
      return /\.(png|jpe?g|webp|gif|svg)$/i.test(relPath) ? DEMO_IMAGE_DATA_URI : '';
    },
    status: () => wrap(() => demoStatus(db)),
    graph: () => wrap(() => graphOf()),
    page: (id) => wrap(() => {
      const page = pageOf(id);
      if (!page) throw new ApiError('页面不存在：' + id, { code: 'WIKI_NOT_FOUND', status: 404 });
      return { ok: true, page };
    }),
    pageHistory: (id, at) => wrap(() => {
      const history = demoHistory(db, id);
      if (!history) throw new ApiError('页面不存在：' + id, { code: 'WIKI_NOT_FOUND', status: 404 });
      if (at) {
        const version = history.versions.find((v) => v.at === at);
        if (!version) throw new ApiError('历史版本不存在', { code: 'WIKI_NOT_FOUND', status: 404 });
        const page = pageOf(id);
        const raw = version.current
          ? page?.body || ''
          : `# ${page?.title || id}\n\n## 旧版说明\n这是演示库里的一个历史版本，缺少最新的排查入口小节。\n`;
        return { ok: true, id, at, raw };
      }
      return { ok: true, ...history };
    }),
    search: (q, { limit = 8 } = {}) => wrap(() => ({ ok: true, ...demoSearch(db, q, limit) })),
    async ask(question, { focus = [], onEvent } = {}) {
      const result = demoSearch(db, question, 3);
      const pages = result.hits.map((hit) => {
        const page = pageOf(hit.pageId);
        return {
          id: hit.pageId,
          title: page?.title || hit.title,
          type: page?.type || hit.type,
          lamp: page?.trust.lamp || hit.lamp,
          label: page?.trust.label || hit.label,
          sections: [hit.sectionTitle],
        };
      });
      onEvent?.('basis', { pages, rewritten: false });
      const used = [...new Set(pages.map((p) => p.id))];
      const answer = {
        verdict: used.length ? 'ok' : 'not_found',
        steps: used.length
          ? [
              { text: '先按检索到的页面核对现象与触发条件。', cite: [used[0]] },
              { text: '再按对应流程执行排查步骤，并记录结果。', cite: used.slice(1) },
            ]
          : [],
        note: used.length ? '演示模式：这是本地假数据生成的占位答案。' : '知识库里没有检索到相关页面。',
        used,
        basis: pages,
        tokens: { input: 0, output: 0 },
        ...(used.length ? {} : { missing: ['相关主题的资料或案例'] }),
      };
      await new Promise((resolve) => setTimeout(resolve, 120));
      onEvent?.('answer', answer);
      return answer;
    },
    // `?demo=1` 的问答走 demo-data.js 的脚本答案：不发任何网络请求。
    async askStream(question, { mode = 'library', onEvent, signal } = {}) {
      if (mode === 'general') {
        const error = {
          message: '演示模式不支持通用知识回答，请在已连接知识库的环境中使用。',
          code: 'DEMO_UNSUPPORTED',
          retryable: false,
        };
        onEvent?.('error', error);
        return { answer: null, error };
      }
      const script = demoAskScript(question, db);
      const wait = (ms) => new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(Object.assign(new Error('已取消'), { name: 'AbortError' }));
          },
          { once: true },
        );
      });
      await wait(40);
      if (signal?.aborted) throw Object.assign(new Error('已取消'), { name: 'AbortError' });
      onEvent?.('basis', script.basis);
      await wait(240);
      if (signal?.aborted) throw Object.assign(new Error('已取消'), { name: 'AbortError' });
      onEvent?.('answer', script.answer);
      return { answer: script.answer, error: null };
    },
    async ingest(path, { dryRun = false, onEvent } = {}) {
      const result = {
        runId: 'demo-run-1',
        path,
        skipped: false,
        dryRun,
        plan: { create: [], update: [], conflicts: [] },
        written: [],
        errors: [],
        tokens: { input: 0, output: 0 },
        resumed: false,
      };
      onEvent?.('progress', { done: 1, total: 1, pageId: null, tokens: { input: 0, output: 0 } });
      onEvent?.('result', result);
      return result;
    },
    ingestStatus: (runId) => wrap(() => ({ ok: true, runId, done: 1, total: 1, tokens: { input: 0, output: 0 } })),
    raw: () => wrap(() => demoRaw(db)),
    deleteRaw: () => wrap(() => { throw new ApiError('演示模式不支持删除资料', { code: 'DEMO_UNSUPPORTED' }); }),
    // 演示模式没有 raw 文件正文：给一段可读的占位内容，避免面板里显示「读取失败」。
    rawFile: (relPath) => wrap(() => {
      const rel = String(relPath || '').replace(/^\/+/, '');
      const file = db.raw.find((item) => item.path === rel);
      if (!file) throw new ApiError('文件不存在：' + rel, { code: 'NOT_FOUND', status: 404 });
      if (/\.(png|jpe?g|webp|gif|pdf|docx|xlsx|zip)$/i.test(rel)) {
        return {
          ok: true,
          data: { path: rel, kind: 'binary', bytes: file.size, truncated: false, text: '', note: '该类型不支持在线预览' },
        };
      }
      const name = rel.split('/').pop() || rel;
      return {
        ok: true,
        data: {
          path: rel,
          kind: 'text',
          bytes: file.size,
          truncated: false,
          text: `# ${name}\n\n演示模式：这里是「${name}」的占位内容。真实环境会显示原始资料的正文。\n`,
        },
      };
    }),
    // AI 会话记录：演示模式没有后端，明确返回空列表 / 抛「不支持」，界面据此降级（不报 console 错误）。
    askSessions: () => wrap(() => ({ ok: true, sessions: [], demo: true })),
    askSession: () => wrap(() => {
      throw new ApiError('演示模式不保存会话记录', { code: 'DEMO_UNSUPPORTED' });
    }),
    saveAskSession: () => wrap(() => {
      throw new ApiError('演示模式不保存会话记录', { code: 'DEMO_UNSUPPORTED' });
    }),
    deleteAskSession: () => wrap(() => {
      throw new ApiError('演示模式不保存会话记录', { code: 'DEMO_UNSUPPORTED' });
    }),
    verify: (id, by) => wrap(() => {
      const page = db.pages.find((p) => p.id === id && !p.deleted);
      if (!page) throw new ApiError('页面不存在：' + id, { code: 'WIKI_NOT_FOUND', status: 404 });
      const reviewer = by || 'human:demo';
      const at = new Date().toISOString();
      // 与真栈（lib/host/lifecycle.js 的 verify）一致：写入复核记录 + 用当前正文重记内容哈希，
      // 信任灯按「矛盾 / 过期 / 哈希」重算 —— 已过期、有矛盾的页面复核后不会假绿。
      page.verified.push({ by: reviewer, at });
      page.frontmatter.verified = page.verified;
      rehashDemoPage(page);
      page.trust = demoTrust(page);
      return { ok: true, id, verified: { by: reviewer, at }, trust: page.trust };
    }),
    retire: (id) => wrap(() => {
      const page = db.pages.find((p) => p.id === id);
      if (!page) throw new ApiError('页面不存在：' + id, { code: 'WIKI_NOT_FOUND', status: 404 });
      page.status = 'deprecated';
      return { ok: true, id, status: 'deprecated' };
    }),
    remove: (id) => wrap(() => {
      const page = db.pages.find((p) => p.id === id);
      if (!page) throw new ApiError('页面不存在：' + id, { code: 'WIKI_NOT_FOUND', status: 404 });
      page.deleted = true;
      return { ok: true, id, trashAt: new Date().toISOString() };
    }),
    restore: (id) => wrap(() => {
      const page = db.pages.find((p) => p.id === id);
      if (!page) throw new ApiError('页面不存在：' + id, { code: 'WIKI_NOT_FOUND', status: 404 });
      page.deleted = false;
      return { ok: true, id };
    }),
    rollback: (id, at) => wrap(() => ({ ok: true, id, at })),
    lint: () => wrap(() => ({ ok: true, ...demoLint(db) })),
    lintCached: () => wrap(() => ({ ok: true, result: demoLint(db) })),
    reindex: (layout = 'incremental') => wrap(() => {
      const graph = graphOf();
      return { ok: true, pages: graph.stats.pages, edges: graph.stats.edges, layout };
    }),
    diagnostics: () => wrap(() => demoDiagnostics(db)),
    // 演示模式没有服务端：知识库管理接口只给“不可用”的明确错误，界面据此禁用入口。
    kbList: () => wrap(() => ({ ok: true, root: '(演示模式)', kbs: [{ name: db.kb.name, title: db.kb.title, hasIndex: true }] })),
    // 设置：演示模式没有服务端，类型吸附系数存在 localStorage 并就地重排（见 demo-data.js）。
    settings: () => wrap(() => ({
      historyRounds: 16,
      cohesion: demoReadCohesion(),
      defaults: { historyRounds: 16, cohesion: DEMO_COHESION_DEFAULT },
      range: { min: DEMO_COHESION_MIN, max: DEMO_COHESION_MAX, step: DEMO_COHESION_STEP },
      historyRange: { min: 8, max: 64 },
    })),
    getSettings: () => api.settings(),
    saveSettings: (patch = {}) => wrap(() => {
      if (patch?.cohesion === undefined) return { historyRounds: 16, cohesion: demoReadCohesion() };
      const value = demoApplyCohesion(db, patch.cohesion);
      const graph = graphOf();
      return { cohesion: value, pages: graph.stats.pages, edges: graph.stats.edges, layoutMs: 0 };
    }),
    setSettings: (patch = {}) => api.saveSettings(patch),
    models: () =>
      wrap(() => ({
        current: { provider: 'deepseek', model: 'deepseek-v4.1-flash', source: 'default' },
        providers: [
          {
            id: 'deepseek',
            name: 'DeepSeek',
            models: [{ id: 'deepseek-v4.1-flash', name: 'V4.1 Flash' }],
          },
        ],
      })),
    setModel: () => wrap(() => { throw new ApiError('演示模式不支持切换模型', { code: 'DEMO_UNSUPPORTED' }); }),
    createKb: () => wrap(() => { throw new ApiError('演示模式不支持新建知识库', { code: 'DEMO_UNSUPPORTED' }); }),
    // 删除是物理删除，演示模式只给明确的拒绝（界面据此提示，不会静默失败）。
    deleteKb: () => wrap(() => { throw new ApiError('演示模式不支持删除知识库', { code: 'DEMO_UNSUPPORTED' }); }),
    importRaw: () => wrap(() => { throw new ApiError('演示模式不支持导入文件', { code: 'DEMO_UNSUPPORTED' }); }),
    _db: db,
  };
  return api;
}
