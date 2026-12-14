// e2e 流程（B2a）：问答面板、页面操作（复核 / 退役 / 删除 / 历史 diff / 回滚）、矛盾对比卡片。
// A9–A14 覆盖问答改造后的界面行为：事实题→通俗解释、概括目录、显式通用解释、复制 Markdown、
// 历史会话恢复后继续追问、新实体检索不到时不继承旧依据（断言只依赖 DOM 与请求体，不依赖像素与时序）。
//
// 与 shell.mjs 相同的约定：每个流程自己开页面、装监听，跑完关掉；失败不中断后续流程。
// 由 run.mjs 调用，返回 [{ id, name, ok, ms, error, shots }]。
// 只依赖夹具（fixture-server.mjs）和 web/app.js，不碰 lib/。

import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';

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

async function waitReady(page) {
  await page.waitForFunction(() => window.wikiBrain && window.wikiBrain.ready === true, { timeout: 30000 });
  await page.waitForSelector('#app:not([hidden])', { timeout: 10000 });
  await page.waitForFunction(
    () => {
      const canvas = document.querySelector('#graph canvas');
      return Boolean(canvas && canvas.width > 10 && canvas.height > 10);
    },
    { timeout: 10000 },
  );
  await delay(800);
}

function assertNoConsoleErrors(errors, { ignore = [] } = {}) {
  const real = errors.filter((text) => !ignore.some((pattern) => pattern.test(text)));
  assert(real.length === 0, '有 console / page 错误：\n  ' + real.join('\n  '));
}

// ───────────────────────── 交互 ─────────────────────────

async function ask(page, question) {
  // 上一条答案渲染与 runAsk 的 finally 之间有一个极短窗口：等输入框真的解禁再发下一问。
  await waitAskIdle(page);
  await page.click('#ask-input');
  await page.type('#ask-input', question, { delay: 8 });
  await page.keyboard.press('Enter');
}

async function waitAskIdle(page) {
  await page.waitForFunction(
    () => {
      const input = document.getElementById('ask-input');
      return Boolean(input && !input.disabled);
    },
    { timeout: 15000 },
  );
}

async function openPageDetail(page, id) {
  await page.evaluate((target) => wikiBrain.openPage(target), id);
  await page.waitForFunction((target) => wikiBrain.detail.isOpen() && wikiBrain.detail.current()?.id === target, {
    timeout: 12000,
  }, id);
}

async function waitToast(page, text) {
  await page.waitForFunction(
    (expected) => [...document.querySelectorAll('#toast-layer .toast')].some((item) => item.textContent.includes(expected)),
    { timeout: 12000 },
    text,
  );
}

/** 最后一轮问答的答案卡片（多轮流程里不能再用 querySelector 取第一张）。 */
const LAST_CARD = '#ask-log .ask-round:last-child .msg-ai.answer';

async function waitLastAnswer(page, verdict, timeout = 20000) {
  await page.waitForSelector(`${LAST_CARD}.is-${verdict}`, { timeout });
}

/** 记录发往 /ask 的请求体（用来断言 mode / history 真的带上了）。 */
function recordAskBodies(page) {
  const bodies = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST') return;
    if (!/\/api\/wiki-brain\/ask(\?|$)/.test(request.url())) return;
    try {
      bodies.push(JSON.parse(request.postData() || '{}'));
    } catch {
      bodies.push(null);
    }
  });
  return bodies;
}

/** 把剪贴板换成内存桩，避免依赖无头 Chrome 的剪贴板权限。 */
async function stubClipboard(page) {
  const installed = await page.evaluate(() => {
    window.__copiedMarkdown = null;
    const writeText = async (text) => {
      window.__copiedMarkdown = String(text);
    };
    try {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      return true;
    } catch {
      return false;
    }
  });
  assert(installed, '无法安装剪贴板桩（navigator.clipboard 不可覆盖）');
}

async function readCopiedMarkdown(page) {
  await page.waitForFunction(
    () => typeof window.__copiedMarkdown === 'string' && window.__copiedMarkdown.length > 0,
    { timeout: 8000 },
  );
  return page.evaluate(() => window.__copiedMarkdown);
}

// ───────────────────────── A1 正常问答 ─────────────────────────

async function flowAskOk(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  await ask(page, '显存打满怎么排查');

  // 依据先到：还在「提问中」时依据就已经渲染并点亮星图。
  await page.waitForFunction(
    () => {
      const pending = document.querySelector('#ask-log .msg-ai .pending-text');
      return Boolean(pending && /正在阅读 \d+ 页/.test(pending.textContent) && wikiBrain.state.lit.size > 0);
    },
    { timeout: 15000 },
  );
  const early = await page.evaluate(() => ({
    pending: document.querySelector('#ask-log .msg-ai .pending-text')?.textContent || '',
    basisTitle: document.querySelector('#ask-log .msg-ai .basis-title')?.textContent || '',
    lit: [...wikiBrain.state.lit],
  }));
  assert(/正在阅读 \d+ 页/.test(early.pending), '依据到达时没有显示「正在阅读 N 页…」：' + early.pending);
  assert(/依据（\d+）/.test(early.basisTitle), '依据列表标题不对：' + early.basisTitle);
  assert(early.lit.length >= 1, '依据事件没有在星图上点亮页面');

  await page.waitForSelector('#ask-log .msg-ai.answer.is-ok .steps li', { timeout: 20000 });
  const answer = await page.evaluate(() => {
    const card = document.querySelector('#ask-log .msg-ai.answer');
    return {
      steps: card.querySelectorAll('.steps li').length,
      cites: card.querySelectorAll('.cite').length,
      tokens: card.querySelector('.tokens')?.textContent || '',
      basisRows: card.querySelectorAll('.basis-item').length,
      basisLamps: card.querySelectorAll('.basis-item .lamp').length,
      basisIds: [...card.querySelectorAll('.basis-item')].map((row) => row.dataset.pageId),
      lit: [...wikiBrain.state.lit],
      inputDisabled: document.getElementById('ask-input').disabled,
      userText: document.querySelector('#ask-log .msg-user')?.textContent || '',
    };
  });
  assert(answer.steps >= 2, '答案步骤太少：' + answer.steps);
  assert(answer.cites >= 1, '答案里没有引用 chip');
  assert(/tokens/i.test(answer.tokens) && /\d/.test(answer.tokens), '没有显示 token 用量：' + answer.tokens);
  assert(answer.basisRows >= 1, '答案下方没有保留依据列表');
  assertEqual(answer.basisLamps, answer.basisRows, '依据列表里有条目缺少信号灯');
  assert(answer.lit.length >= 1, '答案到达后依据没有保持点亮');
  assertEqual(answer.inputDisabled, false, '问答结束后输入框仍然禁用');
  assert(answer.userText.includes('显存打满'), '没有回显用户问题');

  const citeId = await page.evaluate(() => {
    const chip = document.querySelector('#ask-log .msg-ai .cite');
    const id = chip?.dataset.cite || null;
    chip?.click();
    return id;
  });
  assert(citeId, '引用 chip 没有页面 ID');
  await page.waitForFunction((id) => wikiBrain.detail.isOpen() && wikiBrain.detail.current()?.id === id, { timeout: 12000 }, citeId);
  assert(
    answer.basisIds.includes(citeId),
    '引用 chip 的页面不在依据列表里：' + citeId,
  );

  await ctx.shot('11-ask-ok.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── A2 资料不足（拒答） ─────────────────────────

async function flowAskInsufficient(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  await ask(page, '资料不足时怎么办');
  await page.waitForSelector('#ask-log .msg-ai.answer.is-insufficient', { timeout: 20000 });

  const info = await page.evaluate(() => {
    const card = document.querySelector('#ask-log .msg-ai.answer');
    return {
      verdict: card.querySelector('.verdict')?.textContent || '',
      missing: [...card.querySelectorAll('.suggest li')].map((item) => item.textContent.trim()),
      steps: card.querySelectorAll('.steps li').length,
      lit: [...wikiBrain.state.lit],
      dimmed: wikiBrain.graph.dimmedCount(),
    };
  });
  assert(info.verdict.includes('资料不足，无法判断'), '拒答卡片标题不对：' + info.verdict);
  assert(info.missing.length >= 1, '拒答卡片没有列出缺什么资料');
  assertEqual(info.steps, 0, '拒答时不应给出步骤');
  assertEqual(info.lit.length, 0, '拒答时星图上仍有被点亮的页面');
  assertEqual(info.dimmed, 0, '拒答时星图被压暗了（应恢复全亮）');

  await ctx.shot('12-ask-insufficient.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── A3 矛盾对比 ─────────────────────────

async function flowAskConflict(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  await ask(page, 'Runner 复位后有矛盾吗');
  await page.waitForSelector('#ask-log .msg-ai.answer.is-conflict .conflict-compare', { timeout: 20000 });

  const info = await page.evaluate(() => {
    const card = document.querySelector('#ask-log .msg-ai.answer');
    const pair = card.querySelector('.conflict-pair');
    return {
      verdict: card.querySelector('.verdict')?.textContent || '',
      pairs: card.querySelectorAll('.conflict-pair').length,
      topic: pair?.querySelector('.card-title')?.textContent || '',
      pages: [...(pair?.querySelectorAll('.card-page') || [])].map((item) => ({
        id: item.dataset.pageId,
        text: item.textContent.trim(),
      })),
      quotes: [...(pair?.querySelectorAll('.card-quote') || [])].map((item) => item.textContent.trim()),
      markedRows: [...card.querySelectorAll('.basis-item.is-conflict')].map((row) => row.dataset.pageId),
      lit: [...wikiBrain.state.lit],
    };
  });
  assert(info.verdict.includes('矛盾'), '矛盾卡片标题不对：' + info.verdict);
  assert(info.pairs >= 1, '没有渲染矛盾对比');
  assert(info.topic.length > 0, '矛盾卡片没有主题');
  assertEqual(info.pages.length, 2, '矛盾卡片没有两侧页面');
  assert(info.pages.every((item) => item.id && item.text), '矛盾两侧页面缺少 ID 或标题');
  assert(info.quotes.length === 2 && info.quotes.every((text) => text.length > 0), '矛盾卡片没有两边原话');
  assert(info.markedRows.length >= 2, '依据列表里没有把矛盾两侧标红：' + JSON.stringify(info.markedRows));

  // 「在图中查看」点亮两边
  await page.evaluate(() => document.querySelector('#ask-log .msg-ai .conflict-compare [data-view-graph]')?.click());
  await page.waitForFunction((ids) => ids.every((id) => wikiBrain.state.lit.has(id)), { timeout: 8000 }, info.pages.map((item) => item.id));
  const lit = await page.evaluate(() => [...wikiBrain.state.lit]);
  for (const item of info.pages) assert(lit.includes(item.id), `「在图中查看」没有点亮 ${item.id}`);

  await ctx.shot('13-ask-conflict.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── A4 没检索到 ─────────────────────────

async function flowAskNotFound(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  await ask(page, '没有这个页面');
  await page.waitForSelector('#ask-log .msg-ai.answer.is-notfound', { timeout: 20000 });

  const info = await page.evaluate(() => {
    const card = document.querySelector('#ask-log .msg-ai.answer');
    return {
      verdict: card.querySelector('.verdict')?.textContent || '',
      suggestions: [...card.querySelectorAll('.suggest li')].map((item) => item.textContent.trim()),
      lit: [...wikiBrain.state.lit],
      dimmed: wikiBrain.graph.dimmedCount(),
    };
  });
  assert(info.verdict.includes('没检索到相关页面'), '「没检索到」提示不对：' + info.verdict);
  assert(info.suggestions.length >= 1, '没有给出导入建议');
  assertEqual(info.lit.length, 0, '没检索到时星图上仍有被点亮的页面');
  assertEqual(info.dimmed, 0, '没检索到时星图被压暗了');

  await ctx.shot('14-ask-not-found.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── A5 错误事件 + 重试 ─────────────────────────

async function flowAskError(ctx) {
  const { page, errors, requests } = await ctx.open();
  await waitReady(page);

  // 只数问答本接口：`/ask/sessions`（历史会话）也含 `/api/wiki-brain/ask` 前缀，要排除掉。
  const askCount = () =>
    requests.filter((url) => /\/api\/wiki-brain\/ask(\?|$)/.test(url)).length;
  await ask(page, '请触发一个错误');
  await page.waitForSelector('#ask-log .msg-ai.is-error [data-retry]', { timeout: 20000 });
  const first = await page.evaluate(() => ({
    message: document.querySelector('#ask-log .msg-ai.is-error .error-message')?.textContent || '',
    code: document.querySelector('#ask-log .msg-ai.is-error .error-code')?.textContent || '',
    retry: Boolean(document.querySelector('#ask-log .msg-ai.is-error [data-retry]')),
  }));
  assert(first.message.length > 0, '错误卡片没有错误信息');
  assert(first.retry, '可重试的错误没有「重试」按钮');
  assert(/LLM_RETRYABLE/.test(first.code), '错误卡片没有显示错误码：' + first.code);
  const before = askCount();
  assert(before >= 1, '没有发出 /ask 请求');

  await page.evaluate(() => document.querySelector('#ask-log .msg-ai.is-error [data-retry]')?.click());
  // 重试会先把卡片重置成「提问中」，再以同样的错误结束。
  await page.waitForFunction(() => document.querySelector('#ask-log .msg-ai.is-pending') !== null, { timeout: 5000 });
  await page.waitForFunction(() => document.querySelector('#ask-log .msg-ai.is-error [data-retry]') !== null, { timeout: 20000 });
  const retryStarted = Date.now();
  while (askCount() <= before && Date.now() - retryStarted < 5000) await delay(100);
  assert(askCount() > before, '点「重试」没有重新发起问答请求');

  await ctx.shot('15-ask-error.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── A6 标记已复核 ─────────────────────────

async function flowVerify(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  await page.evaluate(() => localStorage.clear());
  const NODE = 'entity/scheduler';
  await openPageDetail(page, NODE);

  const before = await page.evaluate((id) => ({
    lamp: wikiBrain.state.nodesById.get(id)?.lamp,
    label: document.querySelector('#detail-body .trust-label')?.textContent || '',
    verifyText: document.querySelector('#page-actions [data-act="verify"]')?.textContent || '',
    verifyDisabled: document.querySelector('#page-actions [data-act="verify"]')?.disabled ?? null,
  }), NODE);
  assertEqual(before.lamp, 'yellow', '测试页初始不是待复核');
  assertEqual(before.verifyDisabled, false, '待复核页的复核按钮被禁用');
  assert(before.verifyText.includes('标记已复核'), '复核按钮文字不对：' + before.verifyText);

  await page.click('#page-actions [data-act="verify"]');
  await page.waitForSelector('#page-actions .action-panel [data-field="reviewer"]', { timeout: 8000 });
  await page.type('#page-actions [data-field="reviewer"]', 'demo', { delay: 10 });
  await page.click('#page-actions [data-confirm="verify"]');
  await waitToast(page, '已复核');
  await page.waitForFunction((id) => wikiBrain.state.nodesById.get(id)?.lamp === 'green', { timeout: 15000 }, NODE);
  // 刷新后详情会被重新打开（异步），等它换上绿色信号灯与已复核按钮再断言。
  await page.waitForFunction(
    () =>
      Boolean(document.querySelector('#detail-body .trust .lamp.lamp-green')) &&
      /已复核/.test(document.querySelector('#page-actions [data-act="verify"]')?.textContent || ''),
    { timeout: 15000 },
  );

  const after = await page.evaluate((id) => {
    const graphNode = wikiBrain.graph.nodes.find((node) => node.id === id);
    const verifyBtn = document.querySelector('#page-actions [data-act="verify"]');
    return {
      stateLamp: wikiBrain.state.nodesById.get(id)?.lamp,
      graphLamp: graphNode?.lamp,
      detailLamp: document.querySelector('#detail-body .trust .lamp')?.className || '',
      detailLabel: document.querySelector('#detail-body .trust-label')?.textContent || '',
      verifyText: verifyBtn?.textContent || '',
      verifyDisabled: verifyBtn?.disabled ?? null,
      reviewer: window.localStorage.getItem('wiki-brain:reviewer'),
      detailVerifiedCount: wikiBrain.detail.current()?.page?.verified?.length || 0,
    };
  }, NODE);
  assertEqual(after.stateLamp, 'green', '复核后状态里的信号灯没有变绿');
  assertEqual(after.graphLamp, 'green', '复核后星图节点的信号灯没有变绿');
  assert(after.detailLamp.includes('lamp-green'), '复核后详情里的信号灯没有变绿：' + after.detailLamp);
  assert(after.detailLabel.includes('已复核'), '复核后详情文案不对：' + after.detailLabel);
  assert(after.verifyText.includes('已复核') && after.verifyText.includes('human:demo'), '复核按钮没有显示已复核（human:demo）：' + after.verifyText);
  assertEqual(after.verifyDisabled, true, '已复核页的复核按钮仍然可点');
  assertEqual(after.reviewer, 'demo', '复核人姓名没有存进 localStorage');
  assert(after.detailVerifiedCount >= 1, '页面 verified 里没有复核记录');

  await ctx.shot('16-verify.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── A7 历史 → diff → 回滚 ─────────────────────────

async function flowHistoryRollback(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  const NODE = 'concept/kv-cache-full';
  await openPageDetail(page, NODE);

  await page.click('#page-actions [data-act="history"]');
  await page.waitForSelector('#detail-body .history-panel', { timeout: 10000 });
  const versions = await page.evaluate(() => ({
    count: document.querySelectorAll('#detail-body .history-version').length,
    current: document.querySelectorAll('#detail-body .history-version.is-current').length,
    labels: [...document.querySelectorAll('#detail-body .version-at')].map((item) => item.textContent.trim()),
  }));
  assert(versions.count >= 2, '历史版本不足 2 个：' + versions.count);
  assertEqual(versions.current, 1, '没有标出当前版本');
  assert(
    versions.labels.every((label) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(label)),
    '版本时间没有格式化成 YYYY-MM-DD HH:mm:ss：' + JSON.stringify(versions.labels),
  );

  // 选一个非当前版本 → diff
  const picked = await page.evaluate(() => {
    const button = [...document.querySelectorAll('#detail-body .history-version')].find(
      (item) => !item.classList.contains('is-current'),
    );
    button?.click();
    return button?.dataset.at || null;
  });
  assert(picked, '找不到非当前版本');
  await page.waitForSelector('#detail-body .diff-row', { timeout: 10000 });
  const diff = await page.evaluate(() => ({
    removed: document.querySelectorAll('#detail-body .diff-row.is-del').length,
    added: document.querySelectorAll('#detail-body .diff-row.is-add').length,
    stat: document.querySelector('#detail-body .diff-stat')?.textContent || '',
    rollback: Boolean(document.querySelector('#detail-body [data-rollback]')),
  }));
  assert(diff.removed >= 1, 'diff 里没有标红的删除行');
  assert(diff.added >= 1, 'diff 里没有标绿的新增行');
  assert(/删 \d+ 行 \/ 增 \d+ 行/.test(diff.stat), 'diff 统计文案不对：' + diff.stat);
  assert(diff.rollback, 'diff 下面没有「回滚到此版本」按钮');
  await ctx.shot('17-history-diff.png');

  // 回滚：二次确认
  await page.click('#detail-body [data-rollback]');
  await page.waitForSelector('#detail-body [data-confirm="rollback"]', { timeout: 8000 });
  await page.click('#detail-body [data-confirm="rollback"]');
  await waitToast(page, '已回滚');
  await page.waitForFunction(
    () => (document.querySelector('#detail-body .md-body')?.textContent || '').includes('旧版内容'),
    { timeout: 15000 },
  );

  const restored = await page.evaluate(() => ({
    body: document.querySelector('#detail-body .md-body')?.textContent || '',
    verified: wikiBrain.detail.current()?.page?.verified?.length ?? -1,
    lamp: wikiBrain.state.nodesById.get('concept/kv-cache-full')?.lamp,
    label: document.querySelector('#detail-body .trust-label')?.textContent || '',
    historyCount: wikiBrain.detail.current()?.page?.historyCount,
  }));
  assert(restored.body.includes('旧版内容'), '回滚后正文没有恢复成历史版本');
  assertEqual(restored.verified, 0, '回滚后复核记录没有跟着恢复到当时的状态');
  assertEqual(restored.lamp, 'yellow', '回滚到未复核版本后信号灯没有变回黄色');
  assert(restored.label.includes('未复核'), '回滚后详情里的复核状态不对：' + restored.label);
  await ctx.shot('17b-rollback.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── A8 退役标灰 / 删除消失 ─────────────────────────

async function flowRetireDelete(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  // 退役：节点标灰、复核按钮禁用
  const RETIRE = 'entity/mem-quota';
  await openPageDetail(page, RETIRE);
  await page.click('#page-actions [data-act="retire"]');
  await page.waitForSelector('#page-actions .action-panel [data-field="supersededBy"]', { timeout: 8000 });
  await page.type('#page-actions [data-field="supersededBy"]', 'concept/kv-cache-full', { delay: 8 });
  await page.click('#page-actions [data-confirm="retire"]');
  await waitToast(page, '已退役');
  await page.waitForFunction((id) => wikiBrain.state.nodesById.get(id)?.status === 'deprecated', { timeout: 15000 }, RETIRE);
  try {
    await page.waitForFunction((id) => wikiBrain.graphView.nodeColorHex(id) === '556273', { timeout: 10000 }, RETIRE);
  } catch (err) {
    const diag = await page.evaluate((id) => {
      const g = wikiBrain.graphView;
      const node = g.nodes.find((item) => item.id === id);
      return {
        graphStatus: node?.status,
        stateStatus: wikiBrain.state.nodesById.get(id)?.status,
        color: g.nodeColorHex(id),
        graphNodeCount: g.nodes.length,
      };
    }, RETIRE);
    throw new Error(`退役标灰等待失败：${JSON.stringify(diag)}`);
  }
  const retired = await page.evaluate((id) => {
    const node = wikiBrain.graph.nodes.find((item) => item.id === id);
    const verifyBtn = document.querySelector('#page-actions [data-act="verify"]');
    return {
      status: wikiBrain.state.nodesById.get(id)?.status,
      color: wikiBrain.graphView.nodeColorHex(id),
      verifyText: verifyBtn?.textContent || '',
      verifyDisabled: verifyBtn?.disabled ?? null,
      statusBox: document.querySelector('#detail-body .conflict-box')?.textContent || '',
    };
  }, RETIRE);
  assertEqual(retired.status, 'deprecated', '退役后页面状态不是 deprecated');
  assertEqual(retired.color, '556273', '退役后星图节点没有标灰（颜色 ' + retired.color + '）');
  assertEqual(retired.verifyDisabled, true, '退役后复核按钮仍然可点');
  assert(retired.verifyText.includes('已退役'), '退役后复核按钮文字不对：' + retired.verifyText);
  assert(retired.statusBox.includes('deprecated'), '详情里没有显示页面状态');
  await ctx.shot('18-retire.png');

  // 删除：详情关闭、节点消失
  const REMOVE = 'case/incident-2026-0218';
  const beforeCount = await page.evaluate(() => wikiBrain.nodes.length);
  await openPageDetail(page, REMOVE);
  await page.click('#page-actions [data-act="delete"]');
  await page.waitForSelector('#page-actions [data-confirm="delete"]', { timeout: 8000 });
  await page.click('#page-actions [data-confirm="delete"]');
  await waitToast(page, '已移入回收站');
  await page.waitForFunction((id) => wikiBrain.nodes.every((node) => node.id !== id), { timeout: 15000 }, REMOVE);
  const removed = await page.evaluate(() => ({
    open: wikiBrain.detail.isOpen(),
    count: wikiBrain.nodes.length,
    hasNode: wikiBrain.state.nodesById.has('case/incident-2026-0218'),
    hasActions: document.querySelectorAll('#page-actions button').length,
  }));
  assertEqual(removed.open, false, '删除后详情抽屉没有关闭');
  assertEqual(removed.count, beforeCount - 1, '删除后星图节点数没有减少');
  assertEqual(removed.hasNode, false, '删除后 state 里仍有这一页');
  assertEqual(removed.hasActions, 0, '删除后页面操作按钮没有清空');
  await ctx.shot('18b-delete.png');

  assertNoConsoleErrors(errors);
}

// ───────────────────────── A9 事实题 → 通俗解释（继承依据） ─────────────────────────

async function flowAskExplain(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  const bodies = recordAskBodies(page);
  const QUESTION = '显存打满怎么排查';

  // 先问一个事实题，拿到分步答案与依据。
  await ask(page, QUESTION);
  await waitLastAnswer(page, 'ok');
  const fact = await page.evaluate((selector) => {
    const card = document.querySelector(selector);
    return {
      steps: card.querySelectorAll('.steps li').length,
      cites: card.querySelectorAll('.cite').length,
      basis: [...card.querySelectorAll('.basis-item')].map((row) => row.dataset.pageId),
    };
  }, LAST_CARD);
  assert(fact.steps >= 1, '事实题没有分步答案');
  assert(fact.cites >= 1, '事实题答案没有引用');
  assert(fact.basis.length >= 1, '事实题没有依据页面');
  assertEqual(bodies.length, 1, '事实题应只发一次 /ask');
  assertEqual(bodies[0]?.mode, 'library', '事实题请求的 mode 不是 library');
  assert(!bodies[0]?.history || bodies[0].history.length === 0, '事实题不应携带历史');

  // 「讲通俗一些」：上一轮依据要按 id + contentHash 继承过来，答案用 explanation 段落。
  await ask(page, '讲通俗一些');
  await page.waitForFunction(
    (selector) => {
      const card = document.querySelector(selector);
      return Boolean(card && card.classList.contains('is-ok') && card.querySelector('.explanation-item'));
    },
    { timeout: 20000 },
    LAST_CARD,
  );

  const explain = await page.evaluate((selector) => {
    const card = document.querySelector(selector);
    return {
      items: [...card.querySelectorAll('.explanation-item')].map((item) => ({
        text: item.querySelector('.explanation-text')?.textContent.trim() || '',
        cites: [...item.querySelectorAll('.cite')].map((chip) => chip.dataset.cite),
        analogy: item.querySelector('.analogy-badge')?.textContent.trim() || '',
      })),
      steps: card.querySelectorAll('.steps li').length,
      basis: [...card.querySelectorAll('.basis-item')].map((row) => row.dataset.pageId),
      inheritedMarks: card.querySelectorAll('.basis-inherited-mark').length,
      inheritedNote: card.querySelector('.basis-inherited')?.textContent.trim() || '',
      pending: card.classList.contains('is-pending'),
    };
  }, LAST_CARD);

  assertEqual(explain.pending, false, '通俗解释结束后卡片仍停在「提问中」');
  assert(explain.items.length >= 2, '通俗解释的段落太少：' + explain.items.length);
  const grounded = explain.items.filter((item) => !item.analogy);
  assert(grounded.length >= 1, '通俗解释里没有带依据的段落');
  for (const item of grounded) {
    assert(item.text.length > 0, '通俗解释里有空段落');
    assert(item.cites.length >= 1, '带依据的解释段落没有引用：' + item.text);
    for (const id of item.cites) {
      assert(explain.basis.includes(id), `解释段落引用了不在依据里的页面：${id}`);
    }
  }
  const analogy = explain.items.find((item) => item.analogy);
  assert(analogy, '通俗解释里没有标出「类比」段落');
  assertEqual(analogy.analogy, '类比', '类比段落的角标文字不对：' + analogy.analogy);
  assertEqual(analogy.cites.length, 0, '类比段落不应带事实引用');
  assert(explain.inheritedMarks >= 1, '依据列表里没有标出「继承」的页面');
  assert(explain.inheritedNote.includes('继承'), '依据区没有提示「包含继承的依据页面」：' + explain.inheritedNote);

  // 追问请求必须带回上一轮的问题与依据（含 contentHash），否则后端无法校验继承。
  assertEqual(bodies.length, 2, '通俗解释没有单独发一次 /ask');
  const followupBody = bodies[1];
  assertEqual(followupBody?.mode, 'library', '通俗解释请求的 mode 不是 library');
  assert(Array.isArray(followupBody?.history) && followupBody.history.length === 1, '通俗解释没有带上上一轮历史');
  assertEqual(followupBody.history[0]?.question, QUESTION, '历史里的问题不对');
  const historyBasis = Array.isArray(followupBody.history[0]?.basis) ? followupBody.history[0].basis : [];
  assert(historyBasis.length === fact.basis.length, '历史里的依据页面数与上一轮不一致');
  for (const pageBasis of historyBasis) {
    assert(fact.basis.includes(pageBasis.id), '历史依据里多出了上一轮没有的页面：' + pageBasis.id);
    assert(
      typeof pageBasis.contentHash === 'string' && pageBasis.contentHash.length > 0,
      '历史依据缺少 contentHash：' + pageBasis.id,
    );
  }

  // 复制解释：走的是 answerMarkdown 的 explanation 分支（与 A12 的 steps 分支不同），
  // 引用与依据页同样要拼进 Markdown，且不能误用「答案」小节。
  const copyable = await page.evaluate((selector) => {
    const card = document.querySelector(selector);
    const groundedRow = [...(card?.querySelectorAll('.explanation-item') || [])].find(
      (item) => item.querySelectorAll('.cite').length > 0,
    );
    return {
      chips: [...(groundedRow?.querySelectorAll('.cite') || [])].map((chip) => ({
        id: chip.dataset.cite,
        title: chip.textContent.trim(),
      })),
      basis: [...(card?.querySelectorAll('.basis-item') || [])].map((row) => ({
        id: row.dataset.pageId,
        title: row.querySelector('.basis-name')?.textContent.trim() || '',
      })),
      itemText: groundedRow?.querySelector('.explanation-text')?.textContent.trim() || '',
    };
  }, LAST_CARD);
  assert(copyable.chips.length >= 1, '通俗解释里没有可复制的引用');
  assert(copyable.itemText.length > 0, '通俗解释里没有可复制的段落正文');
  assert(copyable.basis.length >= 1, '通俗解释没有可复制的依据页');

  await stubClipboard(page);
  await page.click(`${LAST_CARD} [data-copy-answer]`);
  await waitToast(page, '已复制问答 Markdown');
  const explainMarkdown = await readCopiedMarkdown(page);
  assert(
    explainMarkdown.startsWith('# 讲通俗一些'),
    '复制的解释 Markdown 没有以问题为标题：' + explainMarkdown.slice(0, 40),
  );
  assert(explainMarkdown.includes('## 解释'), '复制的解释 Markdown 没有「解释」小节');
  assert(!explainMarkdown.includes('## 答案'), '解释答案不应复制出「答案」小节');
  assert(explainMarkdown.includes(copyable.itemText), '复制的解释 Markdown 缺少段落正文');
  assert(explainMarkdown.includes('（依据：'), '复制的解释 Markdown 里引用没有拼成「（依据：…）」');
  for (const chip of copyable.chips) {
    assert(
      explainMarkdown.includes(`${chip.title} (${chip.id})`),
      `复制的解释 Markdown 缺少引用页「${chip.title} (${chip.id})」`,
    );
  }
  assert(explainMarkdown.includes('## 依据页面'), '复制的解释 Markdown 没有「依据页面」小节');
  for (const pageBasis of copyable.basis) {
    assert(
      explainMarkdown.includes(`- ${pageBasis.title} (${pageBasis.id})`),
      `复制的解释 Markdown 缺少依据页「${pageBasis.title} (${pageBasis.id})」`,
    );
  }
  assert(!explainMarkdown.includes('undefined'), '复制的解释 Markdown 里有 undefined');

  // 解释里的引用也能点开对应页面。
  const citeId = grounded.find((item) => item.cites.length)?.cites[0];
  assert(citeId, '通俗解释里没有可点的引用 chip');
  const clicked = await page.evaluate(
    ({ selector, id }) => {
      const card = document.querySelector(selector);
      const chip = [...(card?.querySelectorAll('.explanation-item .cite') || [])].find(
        (item) => item.dataset.cite === id,
      );
      chip?.click();
      return Boolean(chip);
    },
    { selector: LAST_CARD, id: citeId },
  );
  assert(clicked, '通俗解释里的引用 chip 不存在：' + citeId);
  await page.waitForFunction((id) => wikiBrain.detail.isOpen() && wikiBrain.detail.current()?.id === id, { timeout: 12000 }, citeId);

  await ctx.shot('19-ask-explain.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── A10 概括：当前页数与类型分布 ─────────────────────────

async function flowAskSummary(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  const bodies = recordAskBodies(page);
  // 与 `lib/host/wiki.js` 的 PAGE_TYPES 一致：真 bundle 的 stats.byType 会为每个类型留一行（含 0 页类型），
  // 前端概括卡片照单渲染，所以这里也按全部类型核对；e2e 只断言界面契约，不 import lib/。
  const PAGE_TYPES = ['Source', 'Entity', 'Concept', 'Procedure', 'Case', 'Overview'];

  await ask(page, '概括一下这个知识库');
  await page.waitForSelector(`${LAST_CARD} .catalog-summary`, { timeout: 20000 });

  const info = await page.evaluate(
    (selector, types) => {
      const card = document.querySelector(selector);
      const labelToType = new Map(
        [...document.querySelectorAll('#legend button[data-type]')].map((button) => [
          button.textContent.trim(),
          button.dataset.type,
        ]),
      );
      const counts = {};
      for (const node of wikiBrain.nodes) counts[node.type] = (counts[node.type] || 0) + 1;
      const stats = [...card.querySelectorAll('.catalog-stat')].map((item) => item.textContent.trim());
      return {
        title: card.querySelector('.catalog-title')?.textContent.trim() || '',
        description: card.querySelector('.catalog-description')?.textContent.trim() || '',
        stats,
        pageStat: stats.find((text) => /^页面 \d+$/.test(text)) || '',
        typeStats: stats.filter((text) => !/^页面 \d+$/.test(text)),
        counts,
        labelToType: [...labelToType],
        typeLabels: Object.fromEntries(types.map((type) => [type, wikiBrain.typeLabel(type)])),
        nodeCount: wikiBrain.nodes.length,
        kbTitle: document.getElementById('kb-title')?.textContent.trim() || '',
        explanations: card.querySelectorAll('.explanation-item').length,
        basisRows: card.querySelectorAll('.basis-item').length,
      };
    },
    LAST_CARD,
    PAGE_TYPES,
  );

  assert(info.title.length > 0, '概括卡片没有标题');
  assertEqual(info.title, info.kbTitle, '概括卡片的标题与当前知识库名不一致');
  assert(info.description.length > 0, '概括卡片没有目录说明');
  assert(info.pageStat, '概括卡片没有显示当前页数：' + JSON.stringify(info.stats));
  const shownPages = Number(info.pageStat.replace('页面 ', ''));
  assertEqual(shownPages, info.nodeCount, '概括的页数与星图当前页数不一致');

  // 目录必须按真实 bundle 的形状显示**全部** PAGE_TYPES（含 0 值行）；星图图例则只列有页面的类型。
  const typeByLabel = new Map(Object.entries(info.typeLabels).map(([type, label]) => [label, type]));
  assertEqual(
    info.typeStats.length,
    PAGE_TYPES.length,
    '概括的类型项数应覆盖全部 PAGE_TYPES（含 0 值行）：' + JSON.stringify(info.typeStats),
  );
  assertEqual(
    info.labelToType.length,
    Object.keys(info.counts).length,
    '星图图例应只列有页面的类型',
  );
  let sum = 0;
  let typesInUse = 0;
  for (const text of info.typeStats) {
    const matched = /^(.+) (\d+)$/.exec(text);
    assert(matched, '类型分布文案不对：' + text);
    const [, label, rawCount] = matched;
    const type = typeByLabel.get(label);
    assert(type, `类型分布里的「${label}」不是 PAGE_TYPES 的界面文案`);
    const count = Number(rawCount);
    assertEqual(count, info.counts[type] || 0, `「${label}」的页数与星图不一致`);
    if (count > 0) typesInUse += 1;
    sum += count;
  }
  assertEqual(sum, shownPages, '各类型页数之和与总页数不一致');
  assertEqual(typesInUse, Object.keys(info.counts).length, '有页面的类型数与星图里的类型数不一致');
  assert(info.explanations >= 1, '概括没有给出可引用的说明段落');
  assert(info.basisRows >= 1, '概括没有给出代表页面作为依据');
  assertEqual(bodies[0]?.mode, 'library', '概括请求的 mode 不是 library');

  await ctx.shot('20-ask-summary.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── A11 资料不足 / 没检索到 → 用通用知识解释 ─────────────────────────

async function flowAskGeneral(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  const bodies = recordAskBodies(page);
  const LABEL = '通用知识解释 · 未经本知识库核验';

  // ① 资料不足：不自动切通用，必须用户点按钮。
  await ask(page, '资料不足时怎么办');
  await waitLastAnswer(page, 'insufficient');
  await waitAskIdle(page);
  const before = await page.evaluate((selector) => {
    const card = document.querySelector(selector);
    return {
      general: card.classList.contains('is-general'),
      button: Boolean(card.querySelector('[data-ask-general]')),
      label: card.querySelector('.answer-mode-label')?.textContent.trim() || '',
    };
  }, LAST_CARD);
  assertEqual(before.general, false, '资料不足时不应自动进入通用模式');
  assert(before.button, '资料不足时没有「用通用知识解释」按钮');
  assertEqual(before.label, '', '资料不足时已经显示了通用标签');

  await page.click(`${LAST_CARD} [data-ask-general]`);
  await page.waitForFunction(
    (selector) => document.querySelector(selector)?.classList.contains('is-general'),
    { timeout: 20000 },
    LAST_CARD,
  );
  const general = await page.evaluate((selector) => {
    const card = document.querySelector(selector);
    return {
      label: card.querySelector('.answer-mode-label')?.textContent.trim() || '',
      text: card.querySelector('.general-text')?.textContent.trim() || '',
      generalButton: Boolean(card.querySelector('[data-ask-general]')),
      copy: Boolean(card.querySelector('[data-copy-answer]')),
      basisRows: card.querySelectorAll('.basis-item').length,
      isOk: card.classList.contains('is-ok'),
    };
  }, LAST_CARD);
  assertEqual(general.label, LABEL, '通用解释的来源标签不对');
  assert(general.text.length > 0, '通用解释没有正文');
  assertEqual(general.generalButton, false, '通用解释里仍有关闭不掉的「用通用知识解释」按钮');
  assert(general.copy, '通用解释没有「复制 Markdown」按钮');
  assertEqual(general.basisRows, 0, '通用解释不应显示知识库依据');
  assertEqual(general.isOk, true, '通用解释的结论不是 ok');
  assertEqual(bodies.at(-1)?.mode, 'general', '点「用通用知识解释」没有以 general 模式请求');
  assertEqual(bodies.at(-1)?.question, '资料不足时怎么办', '通用解释没有保留原问题');

  // ② 复制通用解释：固定来源说明要进 Markdown。
  await stubClipboard(page);
  await page.click(`${LAST_CARD} [data-copy-answer]`);
  await waitToast(page, '已复制问答 Markdown');
  const generalMarkdown = await readCopiedMarkdown(page);
  assert(generalMarkdown.includes('> 通用知识回答：未经本知识库核验，请自行核对。'), '复制的通用解释缺少来源声明');
  assert(generalMarkdown.includes('## 通用知识解释'), '复制的通用解释缺少「通用知识解释」小节');
  assert(generalMarkdown.includes(general.text), '复制的通用解释与页面正文不一致');
  assert(!generalMarkdown.includes('## 依据页面'), '通用解释不应该复制出依据页面');

  // ③ 没检索到：同样可以点「用通用知识解释」。
  await ask(page, '没有这个页面');
  await waitLastAnswer(page, 'not_found');
  await waitAskIdle(page);
  const notFoundButton = await page.evaluate((selector) => Boolean(document.querySelector(selector)?.querySelector('[data-ask-general]')), LAST_CARD);
  assert(notFoundButton, '没检索到时没有「用通用知识解释」按钮');

  await page.click(`${LAST_CARD} [data-ask-general]`);
  await page.waitForFunction(
    (selector) => document.querySelector(selector)?.classList.contains('is-general'),
    { timeout: 20000 },
    LAST_CARD,
  );
  const notFoundGeneral = await page.evaluate((selector) => {
    const card = document.querySelector(selector);
    return {
      label: card.querySelector('.answer-mode-label')?.textContent.trim() || '',
      text: card.querySelector('.general-text')?.textContent.trim() || '',
    };
  }, LAST_CARD);
  assertEqual(notFoundGeneral.label, LABEL, '没检索到时通用解释的来源标签不对');
  assert(notFoundGeneral.text.length > 0, '没检索到时通用解释没有正文');
  assertEqual(bodies.at(-1)?.mode, 'general', '没检索到时没有以 general 模式请求');
  assertEqual(bodies.at(-1)?.question, '没有这个页面', '没检索到时通用解释没有保留原问题');
  await waitAskIdle(page);
  assertEqual(await page.evaluate(() => document.getElementById('ask-input').disabled), false, '通用解释结束后输入框仍禁用');

  await ctx.shot('21-ask-general.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── A12 复制 Markdown：正文含引用与依据页 ─────────────────────────

async function flowCopyMarkdown(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  const QUESTION = '显存打满为什么会发生';

  await ask(page, QUESTION);
  await waitLastAnswer(page, 'ok');
  const expected = await page.evaluate((selector) => {
    const card = document.querySelector(selector);
    const step = card.querySelector('.steps li');
    return {
      stepText: step?.querySelector('.step-text')?.textContent.trim() || '',
      chips: [...(step?.querySelectorAll('.cite') || [])].map((chip) => ({
        id: chip.dataset.cite,
        title: chip.textContent.trim(),
      })),
      basis: [...card.querySelectorAll('.basis-item')].map((row) => ({
        id: row.dataset.pageId,
        title: row.querySelector('.basis-name')?.textContent.trim() || '',
      })),
    };
  }, LAST_CARD);
  assert(expected.stepText.length > 0, '答案第一步没有正文');
  assert(expected.chips.length >= 1, '答案第一步没有引用 chip');
  assert(expected.basis.length >= 1, '答案没有依据页');

  await stubClipboard(page);
  await page.click(`${LAST_CARD} [data-copy-answer]`);
  await waitToast(page, '已复制问答 Markdown');
  const markdown = await readCopiedMarkdown(page);

  assert(markdown.startsWith(`# ${QUESTION}`), '复制的 Markdown 没有以问题为标题：' + markdown.slice(0, 60));
  assert(markdown.includes('## 答案'), '复制的 Markdown 没有「答案」小节');
  assert(markdown.includes(expected.stepText), '复制的 Markdown 缺少答案正文');
  assert(markdown.includes('（依据：'), '复制的 Markdown 里引用没有拼成「（依据：…）」');
  for (const chip of expected.chips) {
    assert(
      markdown.includes(`${chip.title} (${chip.id})`),
      `复制的 Markdown 缺少引用页「${chip.title} (${chip.id})」`,
    );
  }
  assert(markdown.includes('## 依据页面'), '复制的 Markdown 没有「依据页面」小节');
  for (const pageBasis of expected.basis) {
    assert(
      markdown.includes(`- ${pageBasis.title} (${pageBasis.id})`),
      `复制的 Markdown 缺少依据页「${pageBasis.title} (${pageBasis.id})」`,
    );
  }
  assert(!markdown.includes('undefined'), '复制的 Markdown 里有 undefined');
  assert(!markdown.includes('(null)'), '复制的 Markdown 里有 null 页面 ID');

  await ctx.shot('22-ask-copy.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── A13 历史会话恢复后可继续追问 ─────────────────────────

async function flowAskHistoryRestore(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  const bodies = recordAskBodies(page);
  const QUESTION = '显存打满的触发条件是什么';

  // 先问一轮，等会话真的落盘（防抖 800ms）再新建会话。
  const saved = page.waitForResponse(
    (response) => {
      try {
        return (
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname.endsWith('/api/wiki-brain/ask/sessions')
        );
      } catch {
        return false;
      }
    },
    { timeout: 20000 },
  );
  await ask(page, QUESTION);
  await waitLastAnswer(page, 'ok');
  const original = await page.evaluate((selector) => {
    const card = document.querySelector(selector);
    return {
      userText: document.querySelector('#ask-log .ask-round:last-child .msg-user')?.textContent.trim() || '',
      basis: [...card.querySelectorAll('.basis-item')].map((row) => row.dataset.pageId),
    };
  }, LAST_CARD);
  assertEqual(original.userText, QUESTION, '首轮没有回显问题');
  assert(original.basis.length >= 1, '首轮没有依据页面');
  const saveResponse = await saved;
  assert(saveResponse.ok(), '会话记录保存失败：HTTP ' + saveResponse.status());

  // 归档当前会话 → 打开历史 → 恢复刚才那一轮。
  await page.click('#ask-new');
  await waitToast(page, '已新建会话');
  await page.click('#ask-history');
  await page.waitForSelector('#ask-sessions:not([hidden])', { timeout: 8000 });
  await page.waitForFunction(
    (question) =>
      [...document.querySelectorAll('#ask-sessions .ai-session-row')].some((row) =>
        (row.querySelector('.ai-session-title')?.textContent || '').includes(question),
      ),
    { timeout: 12000 },
    QUESTION,
  );
  const sessionId = await page.evaluate((question) => {
    const row = [...document.querySelectorAll('#ask-sessions .ai-session-row')].find((item) =>
      (item.querySelector('.ai-session-title')?.textContent || '').includes(question),
    );
    const id = row?.dataset.sessionId || null;
    row?.querySelector('.ai-session-open')?.click();
    return id;
  }, QUESTION);
  assert(sessionId, '历史会话列表里找不到刚保存的会话');
  await page.waitForFunction(() => document.getElementById('ask-sessions')?.hidden === true, { timeout: 8000 });
  await page.waitForFunction(
    () => {
      const rounds = [...document.querySelectorAll('#ask-log .ask-round')];
      const last = rounds[rounds.length - 1];
      return Boolean(
        rounds.length === 1 &&
          last?.querySelector('.msg-user')?.textContent.trim() &&
          last.querySelector('.msg-ai.answer:not(.is-pending)'),
      );
    },
    { timeout: 15000 },
  );

  const restored = await page.evaluate(() => {
    const rounds = [...document.querySelectorAll('#ask-log .ask-round')];
    const last = rounds[rounds.length - 1];
    const card = last.querySelector('.msg-ai.answer');
    return {
      rounds: rounds.length,
      userText: last.querySelector('.msg-user')?.textContent.trim() || '',
      basis: [...card.querySelectorAll('.basis-item')].map((row) => row.dataset.pageId),
      steps: card.querySelectorAll('.steps li').length,
      cites: card.querySelectorAll('.cite').length,
      copyButton: Boolean(card.querySelector('[data-copy-answer]')),
    };
  });
  assertEqual(restored.rounds, 1, '恢复历史会话后渲染了多余的轮次');
  assertEqual(restored.userText, QUESTION, '恢复后的用户问题不对');
  assertEqual(restored.basis.length, original.basis.length, '恢复后的依据页数与保存前不一致');
  assert(restored.steps >= 1, '恢复后的答案没有分步内容');
  assert(restored.cites >= 1, '恢复后的答案没有引用');
  assert(restored.copyButton, '恢复后的答案没有「复制 Markdown」按钮');

  // 恢复后继续追问：请求必须带上恢复出来的历史（问题 + 依据）。
  await ask(page, '那为什么会出现显存打满');
  await waitLastAnswer(page, 'ok');
  const followup = await page.evaluate((selector) => {
    const card = document.querySelector(selector);
    const rounds = [...document.querySelectorAll('#ask-log .ask-round')];
    return {
      rounds: rounds.length,
      userText: rounds[rounds.length - 1]?.querySelector('.msg-user')?.textContent.trim() || '',
      steps: card.querySelectorAll('.steps li').length,
      explanation: card.querySelectorAll('.explanation-item').length,
      cites: card.querySelectorAll('.cite').length,
      firstUser: rounds[0]?.querySelector('.msg-user')?.textContent.trim() || '',
    };
  }, LAST_CARD);
  assertEqual(followup.rounds, 2, '追问后不是两轮问答');
  assert(followup.userText.includes('那为什么'), '追问没有回显');
  assertEqual(followup.firstUser, QUESTION, '追问把恢复的首轮挤掉了');
  assert(followup.steps + followup.explanation >= 1, '追问没有给出答案内容');
  assert(followup.cites >= 1, '追问答案没有引用');

  const followupBody = bodies.at(-1);
  assertEqual(followupBody?.mode, 'library', '追问请求的 mode 不是 library');
  const prior = Array.isArray(followupBody?.history)
    ? followupBody.history.find((item) => item?.question === QUESTION)
    : null;
  assert(prior, '追问请求没有带上恢复出来的历史问题');
  assertEqual(prior.verdict, 'ok', '历史里的上一轮结论不对');
  assert(Array.isArray(prior.basis) && prior.basis.length >= 1, '历史里的上一轮依据丢了');
  for (const pageBasis of prior.basis) {
    assert(
      typeof pageBasis.contentHash === 'string' && pageBasis.contentHash.length > 0,
      '恢复会话后追问缺少 contentHash：' + pageBasis.id,
    );
  }

  await ctx.shot('23-ask-history-restore.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── A14 新实体追问检索不到：不能继承上一轮依据 ─────────────────────────

async function flowFollowupUnknownEntity(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  const bodies = recordAskBodies(page);
  const QUESTION = '显存打满怎么排查';

  await ask(page, QUESTION);
  await waitLastAnswer(page, 'ok');
  const first = await page.evaluate((selector) => {
    const card = document.querySelector(selector);
    return {
      basis: [...card.querySelectorAll('.basis-item')].map((row) => row.dataset.pageId),
      lit: [...wikiBrain.state.lit],
    };
  }, LAST_CARD);
  assert(first.basis.length >= 1, '首轮事实题没有依据页面');
  assert(first.lit.length >= 1, '首轮事实题没有点亮依据页面');

  // 「那 GQA 呢」点明了一个知识库里不存在的新实体：必须 not_found 且依据为空。
  await ask(page, '那 GQA 呢');
  await waitLastAnswer(page, 'not_found');
  const followup = await page.evaluate((selector) => {
    const card = document.querySelector(selector);
    return {
      basisRows: card.querySelectorAll('.basis-item').length,
      inheritedMarks: card.querySelectorAll('.basis-inherited-mark').length,
      inheritedNote: card.querySelector('.basis-inherited')?.textContent.trim() || '',
      verdict: card.querySelector('.verdict')?.textContent.trim() || '',
      note: card.querySelector('.answer-note')?.textContent.trim() || '',
      lit: [...wikiBrain.state.lit],
      dimmed: wikiBrain.graph.dimmedCount(),
    };
  }, LAST_CARD);
  assert(followup.verdict.includes('没检索到相关页面'), '新实体不存在时没有显示「没检索到」：' + followup.verdict);
  assertEqual(followup.basisRows, 0, '新实体检索不到时仍显示了上一轮依据页');
  assertEqual(followup.inheritedMarks, 0, '新实体检索不到时仍标出了「继承」');
  assertEqual(followup.inheritedNote, '', '新实体检索不到时仍提示「包含继承的依据页面」');
  assert(followup.note.includes('GQA'), '新实体检索不到时说明里没有点名缺失的实体：' + followup.note);
  assertEqual(followup.lit.length, 0, '新实体检索不到时星图上仍点亮了上一轮页面');
  assertEqual(followup.dimmed, 0, '新实体检索不到时星图被压暗了');

  // 请求体里确实带回了上一轮依据（含 contentHash）——夹具若不是按实体判缺失，就会拿它冒充证据。
  const body = bodies.at(-1);
  assertEqual(body?.question, '那 GQA 呢', '新实体追问没有回显问题');
  assertEqual(body?.mode, 'library', '新实体追问的 mode 不是 library');
  const prior = Array.isArray(body?.history) ? body.history.find((item) => item?.question === QUESTION) : null;
  assert(prior, '新实体追问没有带上上一轮历史');
  assert(Array.isArray(prior.basis) && prior.basis.length >= 1, '新实体追问的历史里没有上一轮依据');
  assertEqual(prior.basis.length, first.basis.length, '新实体追问的历史依据数与首轮不一致');
  for (const pageBasis of prior.basis) {
    assert(first.basis.includes(pageBasis.id), '历史依据里多出了首轮没有的页面：' + pageBasis.id);
    assert(
      typeof pageBasis.contentHash === 'string' && pageBasis.contentHash.length > 0,
      '新实体追问的历史依据缺少 contentHash：' + pageBasis.id,
    );
  }

  await ctx.shot('24-ask-followup-unknown-entity.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── 装配 ─────────────────────────

const ASK_FLOWS = [
  { id: 'A1', name: 'A1 正常问答：依据先亮、分步答案、引用可点、token 用量', run: flowAskOk },
  { id: 'A2', name: 'A2 资料不足：拒答卡片 + 缺什么列表 + 图上不点亮', run: flowAskInsufficient },
  { id: 'A3', name: 'A3 矛盾：红色卡片引两边原话、「在图中查看」点亮两边', run: flowAskConflict },
  { id: 'A4', name: 'A4 没检索到：提示 + 导入建议 + 不点亮', run: flowAskNotFound },
  { id: 'A5', name: 'A5 错误事件：错误卡片 + 重试可用', run: flowAskError },
  { id: 'A6', name: 'A6 标记已复核：首次输入姓名 → 信号灯黄变绿', run: flowVerify },
  { id: 'A7', name: 'A7 历史 → diff → 回滚：正文与复核记录恢复', run: flowHistoryRollback },
  { id: 'A8', name: 'A8 退役后节点标灰、删除后节点消失', run: flowRetireDelete },
  { id: 'A9', name: 'A9 事实题 →「讲通俗一些」：解释段落带引用、依据继承', run: flowAskExplain },
  { id: 'A10', name: 'A10 概括：当前页数 + 类型分布与星图一致', run: flowAskSummary },
  { id: 'A11', name: 'A11 资料不足 / 没检索到 →「用通用知识解释」+ 固定来源标签', run: flowAskGeneral },
  { id: 'A12', name: 'A12 复制 Markdown：正文引用与依据页都在', run: flowCopyMarkdown },
  { id: 'A13', name: 'A13 历史会话恢复后继续追问：问题与依据一并带回', run: flowAskHistoryRestore },
  { id: 'A14', name: 'A14 新实体追问检索不到：不继承上一轮依据', run: flowFollowupUnknownEntity },
];

export async function runAsk({ browser, baseUrl, outDir, only = null, log = () => {} }) {
  const flows = only
    ? ASK_FLOWS.filter((flow) => flow.id === only || flow.name.includes(only) || flow.id.endsWith(only))
    : ASK_FLOWS;
  if (!flows.length) return [];

  const results = [];
  for (const [index, flow] of flows.entries()) {
    const startedAt = Date.now();
    const pages = [];
    const shots = [];
    const ctx = {
      browser,
      baseUrl,
      outDir,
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
      result = {
        id: flow.id,
        name: flow.name,
        ok: false,
        ms: Date.now() - startedAt,
        error: error?.message || String(error),
        shots,
      };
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
  }
  return results;
}

export { ASK_FLOWS };
