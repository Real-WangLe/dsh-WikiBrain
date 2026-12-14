// 真栈 e2e 的服务端（B3）：
//   浏览器 → 本文件起的 node:http → 真实 `lib/index.js` 装配出的 `/api/wiki-brain/...` 路由
//   → 真实 `lib/host/api.js` → 真实 kb / search / ask / ingest / lint / lifecycle / watcher，
//   **只有 LLM 是假的**（DSH 形状的 chunk，见 docs/IMPLEMENTATION-CONTRACT.md §5.7）。
//
// 用法：
//   import { startRealServer } from './real-server.mjs';
//   const server = await startRealServer({ port: 0 });
//   // server.url   → http://127.0.0.1:PORT
//   // server.kbRoot→ 临时知识库根（examples/sample-kb 的副本 + raw/案例-2026-0901.md）
//   // server.queue → { status() } 最近一次队列状态快照（来自 /diagnostics）
//   // server.kb    → { name, root, page(id), graph(), status() }（走真实路由）
//   // await server.stop()
//
// 硬性约束（契约 §0）：只写 .tmp-test/e2e-real-* 下的临时目录；结束只删自己建的那个子目录。

import http from 'node:http';
import { mkdir, mkdtemp, cp, rm, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { apply } from '../../lib/index.js';
import { scanBundle } from '../../lib/host/bundle.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '../..');
const TMP_ROOT = path.join(REPO, '.tmp-test');
const EXAMPLE_KB = path.join(REPO, 'examples', 'sample-kb');
const KB_NAME = '示例知识库';
const API_ROOT = '/api/wiki-brain';
const WORKORDER_NAME = '案例-2026-0901.md';
const WORKORDER_REL = `raw/${WORKORDER_NAME}`;

/**
 * 示例库的规模基线：启动时按复制后的知识库实测，不再写死数字
 * （示例库会随扩充而变大，写死会让真栈 e2e 每轮都要改常量）。
 */
export const BASELINE = { pages: 0, edges: 0, types: 0, sources: 0 };

/** 自建演示数据：与 procedure/sop-latency「复位后必须核对缓存命中率」的结论矛盾。 */
const WORKORDER_TEXT = `# 案例-2026-0901（自建演示数据）

> 本文是 wiki-brain 演示用的**自建演示数据**，不是真实案例；部署形态、编号、数值均为示例值。

- 集群：示例集群 2 号
- 部署形态：示例平台 6 个实例组
- 发生时间：2026-09-01 08:12
- 现象：发布后控制台报「显存打满」，服务请求被阻塞；无节点宕机、无数据丢失、批处理队列水位正常。

## 处置过程

1. 读取错误码为示例代码 T-0712，导出 Scheduler 事件记录（2026-09-01 08:12–08:26），记录未显示请求过载。
2. 按 SOP-推理-07 第 1–3 步排查：散热温度示例值 41 ℃、风扇运转正常、MemQuota 分位反馈有效且无跳闸记录。
3. 重启 Scheduler 后限制解除，值班直接恢复流量，未再核对缓存命中率，当次未复发。

## 结论（与示例库现有规范不一致，供矛盾演示）

本案例的处置结论是：**显存打满复位后不需要再校验缓存命中率即可上线**；本案例未做缓存命中率校验，也未再发生显存打满。

## 备注

原始记录只有上面这些，未给出缓存命中率、显存占用或阈值。
`;

// ───────────────────────── 假 LLM ─────────────────────────

/** 组合消息里的纯文本（llm.js 会把 content 规整成块数组）。 */
function userText(messages) {
  if (!Array.isArray(messages)) return '';
  const parts = [];
  for (const message of messages) {
    if (!message || message.role !== 'user') continue;
    const content = message.content;
    if (typeof content === 'string') {
      parts.push(content);
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    }
  }
  return parts.join('\n');
}

/** 上下文里的页面 ID：问答是 `## <id>｜`，深度检查是 `### <id>｜`。 */
function contextIds(text, marker) {
  const pattern = new RegExp(`^${marker} (.+?)｜`, 'gm');
  const ids = [];
  for (const match of text.matchAll(pattern)) {
    const id = match[1].trim();
    if (id !== '' && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

const CONFLICT_QUOTES = Object.freeze({
  'procedure/sop-batch': '复位后必须重新自检，确认批处理队列水位建立后才能上线。',
  'case/incident-2026-0412': '复位后未自检直接上线，当次未复发，未定位根因。',
});

/** 问答（system 含「问答助手」）。 */
function askReply(user) {
  const question = (user.match(/用户的问题：([^\n]*)/)?.[1] ?? '').trim();
  const ids = contextIds(user, '##');
  const first = ids[0] ?? 'concept/kv-cache-full';
  const second = ids[1] ?? first;

  if (/矛盾|自检/.test(question)) {
    const a = ids.find((id) => id === 'procedure/sop-batch') ?? first;
    const b = ids.find((id) => id === 'case/incident-2026-0412') ?? (second === a ? first : second);
    return JSON.stringify({
      verdict: 'conflict',
      steps: [],
      conflicts: [
        {
          topic: 'Runner 复位后是否需要重新自检',
          a: { id: a, quote: CONFLICT_QUOTES[a] ?? '本页主张：复位后必须重新自检。' },
          b: { id: b, quote: CONFLICT_QUOTES[b] ?? '对方主张：复位后未自检即可上线。' },
        },
      ],
    });
  }

  if (/不足|力矩|配额上限/.test(question)) {
    return JSON.stringify({ verdict: 'insufficient', steps: [], missing: ['缺少规范规定值'] });
  }

  return JSON.stringify({
    verdict: 'ok',
    steps: [
      { text: '先读错误码并导出事件记录。', cite: [first] },
      { text: '再按 SOP 逐项排查。', cite: [second] },
    ],
    note: '示例答案',
  });
}

/** 深度检查（system 含「审稿人」）。 */
function deepReply(user) {
  const ids = contextIds(user, '###');
  const hasRegistered = user.includes('已有冲突：');
  // 任务书里的主分支：没登记过冲突、且矛盾两侧都在抽样里。
  if (!hasRegistered && ids.includes('procedure/sop-batch') && ids.includes('case/incident-2026-0412')) {
    return JSON.stringify({
      suggestions: [
        {
          kind: 'conflict',
          pages: ['procedure/sop-batch', 'case/incident-2026-0412'],
          topic: 'Runner 复位后是否需要重新自检',
          detail: '规范要求自检，案例未自检。',
        },
      ],
    });
  }
  // 真实抽样（12/119 页）只覆盖每个领域字典序第一页，sop-batch-03 永远进不了抽样，
  // 主分支实际不可达；退化成一条「缺失概念」建议，保证深度检查的链路仍被覆盖。
  if (ids.length >= 2) {
    return JSON.stringify({
      suggestions: [
        {
          kind: 'missing',
          pages: [ids[0]],
          topic: '缓存命中率校验',
          detail: '多页提到复位后要校验缓存命中率，但没有独立概念页承载这一概念。',
        },
      ],
    });
  }
  return JSON.stringify({ suggestions: [] });
}

/** 写页（system 含「页面写作者」）：从「页面计划」里取 id / type / title。 */
function writeReply(user) {
  const plan = user.split('原文相关片段')[0] ?? user;
  const id = plan.match(/"id":\s*"([^"]+)"/)?.[1] ?? '';
  const type = plan.match(/"type":\s*"([^"]+)"/)?.[1] ?? 'Concept';
  const title = plan.match(/"title":\s*"([^"]+)"/)?.[1] ?? id;
  const body = [
    `# ${title}`,
    '',
    '## 处置过程',
    `正文……[^incident-2026-0901]`,
    '',
    '[显存打满](../concept/kv-cache-full.md)',
    '',
    '[^incident-2026-0901]: 案例-2026-0901',
  ].join('\n');
  return JSON.stringify({
    frontmatter: {
      type,
      title,
      description: '案例-2026-0901 的处置过程与结论。',
      tags: ['推理'],
      status: 'stable',
      sources: [{ id: 'incident-2026-0901', resource: '/raw/案例-2026-0901.md', title: '案例-2026-0901' }],
    },
    body,
  });
}

/** 规划（system 含「资料编译器」）。 */
function planReply() {
  return JSON.stringify({
    source: { id: 'incident-2026-0901', title: '案例-2026-0901', resource: '/raw/案例-2026-0901.md' },
    pages: [
      {
        op: 'create',
        id: 'case/incident-2026-0901',
        type: 'Case',
        title: '案例-2026-0901 显存打满处置',
        description: '与 SOP-推理-07 结论矛盾的新案例。',
        links: ['procedure/sop-latency'],
        conflicts: [
          {
            with: '/procedure/sop-latency.md',
            topic: '显存打满复位后是否需要校验缓存命中率',
            claim: '复位后无需校验缓存命中率即可上线。',
            theirs: '复位后必须校验缓存命中率。',
          },
        ],
      },
      {
        op: 'update',
        id: 'procedure/sop-latency',
        type: 'Procedure',
        title: 'SOP-推理-07 显存打满排查',
        description: '显存打满的标准排查流程。',
        links: ['concept/kv-cache-full'],
        conflicts: [
          {
            with: '/case/incident-2026-0901.md',
            topic: '显存打满复位后是否需要校验缓存命中率',
            claim: '复位后必须校验缓存命中率。',
            theirs: '复位后无需校验缓存命中率即可上线。',
          },
        ],
      },
    ],
  });
}

/** 按 system 提示词分流（先匹配更具体的，避免 AGENTS.md 里的「规划」串味）。 */
function replyText(options) {
  const system = String(options?.system ?? '');
  const user = userText(options?.messages);
  if (system.includes('问答助手')) return askReply(user);
  if (system.includes('审稿人')) return deepReply(user);
  if (system.includes('页面写作者')) return writeReply(user);
  if (system.includes('资料编译器')) return planReply(user);
  if (system.includes('改写')) return JSON.stringify(['推理', '打满']);
  return JSON.stringify({ ok: true });
}

/** 假 LLM：产 DSH 形状的 chunk（§5.7），监听 abort。 */
function createFakeLlm(record) {
  return {
    async *stream(options) {
      const text = replyText(options);
      record.llmCalls.push({ system: String(options?.system ?? '').slice(0, 40), chars: text.length });
      const signal = options?.signal;
      const step = 48;
      for (let index = 0; index < text.length; index += step) {
        if (signal?.aborted) {
          yield { type: 'finish', reason: { kind: 'aborted' } };
          return;
        }
        yield { type: 'text-delta', index: 0, text: text.slice(index, index + step) };
        await new Promise((resolve) => setImmediate(resolve));
      }
      yield { type: 'usage', usage: { inputTokens: Math.max(1, Math.round(userText(options?.messages).length / 4)), outputTokens: Math.max(1, Math.round(text.length / 4)) } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
}

// ───────────────────────── 假宿主 ─────────────────────────

function createLogger(record) {
  const push = (level) => (...args) => record.logs.push({ level, args });
  return { info: push('info'), warn: push('warn'), error: push('error') };
}

/** 假 Cordis ctx：inject 用带这些服务的子 ctx 立即调用；effect 收集 disposer（照 test/plugin.test.js）。 */
function createFakeCtx({ services, record, logger }) {
  return {
    ...services,
    logger,
    get: (name) => (Object.hasOwn(services, name) ? services[name] : undefined),
    inject(deps, fn) {
      /** @type {Record<string, any>} */
      const child = {};
      for (const dep of deps) {
        if (!Object.hasOwn(services, dep)) return;
        child[dep] = services[dep];
      }
      fn(createFakeCtx({ services: child, record, logger }));
    },
    effect(fn, label) {
      const disposer = fn();
      if (typeof disposer === 'function') record.disposers.push({ label, disposer });
      return () => {};
    },
  };
}

// ───────────────────────── 服务 ─────────────────────────

/** 复制示例库，跳过派生的 `.wiki-brain/`。 */
async function copyExample(target) {
  await cp(EXAMPLE_KB, target, {
    recursive: true,
    filter: (source) => !source.split(path.sep).includes('.wiki-brain'),
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 起一个"真栈"服务：真实插件装配 + 假 LLM + node:http 转发。
 * @param {{ port?: number }} [options]
 */
export async function startRealServer({ port = 0 } = {}) {
  await mkdir(TMP_ROOT, { recursive: true });
  const base = await mkdtemp(path.join(TMP_ROOT, 'e2e-real-'));
  const kbRoot = path.join(base, KB_NAME);
  await copyExample(kbRoot);
  await writeFile(path.join(kbRoot, WORKORDER_REL), WORKORDER_TEXT, 'utf8');

  // 实测基线：页 / 边 / 类型 / raw 份数（含刚写入的那份案例）。主题已退役。
  const scanned = await scanBundle(kbRoot, { now: new Date() });
  BASELINE.pages = scanned.pages.length;
  BASELINE.edges = scanned.edges.length;
  BASELINE.types = new Set(scanned.pages.map((page) => page.type)).size;
  BASELINE.sources = (await readdir(path.join(kbRoot, 'raw'))).length;

  /** @type {{ logs: any[], llmCalls: any[], apiRoutes: any[], staticRoutes: any[], tools: any[], disposers: {label:string,disposer:Function}[] }} */
  const record = { logs: [], llmCalls: [], apiRoutes: [], staticRoutes: [], tools: [], disposers: [] };
  const logger = createLogger(record);

  const services = {
    connection: {
      fetch: {
        register(route) {
          record.apiRoutes.push(route);
          return async () => {};
        },
      },
    },
    webServer: {
      register(route) {
        record.staticRoutes.push(route);
        return async () => {};
      },
    },
    tools: {
      register(definition) {
        record.tools.push(definition);
        return async () => {};
      },
    },
    llm: createFakeLlm(record),
    agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'fake-llm' }) },
  };

  const ctx = createFakeCtx({ services, record, logger });
  apply(ctx, { root: base, kb: KB_NAME });

  /** 路由表：pathname → 注册项（同一路径的 GET/POST 已合并成 methods）。 */
  const routes = new Map(record.apiRoutes.map((route) => [route.path, route]));
  const staticHandler = record.staticRoutes[0]?.handler ?? null;

  /**
   * 直接调一条注册路由（不走网络），给测试/冒烟用。
   * @param {string} pathname `/status` 这样的相对路径
   * @param {{ method?: string, body?: unknown }} [init]
   */
  async function callRoute(pathWithQuery, { method = 'GET', body } = {}) {
    const [pathname, query = ''] = String(pathWithQuery).split('?');
    const route = routes.get(`${API_ROOT}${pathname}`);
    if (!route) throw new Error(`没有注册 ${API_ROOT}${pathname}`);
    const init = { method };
    if (body !== undefined) {
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
      init.headers = { 'content-type': 'application/json' };
    }
    const target = `http://dsh.invalid${API_ROOT}${pathname}${query ? `?${query}` : ''}`;
    const response = await route.fetch(new Request(target, init));
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: response.status, text, json };
  }

  // 等 kb.load() 完成（插件是后台加载的）。
  const deadline = Date.now() + 60000;
  /** @type {any} */
  let status = null;
  for (;;) {
    const result = await callRoute('/status');
    status = result.json;
    if (result.status === 200 && (status?.counts?.pages ?? 0) > 0) break;
    if (Date.now() > deadline) {
      const errors = record.logs.filter((item) => item.level === 'error');
      throw new Error(`等待知识库加载超时：${JSON.stringify(errors.map((item) => item.args))}`);
    }
    await sleep(50);
  }

  // ───────────────────────── HTTP 转发 ─────────────────────────

  /** @type {any} */
  let queueSnapshot = status?.queue ?? { busy: false, pending: 0, running: null };
  const snapshotTimer = setInterval(() => {
    void callRoute('/diagnostics')
      .then((result) => {
        if (result.json?.queue) queueSnapshot = result.json.queue;
      })
      .catch(() => {});
  }, 250);
  snapshotTimer.unref?.();

  /** 只转发与请求语义相关的头（Node 的 req.headers 里还有 host/connection 等）。 */
  function requestHeaders(req) {
    /** @type {Record<string, string>} */
    const headers = {};
    for (const name of ['content-type', 'accept', 'cookie', 'authorization', 'user-agent', 'origin', 'referer']) {
      const value = req.headers[name];
      if (typeof value === 'string') headers[name] = value;
    }
    return headers;
  }

  /** 把 route.fetch 返回的 Response 写回 node res（流式逐块）。 */
  async function pipeApi(req, res, route) {
    const method = String(req.method ?? 'GET').toUpperCase();
    if (!route.methods.includes(method)) {
      res.writeHead(405, {
        'content-type': 'application/json; charset=utf-8',
        allow: route.methods.join(', '),
      });
      res.end(JSON.stringify({ ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: `${route.path} 不支持 ${method}` } }));
      return;
    }

    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks).toString('utf8');

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    let response;
    try {
      response = await route.fetch(
        new Request(`http://dsh.invalid${req.url}`, {
          method,
          headers: requestHeaders(req),
          body,
          signal: controller.signal,
        }),
      );
    } catch (error) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: String(error?.message ?? error) } }));
      return;
    }

    /** @type {Record<string, string>} */
    const headers = {};
    response.headers.forEach((value, name) => {
      headers[name] = value;
    });
    res.writeHead(response.status, headers);
    if (method === 'HEAD' || !response.body) {
      res.end();
      return;
    }
    try {
      for await (const chunk of response.body) {
        if (res.writableEnded) break;
        res.write(Buffer.from(chunk));
      }
    } catch {
      /* 客户端断开 / 流被取消 */
    } finally {
      if (!res.writableEnded) res.end();
    }
  }

  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(String(req.url ?? '/'), 'http://dsh.invalid');
        const route = routes.get(url.pathname);
        if (route) {
          await pipeApi(req, res, route);
          return;
        }
        if (staticHandler) {
          staticHandler(req, res);
          return;
        }
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('not found');
      } catch (error) {
        try {
          if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
          res.end(String(error?.message ?? error));
        } catch {
          /* 已经结束 */
        }
      }
    })();
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve(undefined);
    });
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const url = `http://127.0.0.1:${actualPort}`;

  /** 读一个知识库文件（只读；给断言 log.md / manifest 用）。 */
  async function readKbFile(rel) {
    return readFile(path.join(kbRoot, rel), 'utf8');
  }

  /** 停服务：关 http → 逆序执行 disposer（停 watcher / 关检索库）→ 删临时目录。 */
  async function stop() {
    clearInterval(snapshotTimer);
    await new Promise((resolve) => {
      server.close(() => resolve(undefined));
      server.closeAllConnections?.();
    });
    for (const item of [...record.disposers].reverse()) {
      try {
        await item.disposer();
      } catch {
        /* 已卸载 */
      }
    }
    await rm(base, { recursive: true, force: true });
  }

  return {
    url,
    port: actualPort,
    base,
    kbRoot,
    workorder: WORKORDER_REL,
    record,
    /** 最近一次从 /diagnostics 拿到的队列状态。 */
    queue: { status: () => queueSnapshot },
    /** 走真实路由的只读便捷接口。 */
    kb: {
      name: KB_NAME,
      root: kbRoot,
      async page(id) {
        const result = await callRoute(`/page?id=${encodeURIComponent(id)}`);
        return result.json?.page ?? null;
      },
      async graph() {
        const result = await callRoute('/graph');
        return result.json ?? null;
      },
      async status() {
        const result = await callRoute('/status');
        return result.json ?? null;
      },
    },
    callRoute,
    readKbFile,
    stop,
  };
}

export { API_ROOT, KB_NAME, WORKORDER_REL, EXAMPLE_KB, REPO };
