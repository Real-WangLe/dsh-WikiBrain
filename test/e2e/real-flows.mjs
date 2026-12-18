// 真栈 e2e 的 10 条用户流程（B3）：
//   浏览器（web/app.js）→ 真服务的 node:http → 真实 `lib/index.js` 装配出的路由
//   → 真实 api.js → 真实 kb/search/ask/ingest/lint/lifecycle/watcher。
// 只有 LLM 是假的（test/e2e/real-server.mjs）。
//
// 与 test/e2e/{shell,ask,flows}.mjs 相同的约定：每条流程自己开页面、装监听，跑完关掉；
// 失败不中断后续流程；截图写到 test/e2e/out/real-*.png。

import { setTimeout as delay } from 'node:timers/promises';
import fs from 'node:fs/promises';
import path from 'node:path';

import { scanBundle } from '../../lib/host/bundle.js';
import { BASELINE } from './real-server.mjs';

const VIEWPORT = { width: 1600, height: 900 };

// ───────────────────────── 断言 ─────────────────────────

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  }
}

function assertMatch(value, pattern, message) {
  assert(pattern.test(String(value)), `${message}：${JSON.stringify(value)} 不匹配 ${pattern}`);
}

// ───────────────────────── 页面 ─────────────────────────

async function openPage(browser, { baseUrl, pathname = '/wiki-brain' } = {}) {
  const page = await browser.newPage();
  await page.setViewport(VIEWPORT);
  const errors = [];
  const warnings = [];
  const dialogs = [];
  const requests = [];
  page.on('pageerror', (error) => errors.push('pageerror: ' + (error?.message || error)));
  page.on('console', (message) => {
    const text = message.text();
    if (message.type() === 'error') errors.push('console: ' + text);
    else if (message.type() === 'warning') warnings.push(text);
  });
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.message());
    try {
      await dialog.dismiss();
    } catch {
      /* 页面已经关掉 */
    }
  });
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(baseUrl + pathname, { waitUntil: 'domcontentloaded', timeout: 30000 });
  return { page, errors, warnings, dialogs, requests };
}

async function settleCamera(page, { timeout = 20000, interval = 200, stableGaps = 2 } = {}) {
  const started = Date.now();
  let previous = null;
  let stable = 0;
  for (;;) {
    const distance = await page.evaluate(() => {
      if (!window.wikiBrain) return 0;
      const graph = wikiBrain.graph;
      const camera = graph.camera();
      const target = graph.graph?.controls?.()?.target;
      return target ? camera.position.distanceTo(target) : graph.cameraDistance();
    });
    if (previous != null && Math.abs(previous - distance) < 0.5) {
      stable += 1;
      if (stable >= stableGaps) return true;
    } else {
      stable = 0;
    }
    if (Date.now() - started >= timeout) return false;
    previous = distance;
    await delay(interval);
  }
}

async function waitReady(page) {
  await page.waitForFunction(() => window.wikiBrain && window.wikiBrain.ready === true, { timeout: 30000 });
  await page.waitForSelector('#app:not([hidden])', { timeout: 30000 });
  await page.waitForFunction(
    () => {
      const canvas = document.querySelector('#graph canvas');
      return Boolean(canvas && canvas.width > 10 && canvas.height > 10);
    },
    { timeout: 15000 },
  );
  await delay(700);
  await settleCamera(page);
}

/**
 * 点击一个会随渲染/相机补间轻微移动的控件：先等元素可见且尺寸稳定，再点；
 * 遇到「not clickable / 被遮挡」这类瞬时状态自动重试（最多 4 次）。
 * @param {any} page
 * @param {string} selector
 */
async function clickStable(page, selector) {
  await page.waitForSelector(selector, { visible: true, timeout: 15000 });
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const box = await page.evaluate((sel) => {
        const node = document.querySelector(sel);
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, w: rect.width, h: rect.height };
      }, selector);
      if (!box || box.w <= 0 || box.h <= 0) throw new Error('元素尺寸为 0：' + selector);
      await page.mouse.click(box.x, box.y);
      return;
    } catch (err) {
      lastError = err;
      await delay(250 + attempt * 250);
    }
  }
  throw lastError ?? new Error('点击失败：' + selector);
}

function assertNoConsoleErrors(errors, { ignore = [] } = {}) {
  const filtered = errors.filter((text) => !ignore.some((pattern) => pattern.test(text)));
  assert(filtered.length === 0, '有 console / page 错误：\n  ' + filtered.join('\n  '));
}

// ───────────────────────── 交互 ─────────────────────────

async function openDetail(page, id) {
  await page.evaluate((target) => wikiBrain.openPage(target), id);
  await page.waitForFunction((target) => wikiBrain.detail.isOpen() && wikiBrain.detail.current()?.id === target, { timeout: 20000 }, id);
  await page.waitForFunction(() => Boolean(document.querySelector('#detail-body .drawer-title')), { timeout: 30000 });
}

async function waitToast(page, text) {
  await page.waitForFunction(
    (expected) => [...document.querySelectorAll('#toast-layer .toast')].some((item) => item.textContent.includes(expected)),
    { timeout: 20000 },
    text,
  );
}

async function openPanel(page, name) {
  await page.click(`.rail-btn[data-nav="${name}"]`);
  await page.waitForSelector(`#panel-${name}:not([hidden])`, { timeout: 30000 });
  await page.waitForFunction(
    (panel) => {
      const mount = document.getElementById(`${panel}-mount`);
      return Boolean(mount && mount.children.length > 0);
    },
    { timeout: 20000 },
    name,
  );
}

async function closeSidePanel(page) {
  const open = await page.evaluate(() => document.getElementById('side-panel').hidden === false);
  if (!open) return;
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('side-panel').hidden === true, { timeout: 5000 });
}

async function ask(page, question) {
  await page.click('#ask-input');
  await page.type('#ask-input', question, { delay: 6 });
  await page.keyboard.press('Enter');
}

/** 服务端条件轮询（回调拿 server，返回真值即停止）。 */
async function waitServer(server, check, { timeout = 10000, interval = 150 } = {}) {
  const deadline = Date.now() + timeout;
  let last = null;
  for (;;) {
    last = await check(server);
    if (last) return last;
    if (Date.now() > deadline) throw new Error('等待服务端状态超时；最后一次结果 ' + JSON.stringify(last));
    await delay(interval);
  }
}

// ───────────────────────── 01 首屏 ─────────────────────────

async function flowFirstPaint(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  // 启动时 watcher 会对刚复制的示例库做一次重建，队列可能还在忙——那是**正常状态**，
  // 不是「系统告警」。等队列空闲（或轮询把提示刷掉）再断言首屏提示行。
  await page.waitForFunction(
    () => {
      const queue = window.wikiBrain?.state?.status?.queue;
      return queue && queue.busy !== true;
    },
    { timeout: 30000 },
  );
  await delay(1200);

  const info = await page.evaluate(() => {
    const stats = {};
    for (const dd of document.querySelectorAll('#hud-stats dd[data-stat]')) {
      stats[dd.dataset.stat] = Number(dd.textContent.trim());
    }
    const lamps = { green: 0, yellow: 0, red: 0 };
    for (const node of wikiBrain.nodes) lamps[node.lamp] = (lamps[node.lamp] || 0) + 1;
    const canvas = document.querySelector('#graph canvas');
    return {
      mode: wikiBrain.mode,
      nodes: wikiBrain.graph.nodeCount,
      links: wikiBrain.graph.links.length,
      edgeCount: wikiBrain.graph.edgeCount,
      pairCount: wikiBrain.graph.pairCount,
      backboneCount: wikiBrain.graph.backboneCount,
      showAll: wikiBrain.graph.showAll,
      labels: wikiBrain.graph.labelCount,
      types: [...new Set(wikiBrain.nodes.map((node) => node.type))],
      legend: [...document.querySelectorAll('#legend button[data-type]')].map((button) => button.dataset.type),
      stats,
      lamps,
      kbTitle: document.getElementById('kb-title').textContent.trim(),
      hudCount: document.querySelectorAll('#hud-stats dd[data-stat]').length,
      a11yCount: document.querySelectorAll('#a11y-node-list button').length,
      canvas: canvas ? { width: canvas.width, height: canvas.height } : null,
      noticesHidden: document.getElementById('notices').hidden,
      notices: [...document.querySelectorAll('#notices .notice')].map((item) => item.textContent.replace(/\s+/g, ' ').trim()),
      watcherMode: wikiBrain.state.status?.watcher?.mode || '',
      queue: wikiBrain.state.status?.queue || null,
      askHead: document.querySelector('.ai-head')?.textContent.replace(/\s+/g, ' ').trim() || '',
    };
  });

  assertEqual(info.mode, 'api', '默认应走真 API');
  assertEqual(info.nodes, BASELINE.pages, '星图节点数与示例库不一致');
  // 顶部「连线」= 关系总数；默认视图只画降密后的主干（双向合并 + 2 跳骨架）。
  assertEqual(info.edgeCount, BASELINE.edges, '星图关系总数与示例库不一致');
  assertEqual(info.links, info.backboneCount, '默认视图应只画主干连线');
  assertEqual(info.showAll, false, '默认不应处于「全部关系」状态');
  assert(info.links <= info.edgeCount, '主干线数不应超过关系总数');
  assert(info.labels > 0, '画布上没有标签');
  assert(info.canvas && info.canvas.width > 100, '星图画布没有渲染');
  assertEqual(info.kbTitle, '示例知识库', '顶部知识库名不对');
  // 主题已退役：图例与统计改按页面类型。
  assertEqual(info.types.length, BASELINE.types, '页面类型数与示例库不一致');
  assertEqual(info.legend.length, info.types.length, '图例类型数与图里类型数不一致');
  for (const id of info.types) assert(info.legend.includes(id), '图例缺少类型 ' + id);
  assertEqual(info.stats.pages, info.nodes, '顶部「页面」与图节点数不一致');
  assertEqual(info.stats.edges, info.edgeCount, '顶部「连线」与关系总数不一致');
  assertEqual(info.stats.types, info.types.length, '顶部「类型」与图里类型数不一致');
  assertEqual(info.stats.verified, info.lamps.green, '顶部「已复核」与绿灯数不一致');
  // 顶部「待复核」与图例口径一致：只数黄灯（byLamp.yellow），红灯页（有矛盾）不计入（F2 修复）。
  // 两者的口径都在界面上算，示例库扩充后数字会变，这里只要求口径一致。
  assertEqual(info.stats.unverified, info.lamps.yellow, '顶部「待复核」与图例「待复核」（黄灯）不一致');
  assert(
    info.lamps.red > 0 && info.stats.unverified !== info.lamps.yellow + info.lamps.red,
    '顶部「待复核」不应把红灯页算进去'
  );
  assertEqual(info.lamps.green + info.lamps.yellow + info.lamps.red, info.nodes, '三色灯之和不等于页面数');
  assert(info.stats.conflicts >= 1, '顶部「矛盾」计数应至少 1 组');
  assert(info.stats.stale >= 1, '顶部「已过期」计数应至少 1 页');
  // 灯数不写死：只要求三类加起来等于页面数、且绿/黄/红都是有理数
  assertEqual(
    info.lamps.green + info.lamps.yellow + info.lamps.red,
    BASELINE.pages,
    '三类信号灯数量之和与页面数不一致',
  );
  assert(info.lamps.red >= 1, '红灯页应该有（示例库里有矛盾页）');
  assertEqual(info.hudCount, 7, '顶部状态条计数项不是 7 个');
  assertEqual(info.a11yCount, info.nodes, '读屏节点列表条数与节点数不一致');
  // 提示行只放「异常状态」：示例库如果有正文被改的页会有一条，干净时不显示。
  // 不该出现规模超限 / watcher 降级 / 队列忙这三种。
  assert(
    !info.notices.some((text) => /规模|降级|队列忙|排队/.test(text)),
    '提示行出现了不该有的系统告警：' + info.notices.join(' | '),
  );
  if (info.notices.length) assertMatch(info.notices.join(' '), /手工修改|哈希/, '提示行内容不是哈希不符：' + info.notices.join(' | '));
  assertEqual(info.watcherMode, 'ok', 'watcher 不是 ok');
  assertEqual(info.queue.busy, false, '队列不应忙');
  // 模型名不再挂在 AI 头部（去设置里看），这里只要求标题与一句说明在位。
  assert(info.askHead.includes('AI 问答'), 'AI 侧栏顶部缺少标题：' + info.askHead);

  await ctx.shot('real-01-first-paint.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── 02 详情 ─────────────────────────

async function flowDetail(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  const NODE = 'concept/kv-cache-full';
  // 期望值从真实知识库读（示例库会扩充，链接数不再写死）。
  const expected = await ctx.server.kb.page(NODE);
  await openDetail(page, NODE);

  const detail = await page.evaluate(() => {
    const body = document.getElementById('detail-body');
    const chips = (name) => body.querySelectorAll(`section[data-section="${name}"] .chip`);
    return {
      id: wikiBrain.detail.current()?.id,
      title: body.querySelector('.drawer-title')?.textContent.trim(),
      blocks: body.querySelectorAll('.md-body > *').length,
      headings: body.querySelectorAll('.md-body h2, .md-body h3').length,
      footnotes: body.querySelectorAll('.md-body sup.fn a').length,
      outLinks: chips('links').length,
      backLinks: chips('backlinks').length,
      sources: body.querySelectorAll('section[data-section="sources"] li').length,
      historyCount: wikiBrain.detail.current()?.page?.historyCount,
      lamp: wikiBrain.detail.current()?.page?.trust?.lamp,
      label: body.querySelector('.trust-label')?.textContent.trim() || '',
      sourceIds: [...body.querySelectorAll('section[data-section="sources"] li')].map((item) => item.id),
    };
  });

  assertEqual(detail.id, NODE, '详情抽屉没打开到 concept/kv-cache-full');
  assertEqual(detail.title, '显存打满', '详情标题不对');
  assert(detail.blocks >= 4, '正文没有渲染出内容（块数 ' + detail.blocks + '）');
  assert(detail.headings >= 2, '正文没有小节标题');
  assert(detail.footnotes >= 2, '正文脚注没有渲染成可点的出处：' + detail.footnotes);
  assertEqual(detail.outLinks, (expected.links || []).length, '出链数与页面数据不一致');
  assertEqual(detail.backLinks, (expected.backlinks || []).length, '入链数与页面数据不一致');
  assertEqual(detail.sources, (expected.sources || []).length, '溯源列表条数与页面数据不一致');
  assertEqual(detail.historyCount, expected.historyCount ?? 0, '历史版本数与页面数据不一致');
  assertEqual(detail.lamp, 'yellow', 'kv-cache-full 初始应为待复核（黄灯）');
  assert(detail.label.includes('未复核'), '详情里的复核状态不对：' + detail.label);

  await ctx.shot('real-02-detail.png');

  // 脚注 → 跳到溯源条目
  await page.evaluate(() => document.querySelector('.md-body sup.fn a')?.click());
  await delay(250);
  const focusId = await page.evaluate(() => document.activeElement?.id || '');
  assert(focusId.startsWith('source-'), '点脚注没有跳到溯源条目（focus=' + focusId + '）');

  // 出链 chip → 换页
  const outTarget = await page.evaluate(() => {
    const chip = document.querySelector('#detail-body section[data-section="links"] .chip:not([disabled])');
    const id = chip?.dataset.selectPage || null;
    chip?.click();
    return id;
  });
  assert(outTarget, '出链 chip 没有可点目标');
  await page.waitForFunction((target) => wikiBrain.selectedId === target, { timeout: 15000 }, outTarget);

  await page.keyboard.press('Escape');
  await page.waitForFunction(() => wikiBrain.detail.isOpen() === false, { timeout: 20000 });

  assertNoConsoleErrors(errors);
}

// ───────────────────────── 03 搜索 ─────────────────────────

async function flowSearch(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  await page.focus('#search');
  await page.type('#search', '显存打满', { delay: 25 });
  await page.waitForSelector('#search-hits:not([hidden]) .hit', { timeout: 15000 });

  const list = await page.evaluate(() => ({
    expanded: document.getElementById('search').getAttribute('aria-expanded'),
    hits: [...document.querySelectorAll('#search-hits .hit')].map((row) => ({
      id: row.dataset.pageId,
      selected: row.getAttribute('aria-selected'),
      title: row.querySelector('.hit-title')?.textContent.trim() || '',
      snippet: row.querySelector('.hit-snippet')?.textContent.trim() || '',
    })),
  }));
  assertEqual(list.expanded, 'true', '搜索框没有展开 aria-expanded');
  assert(list.hits.length >= 1, '搜索没有候选');
  assertEqual(list.hits[0].selected, 'true', '第一项候选没有选中');
  assert(list.hits[0].title && list.hits[0].snippet, '候选项缺少标题或摘要');
  assert(list.hits.some((hit) => hit.id === 'concept/kv-cache-full'), '候选里没有 concept/kv-cache-full');

  const firstId = list.hits[0].id;
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => wikiBrain.detail.isOpen(), { timeout: 15000 });
  await page.waitForFunction((id) => wikiBrain.selectedId === id, { timeout: 15000 }, firstId);

  const picked = await page.evaluate(() => ({
    selected: wikiBrain.selectedId,
    title: document.querySelector('#detail-body .drawer-title')?.textContent.trim() || '',
    query: document.getElementById('search').value,
    panelHidden: document.getElementById('search-hits').hidden,
    activeLabel: document.getElementById('graph').getAttribute('aria-activedescendant')
      || document.activeElement?.tagName || '',
  }));
  assertEqual(picked.selected, firstId, '回车没有选中第一项候选');
  assert(picked.title.length > 0, '选中后详情没有标题');
  assertEqual(picked.query, '', '选中后搜索框没有清空');
  assert(picked.panelHidden, '选中后候选面板没有收起');

  await ctx.shot('real-03-search.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── 04 问答三种结论 ─────────────────────────

async function flowAskVerdicts(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  const nodeNames = await page.evaluate(() => [...document.querySelectorAll('#a11y-node-list button')].length);
  assertEqual(nodeNames, BASELINE.pages, '首屏读屏列表与页数不一致');

  // 假 LLM 是瞬时的：靠 SSE 帧顺序（basis 先于 answer）与 bus 事件顺序验证「依据先亮」。
  const sse = await fetch(`${ctx.server.url}/api/wiki-brain/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify({ question: '显存打满怎么排查', stream: true }),
  });
  assertEqual(sse.status, 200, 'POST /ask（SSE）不是 200');
  const frames = await sse.text();
  const basisAt = frames.indexOf('event: basis');
  const answerAt = frames.indexOf('event: answer');
  assert(basisAt >= 0, 'SSE 里没有 basis 帧');
  assert(answerAt > basisAt, 'basis 帧没有先于 answer 帧');

  await page.evaluate(() => {
    window.__askSeq = [];
    wikiBrain.bus.on('highlight', ({ ids }) => {
      window.__askSeq.push({
        kind: 'highlight',
        ids,
        answerRendered: Boolean(document.querySelector('#ask-log .msg-ai.answer')),
      });
    });
  });

  // ① ok
  await ask(page, '显存打满怎么排查');
  await page.waitForSelector('#ask-log .msg-ai.answer.is-ok .steps li', { timeout: 30000 });
  const seq = await page.evaluate(() => window.__askSeq);
  const firstHighlight = seq.find((item) => item.kind === 'highlight' && item.ids.length > 0);
  assert(firstHighlight, '依据事件没有点亮任何页面');
  assertEqual(firstHighlight.answerRendered, false, '依据到达时答案卡片已经渲染（依据没有先亮）');
  const earlyBasis = await page.evaluate(() => ({
    basisTitle: document.querySelector('#ask-log .msg-ai .basis-title')?.textContent || '',
    lit: [...wikiBrain.state.lit],
  }));
  assertMatch(earlyBasis.basisTitle, /依据（\d+）/, '依据列表标题不对');
  assert(earlyBasis.lit.length >= 1, '答案到达后依据没有保持点亮');
  const ok = await page.evaluate(() => {
    const card = document.querySelector('#ask-log .msg-ai.answer');
    return {
      steps: card.querySelectorAll('.steps li').length,
      cites: card.querySelectorAll('.cite').length,
      tokens: card.querySelector('.tokens')?.textContent || '',
      basisRows: card.querySelectorAll('.basis-item').length,
      basisIds: [...card.querySelectorAll('.basis-item')].map((row) => row.dataset.pageId),
      lit: [...wikiBrain.state.lit],
      inputDisabled: document.getElementById('ask-input').disabled,
    };
  });
  assert(ok.steps >= 2, '答案步骤太少：' + ok.steps);
  assert(ok.cites >= 1, '答案里没有引用 chip');
  assert(/tokens/i.test(ok.tokens) && /\d/.test(ok.tokens), '没有显示 token 用量');
  assert(ok.basisRows >= 1, '答案下方没有依据列表');
  assert(ok.lit.length >= 1, '答案到达后依据没有保持点亮');
  assertEqual(ok.inputDisabled, false, '问答结束后输入框仍然禁用');
  assert(ok.basisIds.includes('concept/kv-cache-full'), '依据里没有 concept/kv-cache-full：' + ok.basisIds.join(','));

  const citeId = await page.evaluate(() => {
    const chip = document.querySelector('#ask-log .msg-ai .cite');
    const id = chip?.dataset.cite || null;
    chip?.click();
    return id;
  });
  assert(citeId, '引用 chip 没有页面 ID');
  await page.waitForFunction((id) => wikiBrain.detail.isOpen() && wikiBrain.detail.current()?.id === id, { timeout: 15000 }, citeId);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => wikiBrain.detail.isOpen() === false, { timeout: 20000 });
  await ctx.shot('real-04-ask-ok.png');

  // ② insufficient
  await ask(page, '配额上限不足怎么办');
  await page.waitForSelector('#ask-log .msg-ai.answer.is-insufficient', { timeout: 30000 });
  const insufficient = await page.evaluate(() => {
    const card = document.querySelector('#ask-log .msg-ai.answer.is-insufficient');
    return {
      verdict: card.querySelector('.verdict')?.textContent || '',
      missing: [...card.querySelectorAll('.suggest li')].map((item) => item.textContent.trim()),
      steps: card.querySelectorAll('.steps li').length,
      lit: [...wikiBrain.state.lit],
      dimmed: wikiBrain.graph.dimmedCount(),
    };
  });
  assert(insufficient.verdict.includes('资料不足'), '拒答卡片标题不对：' + insufficient.verdict);
  assert(insufficient.missing.length >= 1, '拒答卡片没有列出缺什么资料');
  assertEqual(insufficient.steps, 0, '拒答时不应给出步骤');
  assertEqual(insufficient.lit.length, 0, '拒答时星图上仍有被点亮的页面');
  assertEqual(insufficient.dimmed, 0, '拒答时星图被压暗了');
  await ctx.shot('real-04-ask-insufficient.png');

  // ③ conflict
  await ask(page, 'Runner 复位后未自检直接恢复流量，有矛盾吗？');
  await page.waitForSelector('#ask-log .msg-ai.answer.is-conflict .conflict-compare', { timeout: 30000 });
  const conflict = await page.evaluate(() => {
    const card = document.querySelectorAll('#ask-log .msg-ai.answer.is-conflict');
    const last = card[card.length - 1];
    const pair = last.querySelector('.conflict-pair');
    return {
      verdict: last.querySelector('.verdict')?.textContent || '',
      pairs: last.querySelectorAll('.conflict-pair').length,
      topic: pair?.querySelector('.card-title')?.textContent.trim() || '',
      pages: [...(pair?.querySelectorAll('.card-page') || [])].map((item) => item.dataset.pageId),
      quotes: [...(pair?.querySelectorAll('.card-quote') || [])].map((item) => item.textContent.trim()),
      marked: [...last.querySelectorAll('.basis-item.is-conflict')].map((row) => row.dataset.pageId),
    };
  });
  assert(conflict.verdict.includes('矛盾'), '矛盾卡片标题不对：' + conflict.verdict);
  assertEqual(conflict.pairs, 1, '矛盾对比条数不是 1');
  assert(conflict.topic.length > 0, '矛盾卡片没有主题');
  assertEqual(conflict.pages.length, 2, '矛盾卡片没有两侧页面');
  assert(conflict.pages.includes('procedure/sop-batch'), '矛盾卡片缺 sop-batch：' + conflict.pages.join(','));
  assert(conflict.pages.includes('case/incident-2026-0412'), '矛盾卡片缺 incident-2026-0412：' + conflict.pages.join(','));
  assert(conflict.quotes.length === 2 && conflict.quotes.every((text) => text.length > 0), '矛盾卡片没有两边原话');
  assert(conflict.marked.length >= 2, '依据列表里没有把矛盾两侧标红');
  await ctx.shot('real-04-ask-conflict.png');

  assertNoConsoleErrors(errors);
}

// ───────────────────────── 05 复核闭环 + 导入 + 历史回滚 ─────────────────────────

async function flowReviewLoop(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  // ① 标记已复核：黄 → 绿
  const VERIFIED = 'concept/kv-cache-full';
  await openDetail(page, VERIFIED);
  const before = await page.evaluate((id) => ({
    lamp: wikiBrain.state.nodesById.get(id)?.lamp,
    disabled: document.querySelector('#page-actions [data-act="verify"]')?.disabled ?? null,
  }), VERIFIED);
  assertEqual(before.lamp, 'yellow', 'kv-cache-full 初始不是黄灯');
  assertEqual(before.disabled, false, '待复核页的复核按钮被禁用');

  await page.click('#page-actions [data-act="verify"]');
  await page.waitForSelector('#page-actions .action-panel [data-field="reviewer"]', { timeout: 10000 });
  await page.type('#page-actions [data-field="reviewer"]', '评审员', { delay: 10 });
  await page.click('#page-actions [data-confirm="verify"]');
  await waitToast(page, '已复核');
  await page.waitForFunction((id) => wikiBrain.state.nodesById.get(id)?.lamp === 'green', { timeout: 20000 }, VERIFIED);
  await page.waitForFunction(
    () =>
      Boolean(document.querySelector('#detail-body .trust .lamp.lamp-green')) &&
      /human:评审员/.test(document.querySelector('#page-actions [data-act="verify"]')?.textContent || ''),
    { timeout: 20000 },
  );
  const after = await page.evaluate((id) => ({
    lamp: wikiBrain.state.nodesById.get(id)?.lamp,
    detailLamp: document.querySelector('#detail-body .trust .lamp')?.className || '',
    button: document.querySelector('#page-actions [data-act="verify"]')?.textContent || '',
    verified: wikiBrain.detail.current()?.page?.verified?.length ?? 0,
    reviewer: window.localStorage.getItem('wiki-brain:reviewer'),
  }), VERIFIED);
  assertEqual(after.lamp, 'green', '复核后节点没有变绿');
  assert(after.detailLamp.includes('lamp-green'), '复核后详情信号灯没有变绿');
  assert(after.button.includes('human:评审员'), '复核按钮没有显示 human:评审员');
  assert(after.verified >= 1, '页面 verified 里没有复核记录');
  assertEqual(after.reviewer, '评审员', '复核人姓名没有存进 localStorage');

  await closeSidePanel(page);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => wikiBrain.detail.isOpen() === false, { timeout: 20000 });

  // ② 资料面板：点行看原文 → 勾选后批量预览 → 批量写入
  const RAW = 'raw/案例-2026-0901.md';
  await openPanel(page, 'import');
  await page.waitForSelector('#import-mount .raw-item', { timeout: 20000 });
  const rawItem = await page.evaluate((target) => {
    const row = document.querySelector(`#import-mount .raw-item[data-path="${target}"]`);
    return row ? { badge: row.querySelector('.raw-badge')?.textContent.trim() || '', meta: row.querySelector('.raw-meta')?.textContent.trim() || '' } : null;
  }, RAW);
  assert(rawItem, '资料面板里没有 ' + RAW);
  assert(rawItem.badge.includes('待编译'), '新案例不应标成已编译：' + rawItem.badge);
  assertMatch(rawItem.meta, /^\d+(\.\d+)? (B|KB|MB) · \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, 'raw 行的大小/时间格式不对');

  // 点文件行本身 = 在 #doc-viewer 读这份资料的原文（本轮改造：不再出单份计划框）。
  await page.click(`#import-mount .raw-pick[data-path="${RAW}"]`);
  await page.waitForSelector('#doc-viewer:not([hidden])', { timeout: 20000 });
  await page.waitForFunction(
    () => (document.querySelector('#doc-viewer .docview-body')?.textContent || '').trim().length > 20,
    { timeout: 20000 },
  );
  const rawDoc = await page.evaluate(() => ({
    title: document.querySelector('#doc-viewer .docview-title')?.textContent.trim() || '',
    body: document.querySelector('#doc-viewer .docview-body')?.textContent || '',
    drawerOpen: wikiBrain.detail.isOpen(),
    planBoxes: document.querySelectorAll('#import-mount .plan-box').length,
  }));
  assert(rawDoc.title.includes('案例-2026-0901'), '文档面板标题不对：' + rawDoc.title);
  assert(/缓存命中率/.test(rawDoc.body), '文档面板没有显示案例原文：' + rawDoc.body.slice(0, 80));
  assertEqual(rawDoc.drawerOpen, false, '看资料原文不该弹详情抽屉');
  assertEqual(rawDoc.planBoxes, 0, '点文件行不该再产生单份计划框');
  await page.click('#doc-viewer .docview-close');
  await page.waitForFunction(() => document.getElementById('doc-viewer')?.hidden === true, { timeout: 10000 });

  // 勾选这份资料 → 批量预览（只出计划，不写入）。
  await page.click(`#import-mount .raw-check[data-path="${RAW}"]`);
  await page.waitForFunction(
    (target) => document.querySelector(target)?.checked === true,
    { timeout: 10000 },
    `#import-mount .raw-check[data-path="${RAW}"]`,
  );
  const pickedCount = await page.evaluate(() => document.querySelector('#import-mount [data-batch-count]')?.textContent.trim() || '');
  assertEqual(pickedCount, '已选 1 份', '批量勾选计数不对：' + pickedCount);

  await page.click('#import-mount [data-act="batch-preview"]');
  await page.waitForFunction(
    () => {
      const box = document.querySelector('#import-mount .batch-box');
      if (!box || box.hidden) return false;
      const summary = box.querySelector('.result-summary')?.textContent.trim() || '';
      return /^计划 1 份/.test(summary) && box.querySelectorAll('.batch-row').length === 1;
    },
    { timeout: 60000 },
  );

  const plan = await page.evaluate(() => {
    const box = document.querySelector('#import-mount .batch-box');
    const row = box.querySelector('.batch-row');
    return {
      summary: box.querySelector('.result-summary')?.textContent.trim() || '',
      note: box.querySelector('.plan-note')?.textContent.trim() || '',
      rowPath: row?.dataset.path || '',
      rowNote: row?.querySelector('.batch-note')?.textContent.trim() || '',
      pages: row?.querySelector('.batch-pages')?.textContent.trim() || '',
      isError: row?.classList.contains('is-error') ?? true,
    };
  });
  assertMatch(plan.summary, /^计划 1 份 · 成功 1 份 · 新建 1 页 \/ 更新 1 页 \/ 矛盾 1 处$/, '批量预览摘要不对：' + plan.summary);
  assert(/尚未写入|没有写入/.test(plan.note), '预览没有说明尚未写入：' + plan.note);
  assertEqual(plan.rowPath, RAW, '批量预览行里的文件不对：' + plan.rowPath);
  assertEqual(plan.isError, false, '批量预览行被标成失败：' + plan.rowNote);
  assertMatch(plan.rowNote, /新建 1 \/ 更新 1 \/ 矛盾 1/, '批量预览行计数不对：' + plan.rowNote);
  assertMatch(plan.pages, /case\/incident-2026-0901/, '预览没有列出将新建的页面：' + plan.pages);
  assertMatch(plan.pages, /procedure\/sop-latency/, '预览没有列出将更新的页面：' + plan.pages);

  const nodesBefore = await page.evaluate(() => wikiBrain.nodes.length);
  // 批量写入的进度文案一闪而过，用 MutationObserver 记下来。
  await page.evaluate(() => {
    window.__ingestProgress = [];
    const mount = document.getElementById('import-mount');
    new MutationObserver(() => {
      const text = mount.querySelector('.progress-text')?.textContent?.trim() || '';
      if (text) window.__ingestProgress.push(text);
    }).observe(mount, { subtree: true, childList: true, characterData: true });
  });
  await page.click('#import-mount [data-act="batch-write"]');
  await page.waitForFunction(
    () => {
      const box = document.querySelector('#import-mount .batch-box');
      return /^写入 1 份/.test(box?.querySelector('.result-summary')?.textContent.trim() || '');
    },
    { timeout: 120000 },
  );
  await page.waitForFunction((count) => wikiBrain.nodes.length === count + 1, { timeout: 60000 }, nodesBefore);
  await page.waitForFunction(
    (target) => document.querySelector(`#import-mount .raw-item[data-path="${target}"] .raw-badge`)?.dataset.ingested === 'true',
    { timeout: 30000 },
    RAW,
  );
  const result = await page.evaluate((target) => ({
    progress: window.__ingestProgress.slice(),
    summary: document.querySelector('#import-mount .batch-box .result-summary')?.textContent.trim() || '',
    errorRows: document.querySelectorAll('#import-mount .batch-box .batch-row.is-error').length,
    nodes: wikiBrain.nodes.length,
    added: wikiBrain.state.nodesById.has('case/incident-2026-0901'),
    badge: document.querySelector(`#import-mount .raw-item[data-path="${target}"] .raw-badge`)?.textContent.trim() || '',
  }), RAW);
  assert(
    result.progress.some((text) => /写入 1\/1：案例-2026-0901\.md/.test(text)),
    '批量写入时没有显示进度：' + JSON.stringify(result.progress),
  );
  assertMatch(result.summary, /^写入 1 份 · 成功 1 份 · 新建 1 页 \/ 更新 1 页 \/ 矛盾 1 处$/, '写入结果摘要不对：' + result.summary);
  assertEqual(result.errorRows, 0, '写入结果里有失败行');
  assertEqual(result.nodes, BASELINE.pages + 1, '写入后星图节点数不是 119');
  assert(result.added, '新页 case/incident-2026-0901 没有出现在星图');
  assertEqual(result.badge, '已编译', '写入后文件没有标成「已编译」：' + result.badge);
  await ctx.shot('real-05-ingest-result.png');

  // ③ 落盘一致性：scanBundle / log.md / manifest
  const bundle = await scanBundle(ctx.server.kbRoot);
  assertEqual(bundle.pages.length, BASELINE.pages + 1, 'scanBundle 页数不是 119');
  assertEqual(bundle.problems.filter((item) => item.code === 'index-drift').length, 0, 'index.md 与页面清单不一致（index-drift）');
  const log = await ctx.server.readKbFile('log.md');
  assertMatch(log, /\*\*Ingest\*\*.*案例-2026-0901\.md/, 'log.md 里没有本次 Ingest 条目');
  const manifest = JSON.parse(await ctx.server.readKbFile('.wiki-brain/manifest.json'));
  assert(manifest.files && manifest.files[RAW], 'manifest 里没有 ' + RAW + ' 的记录');
  assert(Array.isArray(manifest.files[RAW].pages) && manifest.files[RAW].pages.length === 2, 'manifest 记录的页面数不是 2');

  const sop = await ctx.server.kb.page('procedure/sop-latency');
  const created = await ctx.server.kb.page('case/incident-2026-0901');
  assert(sop && created, '导入后读不到两侧页面');
  assertEqual(sop.conflicts.length, 1, 'sop-latency 没有冲突标记');
  assertEqual(created.conflicts.length, 1, '新页没有冲突标记');
  assertEqual(sop.conflicts[0].with.replace(/^\//, ''), 'case/incident-2026-0901.md', 'sop-latency 冲突对象不对');
  assertEqual(created.conflicts[0].with.replace(/^\//, ''), 'procedure/sop-latency.md', '新页冲突对象不对');
  // 落盘后的矛盾 topic / 两边主张都要在（预览里已按页面列过，这里核对真实写入的内容）。
  assertMatch(sop.conflicts[0].topic, /缓存命中率/, '落盘后的矛盾 topic 不对：' + sop.conflicts[0].topic);
  assert(sop.conflicts[0].claim.length > 0 && sop.conflicts[0].theirs.length > 0, '落盘后的矛盾缺少两边主张');
  assertEqual(created.conflicts[0].topic, sop.conflicts[0].topic, '两侧记录的矛盾 topic 不一致');

  // ④ 被更新的原「已复核」页：复核失效
  await closeSidePanel(page);
  await openDetail(page, 'procedure/sop-latency');
  const updated = await page.evaluate(() => ({
    lamp: wikiBrain.state.nodesById.get('procedure/sop-latency')?.lamp,
    tier: wikiBrain.state.nodesById.get('procedure/sop-latency')?.tier,
    label: document.querySelector('#detail-body .trust-label')?.textContent || '',
    verified: wikiBrain.detail.current()?.page?.verified?.length ?? -1,
    historyCount: wikiBrain.detail.current()?.page?.historyCount,
    body: document.querySelector('#detail-body .md-body')?.textContent || '',
  }));
  assertEqual(updated.lamp, 'red', 'sop-latency 更新后有冲突，应显示红灯');
  assert(updated.label.includes('有矛盾'), 'sop-latency 的信任文案不是「有矛盾」：' + updated.label);
  // 复核记录必须保留（不能因为更新页就被删掉）。这一页同时带冲突，信号灯与文案被「有矛盾」占住，
  // 所以「复核已失效」要靠层级看：记录还在（verified ≥ 1），但本次 generated.at 晚于 verified.at
  // → computeTrust 的 humanValid 为假 → tier 必须是 unverified，而不是 human-reviewed。
  assert(updated.verified >= 1, '更新后的页面丢了 verified 记录：' + updated.verified);
  assertEqual(updated.tier, 'unverified', '复核记录在，但层级仍是 human-reviewed（没有判成复核失效）');
  assert(updated.historyCount >= 1, 'sop-latency 没有历史版本：' + updated.historyCount);
  assert(!updated.body.includes('核对缓存命中率'), '更新后的正文没有换成新内容');

  // ⑤ 历史 → diff → 回滚
  await page.click('#page-actions [data-act="history"]');
  await page.waitForSelector('#detail-body .history-panel', { timeout: 15000 });
  const versions = await page.evaluate(() => ({
    count: document.querySelectorAll('#detail-body .history-version').length,
    current: document.querySelectorAll('#detail-body .history-version.is-current').length,
  }));
  assert(versions.count >= 1, '历史版本数为 0');
  assertEqual(versions.current, 0, '刚被覆盖的旧版本不应标成当前版本');

  const picked = await page.evaluate(() => {
    const button = document.querySelector('#detail-body .history-version');
    const at = button?.dataset.at || null;
    button?.click();
    return at;
  });
  assert(picked, '找不到可选的历史版本');
  await page.waitForSelector('#detail-body .diff-row', { timeout: 15000 });
  const diff = await page.evaluate(() => ({
    removed: document.querySelectorAll('#detail-body .diff-row.is-del').length,
    added: document.querySelectorAll('#detail-body .diff-row.is-add').length,
    stat: document.querySelector('#detail-body .diff-stat')?.textContent || '',
    rollback: Boolean(document.querySelector('#detail-body [data-rollback]')),
  }));
  assert(diff.removed >= 1, 'diff 里没有删除行');
  assert(diff.added >= 1, 'diff 里没有新增行');
  assertMatch(diff.stat, /删 \d+ 行 \/ 增 \d+ 行/, 'diff 统计文案不对');
  assert(diff.rollback, 'diff 下面没有「回滚到此版本」按钮');
  await ctx.shot('real-05-history-diff.png');

  await page.click('#detail-body [data-rollback]');
  await page.waitForSelector('#detail-body [data-confirm="rollback"]', { timeout: 10000 });
  await page.click('#detail-body [data-confirm="rollback"]');
  await waitToast(page, '已回滚');
  await page.waitForFunction(
    () => (document.querySelector('#detail-body .md-body')?.textContent || '').includes('核对缓存命中率'),
    { timeout: 25000 },
  );
  await page.waitForFunction(
    () => wikiBrain.state.nodesById.get('procedure/sop-latency')?.lamp === 'green',
    { timeout: 25000 },
  );
  const rolled = await page.evaluate(() => ({
    lamp: wikiBrain.state.nodesById.get('procedure/sop-latency')?.lamp,
    verified: wikiBrain.detail.current()?.page?.verified?.length ?? 0,
    label: document.querySelector('#detail-body .trust-label')?.textContent || '',
    historyCount: wikiBrain.detail.current()?.page?.historyCount,
  }));
  assertEqual(rolled.lamp, 'green', '回滚后信号灯没有回到绿');
  assert(rolled.verified >= 1, '回滚后复核记录没有恢复');
  assert(rolled.label.includes('已复核'), '回滚后信任文案不是「已复核」：' + rolled.label);
  assert(rolled.historyCount >= 2, '回滚本身没有进历史');
  await ctx.shot('real-05-rollback.png');

  assertNoConsoleErrors(errors);
}

// ───────────────────────── 06 待确认队列 ─────────────────────────

async function flowReviewQueue(ctx) {
  // 独立运行（--only=06）时先补齐导入；全量运行时流程 05 已经写过，这里会 skipped。
  if (!(await ctx.server.kb.page('case/incident-2026-0901'))) {
    const ingested = await ctx.server.callRoute('/ingest', {
      method: 'POST',
      body: { path: 'raw/案例-2026-0901.md', stream: false },
    });
    assertEqual(ingested.status, 200, '流程 06 前置导入失败：' + ingested.text.slice(0, 200));
  }
  const { page, errors } = await ctx.open();
  await waitReady(page);
  await openPanel(page, 'review');
  await page.waitForSelector('#review-mount .review-group .finding-item', { timeout: 30000 });

  const info = await page.evaluate(() => {
    const summaryText = document.querySelector('#review-mount [data-summary]')?.textContent.trim() || '';
    const groups = {};
    for (const level of ['todo', 'error', 'hint']) {
      const group = document.querySelector(`#review-mount .review-group[data-level="${level}"]`);
      const items = [...(group?.querySelectorAll('.finding-item') || [])];
      groups[level] = {
        count: Number(group?.querySelector('.group-count')?.textContent.trim() || -1),
        items: items.length,
        keys: items.map((item) => item.dataset.key),
      };
    }
    const conflicts = [...document.querySelectorAll('#review-mount .finding-item[data-check="conflict"]')].map((row) => ({
      id: row.dataset.id,
      key: row.dataset.key,
      actions: [...row.querySelectorAll('.finding-actions [data-act]')].map((button) => button.dataset.act),
    }));
    const known = [...document.querySelectorAll('#review-mount .finding-item[data-check="index-drift"]')].map((row) => row.dataset.id);
    return { summaryText, groups, conflicts, indexDrift: known };
  });

  assertMatch(info.summaryText, /待办 \d+ · 错误 \d+ · 提示 \d+/, '顶部没有 summary 计数');
  const numbers = info.summaryText.match(/\d+/g).map(Number);
  assertEqual(info.groups.todo.items, numbers[0], '待办组条数与 summary 不一致');
  assertEqual(info.groups.error.items, numbers[1], '错误组条数与 summary 不一致');
  assertEqual(info.groups.hint.items, numbers[2], '提示组条数与 summary 不一致');
  assertEqual(info.groups.todo.count, info.groups.todo.items, '待办组标题计数不对');
  assert(info.groups.todo.items >= 1 && info.groups.hint.items >= 1, '待办/提示组为空');
  assert(info.conflicts.some((row) => row.id === 'case/incident-2026-0901'), '待确认队列里没有新页的冲突条目');
  // 「查看内容」按钮已删除（改点整行），行内只剩复核 / 查看矛盾 / 忽略。
  const conflictRow = info.conflicts.find((item) => item.id === 'case/incident-2026-0901');
  for (const action of ['review', 'ignore', 'show-conflict']) {
    assert(conflictRow.actions.includes(action), '冲突条目缺少操作：' + action);
  }
  assert(!conflictRow.actions.includes('preview'), '「查看内容」按钮应已删除（改点整行）：' + JSON.stringify(conflictRow.actions));
  // ingest 自愈重写 index.md 后，内存快照里也不应再带 index-drift → /lint 的错误组必须为空。
  assertEqual(info.groups.error.items, 0, '错误组不为空（index.md 已由 reindex 自愈，不应再报 index-drift）');
  assertEqual(info.indexDrift.length, 0, '待确认队列里出现了 index-drift 假 error');

  await ctx.shot('real-06-review-queue.png');

  // 查看内容：点整行（标题）在 #doc-viewer 里看正文（不弹详情抽屉、不再就地展开）
  const conflictKey = info.conflicts.find((item) => item.id === 'case/incident-2026-0901').key;
  await page.click(`#review-mount .finding-item[data-key="${conflictKey}"] .finding-title`);
  await page.waitForSelector('#doc-viewer:not([hidden])', { timeout: 20000 });
  await page.waitForFunction(
    () => (document.querySelector('#doc-viewer .preview-body')?.textContent || '').trim().length > 0,
    { timeout: 20000 },
  );
  const previewed = await page.evaluate((key) => ({
    lamp: wikiBrain.state.nodesById.get('case/incident-2026-0901')?.lamp,
    title: document.querySelector('#doc-viewer .docview-title')?.textContent.trim() || '',
    bodyLen: (document.querySelector('#doc-viewer .docview-body')?.textContent || '').trim().length,
    drawerOpen: wikiBrain.detail.isOpen(),
    verifyHere: Boolean(document.querySelector('#doc-viewer [data-act="verify-here"]')),
    openDetail: Boolean(document.querySelector('#doc-viewer [data-act="open-detail"]')),
    inline: document.querySelectorAll('#review-mount .review-preview').length,
    viewing: document.querySelector(`#review-mount .finding-item[data-key="${key}"]`)?.classList.contains('is-viewing') ?? false,
  }), conflictKey);
  assertEqual(previewed.lamp, 'red', '新页在星图上不是红灯');
  assert(previewed.title.length > 0, '文档面板没有标题');
  assert(previewed.bodyLen > 20, '文档面板没有正文：' + previewed.bodyLen);
  assertEqual(previewed.drawerOpen, false, '点行看内容不该弹详情抽屉');
  assert(previewed.verifyHere && previewed.openDetail, '#doc-viewer 里缺少「标记已复核 / 在详情里打开」');
  assertEqual(previewed.inline, 0, '待确认面板里仍留着就地预览容器');
  assert(previewed.viewing, '正在查看的待办条目没有 .is-viewing');
  await page.click('#doc-viewer .docview-close');
  await page.waitForFunction(() => document.getElementById('doc-viewer')?.hidden === true, { timeout: 10000 });

  // 忽略：消失，刷新后仍隐藏
  await openPanel(page, 'review');
  await page.waitForSelector('#review-mount .review-group .finding-item', { timeout: 30000 });
  const ignoredKey = await page.evaluate(() => document.querySelector('#review-mount .finding-item.is-todo')?.dataset.key || '');
  assert(ignoredKey, '没有可忽略的待办条目');
  // 预览可能把列表挤到下面，直接用 DOM 点击（不受可见区域影响）。
  await page.evaluate(
    (key) => document.querySelector(`#review-mount .finding-item[data-key="${key}"] [data-act="ignore"]`)?.click(),
    ignoredKey,
  );
  await page.waitForFunction((key) => !document.querySelector(`#review-mount .finding-item[data-key="${key}"]`), { timeout: 10000 }, ignoredKey);
  const restoreBar = await page.evaluate(() => ({
    hidden: document.querySelector('#review-mount .review-restore')?.hidden,
    text: document.querySelector('#review-mount [data-act="restore-ignored"]')?.textContent.trim() || '',
  }));
  assertEqual(restoreBar.hidden, false, '忽略后没有出现「恢复已忽略」');
  assertMatch(restoreBar.text, /恢复已忽略（1）/, '「恢复已忽略」计数不对');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady(page);
  await openPanel(page, 'review');
  await page.waitForSelector('#review-mount .review-group .finding-item', { timeout: 30000 });
  const stillHidden = await page.evaluate((key) => !document.querySelector(`#review-mount .finding-item[data-key="${key}"]`), ignoredKey);
  assert(stillHidden, '刷新后被忽略的条目又出现了');

  // 深度检查：1 条建议，没有一键写入
  await page.click('#review-mount [data-act="deep"]');
  await page.waitForSelector('#review-mount .deep-suggestions:not([hidden]) .deep-item', { timeout: 40000 });
  const deep = await page.evaluate(() => ({
    items: [...document.querySelectorAll('#review-mount .deep-item')].map((row) => ({
      kind: row.dataset.kind,
      label: row.querySelector('.deep-kind')?.textContent.trim() || '',
      topic: row.querySelector('.deep-topic')?.textContent.trim() || '',
      pages: [...row.querySelectorAll('.deep-pages .chip')].map((chip) => chip.dataset.pageId),
      detail: row.querySelector('.deep-detail')?.textContent.trim() || '',
    })),
    note: document.querySelector('#review-mount .deep-note')?.textContent.trim() || '',
    applyButtons: document.querySelectorAll('#review-mount [data-act="apply"], #review-mount [data-act="write-suggestion"]').length,
    writeTextButtons: [...document.querySelectorAll('#review-mount button')].filter((button) => /一键写入|写入页面/.test(button.textContent || '')).length,
  }));
  assertEqual(deep.items.length, 1, '深度检查建议数不是 1：' + deep.items.length);
  assert(deep.items[0].label.length > 0 && deep.items[0].topic.length > 0, '建议缺类型标签或主题');
  assert(deep.items[0].pages.length >= 1, '建议没有列出涉及页面');
  assert(deep.items[0].detail.length > 0, '建议缺少 detail');
  assert(/建议/.test(deep.note) && /人工确认/.test(deep.note), '没有标注「建议，需人工确认」');
  assertEqual(deep.applyButtons, 0, '深度检查里出现了「一键写入」按钮');
  assertEqual(deep.writeTextButtons, 0, '深度检查里出现了写入建议的按钮');
  await ctx.shot('real-06-review-deep.png');

  assertNoConsoleErrors(errors);
}

// ───────────────────────── 07 生命周期 ─────────────────────────

async function flowLifecycle(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  // 退役：节点标灰
  const RETIRE = 'concept/infer-regen';
  await openDetail(page, RETIRE);
  await page.click('#page-actions [data-act="retire"]');
  await page.waitForSelector('#page-actions .action-panel [data-field="supersededBy"]', { timeout: 10000 });
  await page.type('#page-actions [data-field="supersededBy"]', 'concept/kv-cache-full', { delay: 8 });
  await page.click('#page-actions [data-confirm="retire"]');
  await waitToast(page, '已退役');
  await page.waitForFunction((id) => wikiBrain.state.nodesById.get(id)?.status === 'deprecated', { timeout: 25000 }, RETIRE);
  await page.waitForFunction(
    (id) => {
      const node = wikiBrain.graph.nodes.find((item) => item.id === id);
      return wikiBrain.graphView.nodeColorHex(id) === '556273';
    },
    { timeout: 15000 },
    RETIRE,
  );
  const retired = await page.evaluate((id) => ({
    status: wikiBrain.state.nodesById.get(id)?.status,
    color: wikiBrain.graphView.nodeColorHex(id),
    verifyDisabled: document.querySelector('#page-actions [data-act="verify"]')?.disabled ?? null,
  }), RETIRE);
  assertEqual(retired.status, 'deprecated', '退役后状态不是 deprecated');
  assertEqual(retired.color, '556273', '退役后节点没有标灰');
  assertEqual(retired.verifyDisabled, true, '退役后复核按钮仍可点');
  await ctx.shot('real-07-retire.png');

  // 删除：节点消失；回收站里恢复
  const REMOVE = 'case/incident-2026-0205';
  const before = await page.evaluate(() => wikiBrain.nodes.length);
  await openDetail(page, REMOVE);
  await page.click('#page-actions [data-act="delete"]');
  await page.waitForSelector('#page-actions [data-confirm="delete"]', { timeout: 10000 });
  await page.click('#page-actions [data-confirm="delete"]');
  await waitToast(page, '已移入回收站');
  await page.waitForFunction((id) => wikiBrain.nodes.every((node) => node.id !== id), { timeout: 25000 }, REMOVE);
  const removed = await page.evaluate((id) => ({
    open: wikiBrain.detail.isOpen(),
    count: wikiBrain.nodes.length,
    hasNode: wikiBrain.state.nodesById.has(id),
  }), REMOVE);
  assertEqual(removed.open, false, '删除后详情抽屉没有关闭');
  assertEqual(removed.count, before - 1, '删除后节点数没有减少');
  assertEqual(removed.hasNode, false, '删除后 state 里仍有这一页');
  await ctx.shot('real-07-delete.png');

  await closeSidePanel(page);
  await openPanel(page, 'settings');
  await page.waitForSelector('#settings-mount .trash-item', { timeout: 20000 });
  const trash = await page.evaluate(() => [...document.querySelectorAll('#settings-mount .trash-item')].map((row) => ({
    id: row.dataset.id,
    at: row.querySelector('.trash-at')?.textContent.trim() || '',
  })));
  const trashRow = trash.find((row) => row.id === REMOVE);
  assert(trashRow, '回收站里没有 ' + REMOVE);
  // 已知缺陷：/trash 的 at 是 history 的紧凑格式（20261209T130335321Z），
  // 前端 util.formatAt 用 `new Date(value)` 解析不了，直接把原始串显示出来。
  // 这里只断言有「删除于」行，不把缺陷固化成「必须是人读格式」。
  assertMatch(trashRow.at, /^删除于 /, '回收站没有删除时间');

  await page.click(`#settings-mount .trash-item[data-id="${REMOVE}"] [data-act="restore"]`);
  await waitToast(page, '已恢复');
  await page.waitForFunction((id) => wikiBrain.state.nodesById.has(id), { timeout: 25000 }, REMOVE);
  await page.waitForFunction(() => document.querySelectorAll('#settings-mount .trash-item').length === 0, { timeout: 20000 });
  const restored = await page.evaluate((id) => ({
    count: wikiBrain.nodes.length,
    hasNode: wikiBrain.state.nodesById.has(id),
  }), REMOVE);
  assert(restored.hasNode, '恢复后页面没有回到星图');
  assertEqual(restored.count, before, '恢复后节点数没有回到删除前');
  await ctx.shot('real-07-restore.png');

  assertNoConsoleErrors(errors);
}

// ───────────────────────── 08 正文清洗（真栈 XSS） ─────────────────────────

const XSS_PAGE = `---
type: Concept
title: 渲染安全测试页（真栈）
description: 真栈 e2e 的正文清洗测试页。
tags:
  - 安全
status: stable
---

# 渲染安全测试页（真栈）

正常文字应当保留。

<script>window.__pwned = 1</script>

<img src="x" onerror="window.__pwned = 1">

[点我不会执行](javascript:alert(1))

[正常链接](../concept/kv-cache-full.md)
`;

async function flowSanitize(ctx) {
  const { page, errors, dialogs } = await ctx.open();
  await waitReady(page);

  const target = path.join(ctx.server.kbRoot, 'concept', 'xss-demo.md');
  await fs.writeFile(target, XSS_PAGE, 'utf8');

  // watcher 自动重建（最多 5s）；UI 没有推送，等图数据里出现这一页后重新载入一次。
  await waitServer(ctx.server, async (server) => {
    const graph = await server.kb.graph();
    return graph?.nodes?.some((node) => node.id === 'concept/xss-demo');
  }, { timeout: 5000 });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady(page);
  const count = await page.evaluate(() => wikiBrain.nodes.length);
  const scanned = await scanBundle(ctx.server.kbRoot);
  assertEqual(count, scanned.pages.length, 'watcher 重建后星图节点数与磁盘页数不一致');
  assert(scanned.pages.some((item) => item.id === 'concept/xss-demo'), '磁盘上没有被写入的测试页');
  assert(count >= BASELINE.pages + 1, '测试页没有让节点数增加：' + count);

  assertEqual(await page.evaluate(() => window.__pwned), undefined, 'script 被执行了（window.__pwned 被赋值）');
  await page.evaluate(() => wikiBrain.openPage('concept/xss-demo'));
  await page.waitForFunction(
    () => wikiBrain.detail.isOpen() && (document.querySelector('#detail-body .drawer-title')?.textContent || '').includes('渲染安全测试页'),
    { timeout: 20000 },
  );
  await settleCamera(page);

  const result = await page.evaluate(() => {
    const body = document.getElementById('detail-body');
    const all = [...body.querySelectorAll('*')];
    const paragraphs = [...body.querySelectorAll('.md-body p')].map((item) => item.innerHTML).join('\n');
    const anchors = [...body.querySelectorAll('a')];
    return {
      pwned: window.__pwned,
      scripts: body.querySelectorAll('script').length,
      iframes: body.querySelectorAll('iframe').length,
      dangerousAttr: all.filter((element) =>
        [...element.attributes].some((attr) => /^on/i.test(attr.name) || /^javascript:/i.test(attr.value)),
      ).length,
      jsLinks: anchors.filter((anchor) => /^javascript:/i.test(anchor.getAttribute('href') || '')).length,
      removedMarkers: body.querySelectorAll('.link-removed').length,
      stillText: (body.textContent || '').includes('正常文字应当保留'),
      leaked: /window\.__pwned|<script|onerror=/i.test(body.textContent || ''),
      leakedHtml: /onerror|javascript:/i.test(paragraphs),
      safeLink: (() => {
        const anchor = anchors.find((item) => item.dataset.pageId);
        return anchor ? { id: anchor.dataset.pageId, href: anchor.getAttribute('href') } : null;
      })(),
      trigger: (() => {
        const anchor = anchors.find((item) => (item.textContent || '').includes('点我不会执行'));
        return anchor ? { href: anchor.getAttribute('href'), cls: anchor.className } : null;
      })(),
      blocks: body.querySelectorAll('.md-body > *').length,
    };
  });

  assertEqual(result.pwned, undefined, 'window.__pwned 被赋值了');
  assertEqual(dialogs.length, 0, '出现了 alert 弹窗：' + dialogs.join(' / '));
  assertEqual(result.scripts, 0, '正文里出现了 <script> 节点');
  assertEqual(result.iframes, 0, '正文里出现了 <iframe> 节点');
  assertEqual(result.dangerousAttr, 0, '正文里还有 on* / javascript: 属性');
  assertEqual(result.jsLinks, 0, '正文里还有 javascript: 链接');
  assertEqual(result.leaked, false, '正文文本里漏出了脚本源码');
  assertEqual(result.leakedHtml, false, '正文 HTML 里漏出了 onerror / javascript:');
  // DOMPurify 会直接把 javascript: 的 href 摘掉（连 .link-removed 标记都留不下），
  // 所以这里断言「href 不存在」而不是标记数量；标记只对 mailto: 这类仍保留 href 的协议出现。
  assert(result.trigger, '测试页里的危险链接没有渲染出来');
  assertEqual(result.trigger.href, null, '危险链接的 href 仍然存在：' + result.trigger.href);
  assert(result.stillText, '正常文字被误删了');
  assert(result.blocks >= 3, '测试页正文没有渲染');
  assert(result.safeLink && result.safeLink.id === 'concept/kv-cache-full', '正常相对链接没有改写成内部页面链接');

  // 正常链接仍可跳页
  await page.evaluate(() => document.querySelector('#detail-body a[data-page-id]')?.click());
  await page.waitForFunction(() => wikiBrain.selectedId === 'concept/kv-cache-full', { timeout: 15000 });

  // 路径穿越：403（真 api.js + 真 fsx.js）
  const escape = await fetch(`${ctx.server.url}/api/wiki-brain/asset?path=${encodeURIComponent('../package.json')}`);
  assertEqual(escape.status, 403, '越界资源没有 403');
  const escapeBody = await escape.json();
  assertEqual(escapeBody?.error?.code, 'WIKI_BAD_PATH', '越界错误的 code 不是 WIKI_BAD_PATH');

  await ctx.shot('real-08-sanitize.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── 09 watcher：外部改标题 ─────────────────────────

async function flowWatcher(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  const NODE = 'concept/cache-hit-deviation';
  const OLD = '缓存命中率偏差超限';
  const NEW = '缓存命中率偏差超限（外部改标题）';
  const NEW2 = '缓存命中率偏差超限（原子写之后再改）';
  const NEW3 = '缓存命中率偏差超限（轮询停掉之后改）';
  const file = path.join(ctx.server.kbRoot, 'concept', 'cache-hit-deviation.md');

  async function retitle(next) {
    const text = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, text.replace(/^title: .*$/m, `title: ${next}`), 'utf8');
  }

  const current = await page.evaluate((id) => wikiBrain.state.nodesById.get(id)?.title, NODE);
  assertEqual(current, OLD, 'cache-hit-deviation 的初始标题不对');

  // ① 正常路径：外部改文件 → watcher → reindex，5s 内服务端图谱换标题
  await retitle(NEW);
  await waitServer(ctx.server, async (server) => {
    const graph = await server.kb.graph();
    return graph?.nodes?.find((node) => node.id === NODE)?.title === NEW;
  }, { timeout: 20000 });

  // ② 已打开的页面现在会自己轮询（F2 修复）：不刷新页面、不 emit，UI 标题跟着变。
  // 119 页重建要几秒；如果 inotify 额度不够降级成轮询，前面那条服务端断言还要再等一个轮询周期，
  // 所以这里给到 30s（断言的是「最终跟上了」，不是「必须 5s 内」）。
  await page.waitForFunction(
    ({ id, title }) => wikiBrain.state.nodesById.get(id)?.title === title,
    { timeout: 30000 },
    { id: NODE, title: NEW }
  );
  await ctx.shot('real-09-watcher.png');

  // ③ 显式的轻量刷新通道（写操作后同一条通道）在轮询停掉时仍然有效
  await page.evaluate(() => wikiBrain.polling.stop());
  await delay(1000); // 让停之前已在飞的那次轮询落地
  await retitle(NEW3);
  await waitServer(ctx.server, async (server) => {
    const graph = await server.kb.graph();
    return graph?.nodes?.find((node) => node.id === NODE)?.title === NEW3;
  }, { timeout: 20000 });
  await delay(1500);
  assertEqual(
    await page.evaluate((id) => wikiBrain.state.nodesById.get(id)?.title, NODE),
    NEW,
    '轮询已停，页面不该自己更新标题'
  );
  await page.evaluate(() => wikiBrain.bus.emit('request:refresh'));
  await page.waitForFunction(({ id, title }) => wikiBrain.state.nodesById.get(id)?.title === title, { timeout: 20000 }, { id: NODE, title: NEW3 });
  assertEqual(await page.evaluate((id) => wikiBrain.state.nodesById.get(id)?.title, NODE), NEW3, '轻量刷新后 UI 标题没有更新');

  // ④ 原子写之后的页面（temp + rename，例如复核/导入/回滚）在 Linux 递归 watch 下会丢掉
  //    后续 fs.watch 上报（B3 实测 D9）。watcher 的指纹兜底已收紧到 5s（config.watchVerifyMs），
  //    所以这里要求 8s 内服务端换标题，不再容忍 30s 的旧兜底窗口。
  const verified = await ctx.server.callRoute('/verify', { method: 'POST', body: { id: NODE, by: '评审员' } });
  assertEqual(verified.status, 200, '流程 09 的原子写前置（复核）失败');
  await delay(800);
  await retitle(NEW2);
  await waitServer(ctx.server, async (server) => (await server.kb.page(NODE))?.title === NEW2, { timeout: 8000 });
  const watcher = (await ctx.server.callRoute('/status')).json.watcher;
  // 共享 CI/开发机的 inotify 实例数有限（max_user_instances），并行跑过几轮浏览器后
  // 可能拿不到 fs.watch 而自动降级为轮询——那不是插件逻辑问题。这里要求「要么 ok，
  // 要么降级后仍然靠轮询把外部改动收进来」（下面的断言已经覆盖了「收进来」）。
  assert(
    watcher.mode === 'ok' || watcher.mode === 'polling',
    'watcher 状态异常：' + watcher.mode,
  );

  assertNoConsoleErrors(errors);
}

// ───────────────────────── 10 键盘与视图 ─────────────────────────

async function flowKeyboardAndViews(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  await page.evaluate(() => document.getElementById('graph').focus());
  const before = await page.evaluate(() => wikiBrain.state.activeNodeId);
  assert(before, '键盘遍历前没有活动节点');

  await page.keyboard.press('ArrowRight');
  await page.waitForFunction((id) => wikiBrain.state.activeNodeId !== id, { timeout: 8000 }, before);
  const after = await page.evaluate(() => wikiBrain.state.activeNodeId);
  assert(after && after !== before, '方向键没有移动活动节点');
  assertEqual(await page.evaluate(() => wikiBrain.detail.isOpen()), false, '方向键不应打开详情');
  const announcement = await page.evaluate(() => document.getElementById('graph-status').textContent);
  assert(announcement.includes('已选中'), '读屏状态没有播报选中项');

  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction((id) => wikiBrain.state.activeNodeId === id, { timeout: 8000 }, before);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => wikiBrain.detail.isOpen(), { timeout: 15000 });
  assertEqual(await page.evaluate(() => wikiBrain.detail.current()?.id), before, 'Enter 打开的页面不是当前活动节点');
  await settleCamera(page);
  await ctx.shot('real-10-keyboard.png');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => wikiBrain.detail.isOpen() === false, { timeout: 20000 });

  // 2D / 3D
  await clickStable(page, '[data-dim="2"]');
  await page.waitForFunction(() => wikiBrain.graph.is2D === true, { timeout: 10000 });
  const twoD = await page.evaluate(() => ({
    pressed: document.querySelector('[data-dim="2"]').getAttribute('aria-pressed'),
    rotateDisabled: document.querySelector('[data-act="rotate"]').disabled,
    flat: wikiBrain.graph.nodes.every((node) => node.z === 0),
  }));
  assertEqual(twoD.pressed, 'true', '2D 按钮没有按下');
  assert(twoD.rotateDisabled, '2D 下自转按钮没有禁用');
  assert(twoD.flat, '2D 下节点 z 不为 0');
  await settleCamera(page);
  await ctx.shot('real-10-2d.png');

  await clickStable(page, '[data-dim="3"]');
  await page.waitForFunction(() => wikiBrain.graph.is2D === false, { timeout: 10000 });
  assert(await page.evaluate(() => wikiBrain.graph.nodes.some((node) => node.z !== 0)), '切回 3D 后节点没有恢复 z');

  // 领域隔离
  const typeId = await page.evaluate(() => document.querySelector('#legend button[data-type]')?.dataset.type);
  assert(typeId, '图例里没有类型按钮');
  await clickStable(page, `#legend button[data-type="${typeId}"]`);
  await page.waitForFunction((id) => wikiBrain.state.isolated === id, { timeout: 8000 }, typeId);
  await settleCamera(page);
  const isolated = await page.evaluate((id) => ({
    dimmed: wikiBrain.graph.dimmedCount(),
    total: wikiBrain.nodes.length,
    inType: wikiBrain.nodes.filter((node) => node.type === id).length,
    pressed: document.querySelector(`#legend button[data-type="${id}"]`).getAttribute('aria-pressed'),
  }), typeId);
  assert(isolated.dimmed > 0, '类型隔离后没有节点被压暗');
  assertEqual(isolated.dimmed, isolated.total - isolated.inType, '压暗节点数不等于该类型外节点数');
  assertEqual(isolated.pressed, 'true', '图例按钮没有标为按下');
  await ctx.shot('real-10-isolate.png');

  await clickStable(page, `#legend button[data-type="${typeId}"]`);
  await page.waitForFunction(() => wikiBrain.state.isolated === null, { timeout: 8000 });
  await delay(400);
  assertEqual(await page.evaluate(() => wikiBrain.graph.dimmedCount()), 0, '取消隔离后仍有节点被压暗');

  // 类型吸附系数滑杆（真栈闭环）：拖动 → POST /settings → 服务端全量重排 → 前端刷新图谱。
  await clickStable(page, '.rail-btn[data-nav="settings"]');
  await page.waitForSelector('#settings-mount input#settings-cohesion', { timeout: 15000 });
  const sliderBefore = await page.evaluate(() => ({
    value: document.querySelector('#settings-mount input#settings-cohesion')?.value || '',
    layoutCohesion: wikiBrain.state.graph?.layoutCohesion ?? null,
    coords: wikiBrain.nodes.slice(0, 3).map((node) => [node.x, node.y, node.z]),
  }));
  const dragSlider = async (value) => {
    await page.evaluate((target) => {
      const input = document.querySelector('#settings-mount input#settings-cohesion');
      input.value = String(target);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
  };
  await dragSlider(3);
  await page.waitForFunction(() => wikiBrain.state.graph?.layoutCohesion === 3, { timeout: 30000 });
  const atThree = await page.evaluate(() => ({
    layoutCohesion: wikiBrain.state.graph?.layoutCohesion,
    coords: wikiBrain.nodes.slice(0, 3).map((node) => [node.x, node.y, node.z]),
  }));
  assertEqual(atThree.layoutCohesion, 3, '滑杆调到 3 后图谱没有按 3 重排');
  assert(
    JSON.stringify(atThree.coords) !== JSON.stringify(sliderBefore.coords),
    '滑杆改系数后节点坐标没有变化（没有真正重排）',
  );
  const settingsAfter = (await ctx.server.callRoute('/settings')).json;
  assertEqual(Number(settingsAfter.cohesion), 3, 'GET /settings 没有记住 3：' + JSON.stringify(settingsAfter));
  const graphFile = JSON.parse(await ctx.server.readKbFile('.wiki-brain/graph.json'));
  assertEqual(Number(graphFile.layoutCohesion), 3, 'graph.json 没有记录 layoutCohesion=3');
  await dragSlider(sliderBefore.value || 1.5);
  await page.waitForFunction(
    (target) => wikiBrain.state.graph?.layoutCohesion === Number(target),
    { timeout: 30000 },
    sliderBefore.value || 1.5,
  );

  assertNoConsoleErrors(errors);
}

// ───────────────────────── 装配 ─────────────────────────

const REAL_FLOWS = [
  { id: '01', name: '01 首屏：节点/边数与示例库一致、顶部计数与图例一致、无 console 错误', run: flowFirstPaint },
  { id: '02', name: '02 详情：正文、脚注出处、出链/入链/溯源与页面数据一致', run: flowDetail },
  { id: '03', name: '03 搜索「显存打满」→ 候选 → 回车选中', run: flowSearch },
  { id: '04', name: '04 问答三种结论：ok / insufficient / conflict', run: flowAskVerdicts },
  { id: '05', name: '05 复核闭环：复核 → 导入 119 页 → 复核失效 → 历史 diff → 回滚', run: flowReviewLoop },
  { id: '06', name: '06 待确认队列：分组计数、新冲突条目、跳转/忽略、深度检查', run: flowReviewQueue },
  { id: '07', name: '07 生命周期：退役标灰、删除消失、回收站恢复', run: flowLifecycle },
  { id: '08', name: '08 安全：正文清洗（脚本/onerror/javascript:）与越界 403', run: flowSanitize },
  { id: '09', name: '09 watcher：外部改标题 5s 内服务端重建', run: flowWatcher },
  { id: '10', name: '10 键盘遍历、Enter 详情、2D/3D、类型隔离', run: flowKeyboardAndViews },
];

/**
 * 跑全部（或筛选后的）真栈流程。
 * @param {{ browser:any, baseUrl:string, server:any, outDir:string, only?:string|null, log?:(line:string)=>void }} options
 */
export async function runRealFlows({ browser, baseUrl, server, outDir, only = null, log = () => {} }) {
  const needles = only ? only.split(',').map((item) => item.trim()).filter(Boolean) : [];
  const flows = needles.length
    ? REAL_FLOWS.filter((flow) => needles.some((needle) => flow.id === needle || flow.name.includes(needle)))
    : REAL_FLOWS;
  if (flows.length === 0) throw new Error('没有匹配 --only=' + only + ' 的真实栈流程');

  const results = [];
  for (const [index, flow] of flows.entries()) {
    const startedAt = Date.now();
    const pages = [];
    const shots = [];
    const ctx = {
      browser,
      baseUrl,
      outDir,
      server,
      shots,
      errors: [],
      warnings: [],
      dialogs: [],
      requests: [],
      page: null,
      async open(options = {}) {
        const opened = await openPage(browser, { baseUrl, ...options });
        pages.push(opened.page);
        Object.assign(ctx, opened);
        return opened;
      },
      async shot(name) {
        if (!ctx.page) return;
        await ctx.page.screenshot({ path: path.join(outDir, name) });
        shots.push(name);
      },
    };

    let result;
    try {
      await flow.run(ctx);
      result = { id: flow.id, name: flow.name, ok: true, ms: Date.now() - startedAt, error: null, shots };
    } catch (error) {
      result = { id: flow.id, name: flow.name, ok: false, ms: Date.now() - startedAt, error: error?.message || String(error), shots };
    } finally {
      for (const page of pages) {
        try {
          await page.close();
        } catch {
          /* 已关闭 */
        }
      }
    }

    results.push(result);
    log(`[${String(index + 1).padStart(2, '0')}/${String(flows.length).padStart(2, '0')}] ${result.ok ? 'PASS' : 'FAIL'}  ${flow.name}  (${(result.ms / 1000).toFixed(1)}s)`);
    if (!result.ok) log(`      ↳ ${result.error.split('\n').join('\n        ')}`);
  }
  return results;
}

export { REAL_FLOWS };
