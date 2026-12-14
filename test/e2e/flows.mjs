// e2e 流程（B2b）：资料导入、待确认队列、设置面板（含回收站）。
//
// 与 shell.mjs / ask.mjs 相同的约定：每个流程自己开页面、装监听，跑完关掉；
// 失败不中断后续流程。由 run.mjs 调用，返回 [{ id, name, ok, ms, error, shots }]。
// 只依赖夹具（fixture-server.mjs）和 web/app.js，不碰 lib/。

import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';

const VIEWPORT = { width: 1600, height: 900 };
const IMPORT_FILE = 'raw/案例-2026-0518.md';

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
  await delay(900);
  // 等初始取景动画停下来，避免截图抓在镜头运动中间。
  let previous = null;
  let stable = 0;
  const started = Date.now();
  while (Date.now() - started < 8000) {
    const distance = await page.evaluate(() => (window.wikiBrain ? window.wikiBrain.graph.cameraDistance() : 0));
    if (previous != null && Math.abs(previous - distance) < 0.5) {
      stable += 1;
      if (stable >= 2) break;
    } else {
      stable = 0;
    }
    previous = distance;
    await delay(200);
  }
}

function assertNoConsoleErrors(errors, { ignore = [] } = {}) {
  const real = errors.filter((text) => !ignore.some((pattern) => pattern.test(text)));
  assert(real.length === 0, '有 console / page 错误：\n  ' + real.join('\n  '));
}

// ───────────────────────── 交互 ─────────────────────────

async function openPanel(page, name) {
  await page.click(`.rail-btn[data-nav="${name}"]`);
  await page.waitForSelector(`#panel-${name}:not([hidden])`, { timeout: 8000 });
  await page.waitForFunction(
    (panel) => {
      const mount = document.getElementById(`${panel}-mount`);
      return Boolean(mount && mount.children.length > 0);
    },
    { timeout: 12000 },
    name,
  );
}

async function openImportPanel(page) {
  await openPanel(page, 'import');
  await page.waitForSelector('#import-mount .raw-item', { timeout: 12000 });
}

/**
 * 勾选一份资料（`.raw-check`）。本轮改造后单份操作并入批量条：
 * 勾选 → `[data-act="batch-preview"]` / `[data-act="batch-write"]`。
 */
async function checkRawFile(page, filePath = IMPORT_FILE) {
  const selector = `#import-mount .raw-check[data-path="${filePath}"]`;
  await page.click(selector);
  await page.waitForFunction(
    (target) => document.querySelector(target)?.checked === true,
    { timeout: 5000 },
    selector,
  );
}

/** 清掉批量勾选；全选按钮只影响待编译项，故逐项取消以覆盖混合状态。 */
async function clearRawChecks(page) {
  const selectors = await page.$$eval('#import-mount .raw-check:checked', (boxes) =>
    boxes.map((box) => `.raw-check[data-path="${box.dataset.path}"]`),
  );
  for (const selector of selectors) await page.click(`#import-mount ${selector}`);
  await page.waitForFunction(
    () => [...document.querySelectorAll('#import-mount .raw-check')].every((box) => !box.checked),
    { timeout: 5000 },
  );
}

/** 点文件行本身 = 在 `#doc-viewer` 里看这份资料（不再是「单份预览」）。 */
async function openRawDoc(page, filePath = IMPORT_FILE) {
  await page.click(`#import-mount .raw-pick[data-path="${filePath}"]`);
  await page.waitForSelector('#doc-viewer:not([hidden])', { timeout: 10000 });
  await page.waitForFunction(
    () => (document.querySelector('#doc-viewer .docview-body')?.textContent || '').trim().length > 20,
    { timeout: 10000 },
  );
}

/** `#doc-viewer` 的内容快照（资料与待确认共用这一块面板）。 */
function docViewerInfo(page) {
  return page.evaluate(() => {
    const viewer = document.getElementById('doc-viewer');
    return {
      open: Boolean(viewer && !viewer.hidden),
      title: document.querySelector('#doc-viewer .docview-title')?.textContent.trim() || '',
      meta: document.querySelector('#doc-viewer .docview-meta')?.textContent.trim() || '',
      textLen: (document.querySelector('#doc-viewer .docview-body')?.textContent || '').trim().length,
      hasVerify: Boolean(document.querySelector('#doc-viewer [data-act="verify-here"]')),
      hasOpenDetail: Boolean(document.querySelector('#doc-viewer [data-act="open-detail"]')),
      drawerOpen: Boolean(window.wikiBrain?.detail?.isOpen?.()),
    };
  });
}

/** 点批量条的「预览」，等计划结果（`expected` 行）渲染完。 */
async function previewBatch(page, expected) {
  await page.click('#import-mount [data-act="batch-preview"]');
  await page.waitForFunction(
    (count) => {
      const box = document.querySelector('#import-mount .batch-box');
      if (!box || box.hidden) return false;
      const summary = box.querySelector('.result-summary')?.textContent.trim() || '';
      return /^计划 \d+ 份/.test(summary) && box.querySelectorAll('.batch-row').length === count;
    },
    { timeout: 30000 },
    expected,
  );
}

/** 点批量条的「写入」，等写入结果（`expected` 行）渲染完。 */
async function writeBatch(page, expected) {
  await page.click('#import-mount [data-act="batch-write"]');
  await page.waitForFunction(
    (count) => {
      const box = document.querySelector('#import-mount .batch-box');
      if (!box || box.hidden) return false;
      const summary = box.querySelector('.result-summary')?.textContent.trim() || '';
      return /^写入 \d+ 份/.test(summary) && box.querySelectorAll('.batch-row').length === count;
    },
    { timeout: 60000 },
    expected,
  );
}

/** raw 列表里某个文件的徽标文案（已编译 / 待编译）。 */
function rawBadge(page, filePath = IMPORT_FILE) {
  return page.evaluate(
    (target) =>
      document.querySelector(`#import-mount .raw-item[data-path="${target}"] .raw-badge`)?.textContent.trim() || '',
    filePath,
  );
}

async function waitToast(page, text) {
  await page.waitForFunction(
    (expected) => [...document.querySelectorAll('#toast-layer .toast')].some((item) => item.textContent.includes(expected)),
    { timeout: 12000 },
    text,
  );
}

/** 调夹具的测试专用接口（`/__fixture__/…`，不是 `/api/wiki-brain`）。 */
async function fixturePost(page, pathname, body) {
  return page.evaluate(
    async (target, payload) => {
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      });
      return res.json();
    },
    pathname,
    body,
  );
}

/** 当前页发往 `/api/wiki-brain/` 的请求数（用于断言"隐藏时不轮询"）。 */
function apiRequestCount(requests) {
  return requests.filter((url) => url.includes('/api/wiki-brain/')).length;
}

// ───────────────────────── P1 资料面板：raw 列表 ─────────────────────────

async function flowImportList(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  await openImportPanel(page);

  const info = await page.evaluate(() => ({
    count: document.querySelectorAll('#import-mount .raw-item').length,
    items: [...document.querySelectorAll('#import-mount .raw-item')].map((item) => ({
      path: item.dataset.path,
      name: item.querySelector('.raw-name')?.textContent.trim() || '',
      meta: item.querySelector('.raw-meta')?.textContent.trim() || '',
      badge: item.querySelector('.raw-badge')?.textContent.trim() || '',
      ingested: item.querySelector('.raw-badge')?.dataset.ingested,
    })),
    refresh: Boolean(document.querySelector('#import-mount [data-act="refresh-raw"]')),
    empty: document.querySelector('#import-mount .panel-empty')?.hidden ?? true,
  }));

  assertEqual(info.count, 3, 'raw/ 列表文件数不对');
  assert(info.refresh, '资料面板缺少「刷新」按钮');
  assert(info.empty, '有文件时仍然显示空列表引导');
  for (const item of info.items) {
    assert(item.path.startsWith('raw/'), '文件路径不在 raw/ 下：' + item.path);
    assert(item.name.length > 0, '文件行缺少文件名');
    assertMatch(item.meta, /^\d+(\.\d+)? (B|KB|MB) · \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, '文件行的大小/修改时间格式不对');
  }
  const ingested = info.items.filter((item) => item.ingested === 'true');
  assertEqual(ingested.length, 1, '「已编译」标记数量不对');
  assertEqual(ingested[0].badge, '已编译', '已编译标记文案不对');
  assert(
    info.items.filter((item) => item.ingested === 'false').length === 2,
    '待编译标记数量不对',
  );
  assertEqual(
    info.items.filter((item) => item.ingested === 'false')[0].badge,
    '待编译',
    '待编译标记文案不对',
  );

  // 刷新按钮仍然列出同一批文件
  await page.click('#import-mount [data-act="refresh-raw"]');
  await page.waitForFunction(() => document.querySelectorAll('#import-mount .raw-item').length === 3, { timeout: 8000 });

  // 批量条：全选/取消全选合并成一个切换按钮，右侧是「预览 | 写入 | 删除」分段（删除是新增能力）。
  const batchUI = await page.evaluate(() => ({
    hint: (document.querySelector('#import-hint')?.textContent || '').replace(/\s+/g, ' ').trim(),
    path: document.querySelector('#import-raw-path')?.textContent.trim() || '',
    all: document.querySelector('#import-mount [data-act="batch-all"]')?.textContent.trim() || '',
    pressed: document.querySelector('#import-mount [data-act="batch-all"]')?.getAttribute('aria-pressed'),
    seg: [...document.querySelectorAll('#import-mount .batch-seg button')].map((button) => button.textContent.trim()),
    hasClear: Boolean(document.querySelector('#import-mount [data-act="batch-clear"]')),
  }));
  assert(/导入的文件会复制到/.test(batchUI.hint), '资料面板缺少导入路径/流程说明：' + batchUI.hint);
  assert(batchUI.path.length > 0, '资料面板没有显示 raw/ 路径');
  assertEqual(batchUI.all, '全选待编译', '批量条初始文案不是「全选待编译」');
  assertEqual(batchUI.pressed, 'false', '批量条初始 aria-pressed 不是 false');
  assertEqual(batchUI.seg.join('|'), '预览|写入|删除', '批量条分段按钮不对：' + batchUI.seg.join('|'));
  assertEqual(batchUI.hasClear, false, '批量条不该再有「清空」按钮');

  // 全选只勾待编译项，已经编译过的文件保持未勾选。
  await page.click('#import-mount [data-act="batch-all"]');
  await page.waitForFunction(
    () => document.querySelector('#import-mount [data-act="batch-all"]')?.textContent.trim() === '取消全选',
    { timeout: 5000 },
  );
  const selection = await page.evaluate(() => ({
    count: document.querySelector('#import-mount [data-batch-count]')?.textContent.trim() || '',
    checked: [...document.querySelectorAll('#import-mount .raw-check:checked')].map((box) => box.dataset.path),
    compiled: [...document.querySelectorAll('#import-mount .raw-item')]
      .filter((item) => item.querySelector('.raw-badge')?.dataset.ingested === 'true')
      .map((item) => item.dataset.path),
  }));
  assertEqual(selection.count, '已选 2 份', '全选待编译后计数不对：' + selection.count);
  assert(selection.compiled.every((path) => !selection.checked.includes(path)), '全选待编译不应勾选已编译资料');
  assertEqual(selection.checked.length, 2, '全选待编译应勾选所有未编译资料');

  // 删除确认对话框能打开、能取消（不真的删夹具文件）。
  await page.click('#import-mount [data-act="batch-delete"]');
  await page.waitForFunction(() => document.querySelector('.raw-del-dialog')?.hidden === false, { timeout: 5000 });
  const delHint = await page.evaluate(
    () => document.querySelector('.raw-del-hint')?.textContent.trim() || '',
  );
  assert(/已生成的页面会保留/.test(delHint), '删除确认没有写清「页面会保留」：' + delHint);
  await page.click('.raw-del-cancel');
  await page.waitForFunction(() => document.querySelector('.raw-del-dialog')?.hidden === true, { timeout: 5000 });

  await page.click('#import-mount [data-act="batch-all"]');
  await page.waitForFunction(
    () => document.querySelector('#import-mount [data-act="batch-all"]')?.textContent.trim() === '全选待编译',
    { timeout: 5000 },
  );

  await ctx.shot('19-import-raw.png');
  assertNoConsoleErrors(errors);
}

// ───────────── P2 预览：点行看原文 + 勾选后批量计划 ─────────────

async function flowImportPlan(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  await openImportPanel(page);

  // 本轮改造：单份「预览改动」链路已删除，面板里只剩批量条（预览 / 写入）。
  const before = await page.evaluate(() => ({
    planBoxes: document.querySelectorAll('#import-mount .plan-box').length,
    singlePreview: document.querySelectorAll('#import-mount [data-act="preview"]').length,
    singleWrite: document.querySelectorAll('#import-mount [data-act="write"]').length,
    previewDisabled: document.querySelector('#import-mount [data-act="batch-preview"]')?.disabled ?? false,
    writeDisabled: document.querySelector('#import-mount [data-act="batch-write"]')?.disabled ?? false,
    emph: document.querySelectorAll('#import-mount .panel-batch .is-emph').length,
    count: document.querySelector('#import-mount [data-batch-count]')?.textContent.trim() || '',
  }));
  assertEqual(before.planBoxes, 0, '面板里不该再有单份预览框（.plan-box）');
  assertEqual(before.singlePreview, 0, '面板里不该再有单份「预览」按钮');
  assertEqual(before.singleWrite, 0, '面板里不该再有单份「写入」按钮');
  assertEqual(before.previewDisabled, true, '没勾选时「预览」应当禁用');
  assertEqual(before.writeDisabled, true, '没勾选时「写入」应当禁用');
  assertEqual(before.emph, 0, '没勾选时批量按钮不该是强调色');
  assertEqual(before.count, '已选 0 份', '批量计数初始文案不对：' + before.count);

  // 点文件行本身 = 在 #doc-viewer 看这份资料的原文（不出计划框、不弹详情抽屉）。
  const badgeBeforePreview = await rawBadge(page, IMPORT_FILE);
  await openRawDoc(page, IMPORT_FILE);
  const doc = await docViewerInfo(page);
  assert(doc.open, '点文件行没有打开 #doc-viewer');
  assert(doc.title.includes('案例-2026-0518'), '文档面板标题不对：' + doc.title);
  assert(doc.textLen > 20, '文档面板正文太短：' + doc.textLen);
  assertEqual(doc.drawerOpen, false, '看资料原文不该弹详情抽屉');
  const viewing = await page.evaluate(
    (target) => document.querySelector(`#import-mount .raw-item[data-path="${target}"]`)?.classList.contains('is-viewing'),
    IMPORT_FILE,
  );
  assert(viewing, '正在查看的文件行没有 .is-viewing');
  // 再点同一行 = 关闭。
  await page.click(`#import-mount .raw-pick[data-path="${IMPORT_FILE}"]`);
  await page.waitForFunction(() => document.getElementById('doc-viewer')?.hidden === true, { timeout: 5000 });
  const closedViewing = await page.evaluate(
    (target) => document.querySelector(`#import-mount .raw-item[data-path="${target}"]`)?.classList.contains('is-viewing'),
    IMPORT_FILE,
  );
  assertEqual(closedViewing, false, '关掉文档面板后文件行仍标着「正在查看」');

  // 勾选一份 → 批量预览（只出计划，不写）。
  await checkRawFile(page, IMPORT_FILE);
  const picked = await page.evaluate(() => ({
    count: document.querySelector('#import-mount [data-batch-count]')?.textContent.trim() || '',
    emph: [...document.querySelectorAll('#import-mount .panel-batch .is-emph')].map((button) => button.dataset.act),
  }));
  assertEqual(picked.count, '已选 1 份', '勾选后批量计数不对：' + picked.count);
  assert(
    picked.emph.includes('batch-preview') && picked.emph.includes('batch-write'),
    '勾选后「预览 / 写入」没有变成强调色：' + JSON.stringify(picked.emph),
  );

  const nodesBefore = await page.evaluate(() => wikiBrain.nodes.length);
  await previewBatch(page, 1);

  // 结果条新增「复制结果」：按钮存在、点击不报错（无头环境走 textarea 降级）。
  const copyReady = await page.evaluate(() => Boolean(document.querySelector('#import-mount [data-act="batch-copy"]')));
  assert(copyReady, '预览结果缺少「复制结果」按钮');
  await page.click('#import-mount [data-act="batch-copy"]');
  await page.waitForFunction(
    () => document.querySelector('#toast-layer')?.textContent.includes('已复制'),
    { timeout: 8000 },
  );

  const plan = await page.evaluate(() => {
    const box = document.querySelector('#import-mount .batch-box');
    const rows = [...box.querySelectorAll('.batch-row')];
    return {
      heading: box.querySelector('h4')?.textContent.trim() || '',
      note: box.querySelector('.plan-note')?.textContent.trim() || '',
      summary: box.querySelector('.result-summary')?.textContent.trim() || '',
      rows: rows.map((row) => ({
        path: row.dataset.path || '',
        name: row.querySelector('.batch-name')?.textContent.trim() || '',
        note: row.querySelector('.batch-note')?.textContent.trim() || '',
        pages: row.querySelector('.batch-pages')?.textContent.trim() || '',
        error: row.classList.contains('is-error'),
      })),
      nodes: wikiBrain.nodes.length,
    };
  });
  assertEqual(plan.heading, '预览结果', '批量预览的标题不对：' + plan.heading);
  assert(/只是计划，还没有写入/.test(plan.note), '批量预览没有说明尚未写入：' + plan.note);
  assertMatch(plan.summary, /^计划 1 份 · 成功 1 份 · 新建 1 页 \/ 更新 1 页 \/ 矛盾 1 处$/, '批量预览摘要不对：' + plan.summary);
  assertEqual(plan.rows.length, 1, '批量预览的结果行数不对');
  assertEqual(plan.rows[0].path, IMPORT_FILE, '批量预览行里的文件不对：' + plan.rows[0].path);
  assert(plan.rows[0].name.length > 0, '批量预览行缺少文件名');
  assertEqual(plan.rows[0].error, false, '批量预览行被标成失败：' + plan.rows[0].note);
  assertMatch(plan.rows[0].note, /新建 1 \/ 更新 1 \/ 矛盾 1/, '批量预览行没有给出新建/更新/矛盾计数：' + plan.rows[0].note);
  assertMatch(plan.rows[0].pages, /case\/incident-2026-0518/, '批量预览没有列出将新建的页面：' + plan.rows[0].pages);
  assertMatch(plan.rows[0].pages, /procedure\/sop-batch/, '批量预览没有列出将更新的页面：' + plan.rows[0].pages);
  assertEqual(plan.nodes, nodesBefore, '批量预览不应该改动星图');
  // 预览也不改文件状态。
  assertEqual(await rawBadge(page, IMPORT_FILE), badgeBeforePreview, '批量预览改掉了文件的已编译状态');

  await ctx.shot('20-import-plan.png');
  assertNoConsoleErrors(errors);
}

// ───────────── P3 写入：批量进度 → 结果 → 图刷新 ─────────────

async function flowImportWrite(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  await openImportPanel(page);

  const before = await page.evaluate(() => wikiBrain.nodes.length);

  // 批量写入时面板只给一行进度文案（「写入 1/1：文件」），写完就收起来——
  // 用 MutationObserver 记下过程，避免断言抓不到一闪而过的那一帧。
  await page.evaluate(() => {
    window.__importProgress = [];
    const mount = document.getElementById('import-mount');
    const record = () => {
      const text = mount.querySelector('.progress-text')?.textContent?.trim() || '';
      if (text) window.__importProgress.push(text);
    };
    new MutationObserver(record).observe(mount, { subtree: true, childList: true, characterData: true });
  });

  await checkRawFile(page, IMPORT_FILE);
  await writeBatch(page, 1);
  // 写入结束会广播 request:refresh，星图节点数应增加 1。
  await page.waitForFunction((count) => wikiBrain.nodes.length === count + 1, { timeout: 15000 }, before);
  await page.waitForFunction(
    (target) => document.querySelector(`#import-mount .raw-item[data-path="${target}"] .raw-badge`)?.dataset.ingested === 'true',
    { timeout: 15000 },
    IMPORT_FILE,
  );
  await page.waitForFunction(
    () => document.querySelectorAll('#import-mount .history-row').length >= 1,
    { timeout: 15000 },
  );

  const after = await page.evaluate(() => ({
    progress: window.__importProgress.slice(),
    heading: document.querySelector('#import-mount .batch-box h4')?.textContent.trim() || '',
    note: document.querySelector('#import-mount .batch-box .plan-note')?.textContent.trim() || '',
    summary: document.querySelector('#import-mount .batch-box .result-summary')?.textContent.trim() || '',
    errorRows: document.querySelectorAll('#import-mount .batch-box .batch-row.is-error').length,
    nodes: wikiBrain.nodes.length,
    added: wikiBrain.state.nodesById.has('case/incident-2026-0518'),
    history: [...document.querySelectorAll('#import-mount .history-row')].map((row) => ({
      path: row.dataset.path,
      summary: row.querySelector('.history-summary')?.textContent || '',
    })),
  }));
  assert(
    after.progress.some((text) => /写入 1\/1：案例-2026-0518\.md/.test(text)),
    '批量写入时没有显示进度文案：' + JSON.stringify(after.progress),
  );
  assertEqual(after.heading, '写入结果', '批量写入的标题不对：' + after.heading);
  assert(/已完成/.test(after.note), '批量写入没有说明已完成：' + after.note);
  assertMatch(after.summary, /^写入 1 份 · 成功 1 份 · 新建 1 页 \/ 更新 1 页 \/ 矛盾 1 处$/, '写入结果摘要不对：' + after.summary);
  assertEqual(after.errorRows, 0, '写入结果里有失败行');
  assertEqual(after.nodes, before + 1, '写入后星图节点数没有增加');
  assert(after.added, '新页面没有出现在星图数据里');
  assertEqual(await rawBadge(page, IMPORT_FILE), '已编译', '写入后文件没有标成「已编译」');
  assert(after.history.length >= 1, '面板里没有保留本次导入记录');
  assertEqual(after.history[0].path, IMPORT_FILE, '导入记录里的文件名不对：' + after.history[0].path);
  assertMatch(after.history[0].summary, /^新建 1 页 \/ 更新 1 页 \/ 矛盾 1 处$/, '导入记录摘要不对：' + after.history[0].summary);

  await ctx.shot('21-import-result.png');
  assertNoConsoleErrors(errors);
}

// ───────────── P4 重复导入：已编译过 → 写入是空操作 ─────────────

async function flowImportSkipped(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  await openImportPanel(page);

  // 前置：这份资料必须已经写入过（全量跑时 P3 刚写过；单跑时先补一次写入）。
  await checkRawFile(page, IMPORT_FILE);
  if ((await rawBadge(page, IMPORT_FILE)) !== '已编译') {
    await writeBatch(page, 1);
  }
  await page.waitForFunction(
    (target) => document.querySelector(`#import-mount .raw-item[data-path="${target}"] .raw-badge`)?.dataset.ingested === 'true',
    { timeout: 20000 },
    IMPORT_FILE,
  );
  assertEqual(await rawBadge(page, IMPORT_FILE), '已编译', '写入过的文件没有标成已编译');
  await clearRawChecks(page);

  const nodesBefore = await page.evaluate(() => wikiBrain.nodes.length);

  // 再次勾选 → 预览：skipped 走批量行的 note「已编译过，跳过」，不列页面。
  await checkRawFile(page, IMPORT_FILE);
  await previewBatch(page, 1);
  const skip = await page.evaluate(() => {
    const box = document.querySelector('#import-mount .batch-box');
    const row = box.querySelector('.batch-row');
    return {
      summary: box.querySelector('.result-summary')?.textContent.trim() || '',
      note: row?.querySelector('.batch-note')?.textContent.trim() || '',
      error: row?.classList.contains('is-error') ?? true,
      pages: box.querySelectorAll('.batch-pages').length,
    };
  });
  assertEqual(skip.error, false, '重复导入被当成失败：' + skip.note);
  assertMatch(skip.note, /已编译过，跳过/, '重复导入没有提示「已编译过，跳过」：' + skip.note);
  assertEqual(skip.pages, 0, '跳过时仍然列出了要改动的页面');
  assertMatch(skip.summary, /^计划 1 份 · 成功 1 份 · 新建 0 页 \/ 更新 0 页 \/ 矛盾 0 处$/, '重复导入的预览摘要不对：' + skip.summary);

  // 再点「写入」= 空操作：0 页、星图不变、导入记录标「已编译过，跳过」。
  await writeBatch(page, 1);
  await page.waitForFunction(
    () => [...document.querySelectorAll('#import-mount .history-row')].some((row) => /已编译过，跳过/.test(row.textContent || '')),
    { timeout: 20000 },
  );
  const noop = await page.evaluate(() => ({
    summary: document.querySelector('#import-mount .batch-box .result-summary')?.textContent.trim() || '',
    nodes: wikiBrain.nodes.length,
    history: [...document.querySelectorAll('#import-mount .history-row')].map((row) => ({
      path: row.dataset.path,
      summary: row.querySelector('.history-summary')?.textContent || '',
    })),
  }));
  assertMatch(noop.summary, /^写入 1 份 · 成功 1 份 · 新建 0 页 \/ 更新 0 页 \/ 矛盾 0 处$/, '重复写入的摘要不对：' + noop.summary);
  assertEqual(noop.nodes, nodesBefore, '重复写入不应该改动星图');
  assertEqual(noop.history[0].path, IMPORT_FILE, '重复写入的记录文件名不对：' + noop.history[0].path);
  assertMatch(noop.history[0].summary, /已编译过，跳过/, '重复写入的导入记录没有标跳过：' + noop.history[0].summary);

  await ctx.shot('22-import-skipped.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── P15 批量导入：批量预览 / 批量写入 ─────────────────────────

async function flowImportBatch(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  await openImportPanel(page);

  // 全量跑时前面的流程可能已经把夹具里的文件编译掉了：先自己导入两份新资料，
  // 保证流程之间互不影响（不依赖夹具的初始状态）。
  const stamp = Date.now().toString(36);
  await page.evaluate(async (tag) => {
    const base64 = (text) => btoa(unescape(encodeURIComponent(text)));
    const files = [1, 2].map((index) => ({
      name: `批量演示-${tag}-${index}.md`,
      content: base64(`# 批量演示资料 ${index}\n\n## 正文\n\n这是用于验证批量导入的示例资料。\n`),
    }));
    await fetch('/api/wiki-brain/raw/import' + location.search, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ files }),
    });
  }, stamp);
  await page.click('#import-mount [data-act="refresh-raw"]');
  await page.waitForFunction(
    (tag) => [...document.querySelectorAll('#import-mount .raw-item')].some((item) => item.dataset.path.includes(tag)),
    { timeout: 10000 },
    stamp,
  );
  const paths = await page.evaluate(
    (tag) =>
      [...document.querySelectorAll('#import-mount .raw-item')]
        .filter((item) => item.dataset.path.includes(tag))
        .map((item) => item.dataset.path),
    stamp,
  );
  assertEqual(paths.length, 2, '新导入的两份资料没有出现在列表里：' + JSON.stringify(paths));
  const nodesBefore = await page.evaluate(() => wikiBrain.nodes.length);

  // 前面的流程可能留下了勾选：先清空，再只勾这两份，保证计数断言稳定。
  await clearRawChecks(page);
  for (const path of paths.slice(0, 2)) await page.click(`#import-mount .raw-check[data-path="${path}"]`);
  const picked = await page.evaluate(() => document.querySelector('#import-mount [data-batch-count]')?.textContent.trim());
  assertEqual(picked, '已选 2 份', '批量勾选计数不对：' + picked);

  await page.click('#import-mount [data-act="batch-preview"]');
  await page.waitForFunction(() => document.querySelectorAll('#import-mount .batch-box .batch-row').length === 2, { timeout: 20000 });
  const preview = await page.evaluate(() => ({
    summary: document.querySelector('#import-mount .batch-box .result-summary')?.textContent.trim() || '',
    nodes: wikiBrain.nodes.length,
  }));
  assertMatch(preview.summary, /计划 2 份 · 成功 2 份 · 新建 \d+ 页/, '批量预览摘要不对：' + preview.summary);
  assertEqual(preview.nodes, nodesBefore, '批量预览不应该改动星图');

  await page.click('#import-mount [data-act="batch-write"]');
  await page.waitForFunction(
    () => /写入 2 份/.test(document.querySelector('#import-mount .batch-box .result-summary')?.textContent || ''),
    { timeout: 30000 },
  );
  // 夹具里的「编译」是假的（不会真的新建页面），所以这里不指望星图一定增长；
  // 断言的是批量本身的行为：两份都成功、结果行不是错误、写完都标成「已编译」。
  await page.waitForFunction(
    (targets) => targets.every((path) => {
      const badge = document.querySelector(`#import-mount .raw-item[data-path="${path}"] .raw-badge`);
      return badge && badge.dataset.ingested === 'true';
    }),
    { timeout: 20000 },
    paths,
  );
  const written = await page.evaluate((targets) => ({
    summary: document.querySelector('#import-mount .batch-box .result-summary')?.textContent.trim() || '',
    errors: document.querySelectorAll('#import-mount .batch-box .batch-row.is-error').length,
    badges: targets.map((path) => document.querySelector(`#import-mount .raw-item[data-path="${path}"] .raw-badge`)?.dataset.ingested),
  }), paths);
  assertMatch(written.summary, /写入 2 份 · 成功 2 份/, '批量写入摘要不对：' + written.summary);
  assertEqual(written.errors, 0, '批量写入里有失败行');
  assert(written.badges.every((value) => value === 'true'), '批量写入后文件没有全部标成已编译：' + JSON.stringify(written.badges));

  await ctx.shot('33-import-batch.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── P16 批量复核：全选 / 批量忽略 / 批量复核 ─────────────────────────

async function flowReviewBatch(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  await openPanel(page, 'review');
  await page.waitForSelector('#review-mount .finding-item.is-todo', { timeout: 15000 });

  const before = await page.evaluate(() => ({
    items: document.querySelectorAll('#review-mount .finding-item.is-todo').length,
    conflicts: document.querySelectorAll('#review-mount .finding-item.is-todo[data-check="conflict"]').length,
  }));
  assert(before.conflicts >= 1, '夹具里应该有页面矛盾条目（用于验证批量默认跳过）：' + JSON.stringify(before));

  // 全选 = 选中所有可勾选条目，但**跳过**有页面矛盾的（矛盾条目复选框是锁住的）；留给用户逐条确认。
  const selectable = await page.evaluate(
    () => document.querySelectorAll('#review-mount .finding-select:not(:disabled)').length,
  );
  await page.click('#review-mount [data-act="batch-all"]');
  const picked = await page.evaluate(() => document.querySelector('#review-mount [data-batch-count]')?.textContent.trim() || '');
  assertMatch(picked, /已选 \d+ 条/, '批量勾选计数没有更新：' + picked);
  assertEqual(Number((picked.match(/已选\s*(\d+)\s*条/) || [])[1]), selectable, '全选数量应等于可勾选条目数：' + picked);
  const checkedHasConflict = await page.evaluate(() =>
    [...document.querySelectorAll('#review-mount .finding-select:checked')].some(
      (box) => box.closest('.finding-item')?.dataset.check === 'conflict',
    ),
  );
  assertEqual(checkedHasConflict, false, '全选不该勾上「有页面矛盾」的条目');

  // 批量忽略 → 只处理无矛盾条目，矛盾条目留在列表里并提示跳过数量。
  await page.click('#review-mount [data-act="batch-ignore"]');
  await page.waitForFunction(
    (left) => document.querySelectorAll('#review-mount .finding-item.is-todo').length === left,
    { timeout: 8000 },
    before.conflicts,
  );
  const skipToast = await page.evaluate(() =>
    [...document.querySelectorAll('#toast-layer .toast-text')].map((node) => node.textContent.trim()).join(' | '),
  );
  assert(/跳过\s*\d+\s*条有页面矛盾的/.test(skipToast), '批量忽略没有提示跳过矛盾条目：' + skipToast);
  const restoreVisible = await page.evaluate(() => Boolean(document.querySelector('#review-mount [data-act="restore-ignored"]')));
  assert(restoreVisible, '批量忽略后没有「恢复已忽略」入口');
  await page.click('#review-mount [data-act="restore-ignored"]');
  await page.waitForFunction(
    (total) => document.querySelectorAll('#review-mount .finding-item.is-todo').length === total,
    { timeout: 8000 },
    before.items,
  );

  // 清空勾选，只选前两条待办
  // 「全选/取消全选」现在是同一个按钮：先确保全选（若未全选），再点一次清空。
  await page.evaluate(() => {
    const button = document.querySelector('#review-mount [data-act="batch-all"]');
    if (!button) return;
    if (button.getAttribute('aria-pressed') !== 'true') button.click();
    button.click();
  });
  const todoKeys = await page.evaluate(() =>
    [...document.querySelectorAll('#review-mount .finding-item.is-todo .finding-select')]
      .map((box) => box.dataset.key)
      .filter((key) => /^(unverified|stale|hash-mismatch)\|/.test(key))
      .slice(0, 2),
  );
  assert(todoKeys.length >= 1, '夹具里没有可批量复核的信任类待办');
  await page.evaluate((keys) => {
    for (const key of keys) {
      const box = document.querySelector(`#review-mount .finding-select[data-key="${key}"]`);
      if (box && !box.checked) box.click();
    }
  }, todoKeys);

  // 没填复核人 → 弹「复核人姓名」就地对话框；填完确认后**继续**这次批量复核（不用再点第二次）。
  await page.evaluate(() => {
    try {
      localStorage.removeItem('wiki-brain:reviewer');
    } catch {
      /* ignore */
    }
    const input = document.querySelector('#review-batch-reviewer');
    if (input) {
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  const verifyBodies = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/wiki-brain/verify')) {
      try {
        verifyBodies.push(JSON.parse(request.postData() || '{}'));
      } catch {
        verifyBodies.push(null);
      }
    }
  });
  await page.click('#review-mount [data-act="batch-verify"]');
  await page.waitForSelector('#reviewer-dialog:not([hidden])', { timeout: 8000 });
  const dialog = await page.evaluate(() => ({
    title: document.querySelector('#reviewer-dialog .reviewer-dialog-title')?.textContent.trim() || '',
    focused: document.activeElement?.id || '',
  }));
  assert(/复核人/.test(dialog.title), '姓名对话框标题不对：' + dialog.title);
  assertEqual(dialog.focused, 'reviewer-dialog-input', '姓名对话框没有自动聚焦输入框');
  await page.type('#reviewer-dialog-input', '李四');
  await page.click('[data-act="reviewer-confirm"]');
  await page.waitForFunction(() => document.querySelectorAll('#toast-layer .toast').length > 0, { timeout: 30000 });
  await new Promise((resolve) => setTimeout(resolve, 800));
  const verifyState = await page.evaluate(() => ({
    toasts: [...document.querySelectorAll('#toast-layer .toast-text')].map((node) => node.textContent.trim()),
  }));
  assert(verifyBodies.length >= 1, '批量复核没有发出 /verify 请求');
  assert(
    verifyBodies.every((body) => body && body.id && String(body.by || '').includes('李四')),
    '批量复核请求缺少页面 ID 或复核人：' + JSON.stringify(verifyBodies),
  );
  assert(
    verifyState.toasts.some((text) => /批量复核/.test(text)),
    '批量复核后没有结果提示：' + JSON.stringify(verifyState.toasts),
  );

  await ctx.shot('34-review-batch.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── P5 待确认队列：分组 / 计数 / 忽略 ─────────────────────────

async function flowReviewQueue(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  await openPanel(page, 'review');
  await page.waitForSelector('#review-mount .review-group .finding-item', { timeout: 15000 });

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
        checks: items.map((item) => item.dataset.check),
        lamps: items.map((item) => item.querySelector('.finding-head .lamp')?.className || ''),
        actions: items.slice(0, 1).map((item) => [...item.querySelectorAll('.finding-actions [data-act]')].map((b) => b.dataset.act)),
        // 「查看内容」按钮删除后，带页面 ID 的条目整行可点（.is-clickable）。
        clickable: items.filter((item) => item.dataset.id).map((item) => item.classList.contains('is-clickable')),
      };
    }
    return { summaryText, groups };
  });

  assertMatch(info.summaryText, /待办 \d+ · 错误 \d+ · 提示 \d+/, '顶部没有 summary 计数');
  const numbers = info.summaryText.match(/\d+/g).map(Number);
  assertEqual(info.groups.todo.items, numbers[0], '待办组条数与 summary 不一致');
  assertEqual(info.groups.error.items, numbers[1], '错误组条数与 summary 不一致');
  assertEqual(info.groups.hint.items, numbers[2], '提示组条数与 summary 不一致');
  assert(info.groups.error.items >= 1, '夹具里应当至少有 1 条错误');
  assert(info.groups.todo.items >= 1, '夹具里应当至少有 1 条待办');
  assert(info.groups.hint.items >= 1, '夹具里应当至少有 1 条提示');
  assertEqual(info.groups.todo.count, info.groups.todo.items, '待办组标题上的计数不对');
  assert(
    info.groups.error.lamps.every((name) => name.includes('lamp-red')),
    '错误条目没有红灯',
  );
  assert(
    info.groups.todo.lamps.every((name) => name.includes('lamp-yellow')),
    '待办条目没有黄灯',
  );
  // 本轮改造：「查看内容」按钮删除，正文改在 #doc-viewer 里看（点整行 / 标题，见 P6）。
  for (const action of ['review', 'ignore']) {
    assert(info.groups.todo.actions[0].includes(action), '待办条目缺少操作：' + action);
  }
  assert(!info.groups.todo.actions[0].includes('preview'), '「查看内容」按钮应已删除（改点整行）：' + JSON.stringify(info.groups.todo.actions[0]));
  assert(
    info.groups.todo.clickable.length > 0 && info.groups.todo.clickable.every(Boolean),
    '带页面 ID 的待办条目不可点（缺少 .is-clickable）',
  );

  // 忽略第一条待办 → 条目消失；刷新后仍然隐藏。
  const ignoredKey = info.groups.todo.keys[0];
  await page.click(`#review-mount .finding-item[data-key="${ignoredKey}"] [data-act="ignore"]`);
  await page.waitForFunction(
    (key) => !document.querySelector(`#review-mount .finding-item[data-key="${key}"]`),
    { timeout: 8000 },
    ignoredKey,
  );
  const restoredBar = await page.evaluate(() => ({
    hidden: document.querySelector('#review-mount .review-restore')?.hidden,
    text: document.querySelector('#review-mount [data-act="restore-ignored"]')?.textContent.trim() || '',
  }));
  assertEqual(restoredBar.hidden, false, '忽略后没有出现「恢复已忽略」');
  assertMatch(restoredBar.text, /恢复已忽略（1）/, '「恢复已忽略」的计数不对');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady(page);
  await openPanel(page, 'review');
  await page.waitForSelector('#review-mount .review-group .finding-item', { timeout: 15000 });
  const stillHidden = await page.evaluate(
    (key) => !document.querySelector(`#review-mount .finding-item[data-key="${key}"]`),
    ignoredKey,
  );
  assert(stillHidden, '刷新后被忽略的条目又出现了（sessionStorage 没生效）');

  await page.click('#review-mount [data-act="restore-ignored"]');
  await page.waitForSelector(`#review-mount .finding-item[data-key="${ignoredKey}"]`, { timeout: 8000 });
  const restoredHidden = await page.evaluate(() => document.querySelector('#review-mount .review-restore')?.hidden);
  assertEqual(restoredHidden, true, '恢复全部后又出现「恢复已忽略」');

  await page.evaluate(() => {
    const body = document.querySelector('.side-body');
    if (body) body.scrollTop = 0;
  });
  await delay(200);
  await ctx.shot('23-review-queue.png');
  assertNoConsoleErrors(errors);
}

// ───────────── P6 点行在 #doc-viewer 看正文、复核聚焦「标记已复核」 ─────────────

async function flowReviewJumpAndVerify(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  await openPanel(page, 'review');
  await page.waitForSelector('#review-mount .finding-item.is-todo', { timeout: 15000 });

  const target = await page.evaluate(() => {
    const row = [...document.querySelectorAll('#review-mount .finding-item.is-todo')].find((item) => item.dataset.id);
    return { key: row?.dataset.key || '', id: row?.dataset.id || '', title: row?.querySelector('.finding-title')?.textContent.trim() || '' };
  });
  assert(target.id, '没有带页面 ID 的待办条目');

  // ① 点整行（标题）→ 在 #doc-viewer 里看正文（不弹详情抽屉，也不再就地展开）。
  await page.click(`#review-mount .finding-item[data-key="${target.key}"] .finding-title`);
  await page.waitForSelector('#doc-viewer:not([hidden])', { timeout: 15000 });
  await page.waitForFunction(
    () => (document.querySelector('#doc-viewer .preview-body')?.textContent || '').trim().length > 0,
    { timeout: 15000 },
  );
  const preview = await docViewerInfo(page);
  assert(preview.open, '点行没有打开 #doc-viewer');
  assert(preview.title.length > 0, '文档面板没有标题');
  assert(
    preview.title === target.title || preview.title.includes(target.id) || target.title.includes(preview.title),
    `文档面板标题与条目对不上：条目「${target.title}」/ 面板「${preview.title}」`,
  );
  assert(preview.textLen > 20, '文档面板没有正文：' + preview.textLen);
  assertEqual(preview.drawerOpen, false, '点行看内容不该弹详情抽屉');
  assert(preview.hasVerify, '#doc-viewer 里没有「标记已复核」');
  assert(preview.hasOpenDetail, '#doc-viewer 里没有「在详情里打开」');
  const viewing = await page.evaluate(
    (key) => document.querySelector(`#review-mount .finding-item[data-key="${key}"]`)?.classList.contains('is-viewing'),
    target.key,
  );
  assert(viewing, '正在查看的待办条目没有 .is-viewing');
  // 就地预览容器应已删除。
  const inlinePreview = await page.evaluate(() => ({
    reviewPreview: document.querySelectorAll('#review-mount .review-preview').length,
    previewSlots: document.querySelectorAll('#review-mount .preview-body').length,
  }));
  assertEqual(inlinePreview.reviewPreview, 0, '待确认面板里仍留着就地预览容器');
  assertEqual(inlinePreview.previewSlots, 0, '待确认面板里仍留着就地正文');

  // ② 行内「复核」= 直接复核该页（不再只是打开文档 + 聚焦按钮）。
  //    先预置复核人姓名，避免弹姓名对话框；真栈 /verify 要 2–3s，等待给足。
  await page.evaluate(() => localStorage.setItem('wiki-brain:reviewer', 'e2e-复核'));
  await page.click(`#review-mount .finding-item[data-key="${target.key}"] [data-act="review"]`);
  await page.waitForFunction(
    (key) => {
      const row = document.querySelector(`#review-mount .finding-item[data-key="${key}"]`);
      if (!row) return true; // 复核后整行移出待办也算成功
      return Boolean(row.querySelector('[data-act="review"]')?.disabled) ||
        /已复核/.test(row.querySelector('.finding-check')?.textContent || '');
    },
    { timeout: 20000 },
    target.key,
  );
  const verifiedRow = await page.evaluate((key) => {
    const row = document.querySelector(`#review-mount .finding-item[data-key="${key}"]`);
    return {
      rowGone: !row,
      badge: row?.querySelector('.finding-check')?.textContent.trim() || '',
      verifyText: row?.querySelector('[data-act="review"]')?.textContent.trim() || '',
    };
  }, target.key);
  assert(
    verifiedRow.rowGone || /已复核/.test(verifiedRow.badge) || verifiedRow.verifyText.includes('已复核'),
    '行内「复核」没有把该页标成已复核：' + JSON.stringify(verifiedRow),
  );
  await ctx.shot('24-review-docviewer.png');

  // ③ 「在详情里打开」→ 关掉文档面板，换成详情抽屉里的这一页。
  await page.click('#doc-viewer [data-act="open-detail"]');
  await page.waitForFunction(
    (id) => window.wikiBrain?.detail?.isOpen?.() && window.wikiBrain.detail.current()?.page?.id === id,
    { timeout: 15000 },
    target.id,
  );
  const opened = await page.evaluate(() => ({
    viewerHidden: document.getElementById('doc-viewer')?.hidden ?? false,
    drawerId: window.wikiBrain.detail.current()?.page?.id || '',
  }));
  assertEqual(opened.viewerHidden, true, '「在详情里打开」后文档面板没有收起');
  assertEqual(opened.drawerId, target.id, '详情抽屉里打开的不是这一页：' + opened.drawerId);

  await ctx.shot('24b-review-open-detail.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── P7 深度检查：只有建议，没有一键写入 ─────────────────────────

async function flowReviewDeep(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  await openPanel(page, 'review');
  await page.waitForSelector('#review-mount .review-group .finding-item', { timeout: 15000 });

  await page.click('#review-mount [data-act="deep"]');
  await page.waitForSelector('#review-mount .deep-suggestions:not([hidden]) .deep-item', { timeout: 20000 });
  // 方案①：每条建议都带「复制修复指令」（给 DSH Agent 执行）。
  const deepCopyButtons = await page.evaluate(
    () => document.querySelectorAll('#review-mount .deep-item [data-act="copy-fix"]').length,
  );
  const deepItemCount = await page.evaluate(() => document.querySelectorAll('#review-mount .deep-item').length);
  assertEqual(deepCopyButtons, deepItemCount, '深度建议缺少「复制修复指令」按钮');

  const info = await page.evaluate(() => ({
    items: [...document.querySelectorAll('#review-mount .deep-item')].map((row) => ({
      kind: row.dataset.kind,
      label: row.querySelector('.deep-kind')?.textContent.trim() || '',
      topic: row.querySelector('.deep-topic')?.textContent.trim() || '',
      pages: [...row.querySelectorAll('.deep-pages .chip')].map((chip) => chip.dataset.pageId),
      detail: row.querySelector('.deep-detail')?.textContent.trim() || '',
    })),
    note: document.querySelector('#review-mount .deep-note')?.textContent.trim() || '',
    applyButtons: [...document.querySelectorAll('#review-mount [data-act="apply"], #review-mount [data-act="write-suggestion"]')].length,
    writeTextButtons: [...document.querySelectorAll('#review-mount button')].filter((button) =>
      /一键写入|写入页面/.test(button.textContent || ''),
    ).length,
  }));

  assert(info.items.length >= 2, '深度检查没有列出建议：' + info.items.length);
  const kinds = info.items.map((item) => item.kind);
  assert(kinds.includes('conflict') && kinds.includes('missing'), '建议类型没有覆盖 conflict / missing：' + kinds.join(','));
  for (const item of info.items) {
    assert(item.label.length > 0, '建议缺少类型标签');
    assert(item.topic.length > 0, '建议缺少主题');
    assert(item.pages.length >= 1, '建议没有列出涉及页面');
    assert(item.detail.length > 0, '建议缺少 detail');
  }
  assert(/建议/.test(info.note) && /人工确认/.test(info.note), '没有标注「建议，需人工确认」：' + info.note);
  assertEqual(info.applyButtons, 0, '深度检查里出现了「一键写入」按钮');
  assertEqual(info.writeTextButtons, 0, '深度检查里出现了写入建议的按钮');

  await page.evaluate(() => document.querySelector('#review-mount .deep-head')?.scrollIntoView({ block: 'start' }));
  await delay(200);
  await ctx.shot('25-review-deep.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── P8 设置面板：运行信息 / 重建 / 回收站 / 切换知识库 ─────────────────────────

async function flowSettings(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  await openPanel(page, 'settings');
  await page.waitForSelector('#settings-mount .kb-item', { timeout: 10000 });

  const info = await page.evaluate(() => ({
    kbItems: [...document.querySelectorAll('#settings-mount .kb-item')].map((item) => ({
      name: item.dataset.kb,
      pressed: item.getAttribute('aria-pressed'),
    })),
    model: document.querySelector('#settings-mount [data-info="model"]')?.textContent.trim() || '',
    watcher: document.querySelector('#settings-mount [data-info="watcher"]')?.textContent.trim() || '',
    queue: document.querySelector('#settings-mount [data-info="queue"]')?.textContent.trim() || '',
    scale: document.querySelector('#settings-mount [data-info="scale"]')?.textContent.trim() || '',
    version: document.querySelector('#settings-mount [data-info="version"]')?.textContent.trim() || '',
    trash: [...document.querySelectorAll('#settings-mount .trash-item')].map((row) => ({
      id: row.dataset.id,
      at: row.querySelector('.trash-at')?.textContent.trim() || '',
      restore: Boolean(row.querySelector('[data-act="restore"]')),
    })),
    autoCheck: Boolean(document.querySelector('#settings-mount [data-act="diagnose"]')),
    inc: Boolean(document.querySelector('#settings-mount [data-act="reindex-incremental"]')),
    full: Boolean(document.querySelector('#settings-mount [data-act="reindex-full"]')),
  }));

  assertEqual(info.kbItems.length, 2, '知识库列表不是 2 个');
  assert(info.kbItems.some((item) => item.pressed === 'true'), '没有标出当前知识库');
  assert(/deepseek/.test(info.model), '运行信息里没有模型：' + info.model);
  assert(info.watcher.length > 0, '运行信息里没有 watcher 状态');
  assert(/空闲|忙/.test(info.queue), '运行信息里没有队列状态：' + info.queue);
  assert(/\d+ 页 \/ 上限 \d+/.test(info.scale), '运行信息里没有规模：' + info.scale);
  assert(info.autoCheck && info.inc && info.full, '设置面板缺少自检 / 重建按钮');
  // 知识库管理：每行带「删除」入口；新建表单只有一个「知识库名称」输入。
  const admin = await page.evaluate(() => ({
    deleteEntries: document.querySelectorAll('#settings-mount .kb-row [data-act="delete-kb"]').length,
    kbRows: document.querySelectorAll('#settings-mount .kb-row').length,
  }));
  assertEqual(admin.deleteEntries, admin.kbRows, '每个知识库行都该有「删除」入口');
  await page.click('#settings-mount [data-act="new-kb"]');
  await page.waitForSelector('#settings-mount .kb-new-form:not([hidden])', { timeout: 5000 });
  const newForm = await page.evaluate(() => ({
    inputs: document.querySelectorAll('#settings-mount .kb-new-form input').length,
    label: document.querySelector('#settings-mount .kb-new-form .settings-field-label')?.textContent.trim() || '',
    placeholder: document.querySelector('#settings-mount .kb-new-form input')?.placeholder || '',
  }));
  assertEqual(newForm.inputs, 1, '新建知识库表单只该有一个「知识库名称」输入');
  assert(/知识库名称/.test(newForm.label), '新建知识库字段没有改叫「知识库名称」：' + newForm.label);
  assert(/通用知识库/.test(newForm.placeholder), '占位符不对：' + newForm.placeholder);
  await page.click('#settings-mount [data-act="new-kb"]');

  // 自检：展开路由与 lastError，版本号被填充。
  await page.click('#settings-mount [data-act="diagnose"]');
  await page.waitForSelector('#settings-mount .diagnostics:not([hidden]) .route-list li', { timeout: 10000 });
  const diag = await page.evaluate(() => ({
    version: document.querySelector('#settings-mount [data-info="version"]')?.textContent.trim() || '',
    routes: document.querySelectorAll('#settings-mount .route-list li').length,
    lastError: document.querySelector('#settings-mount .diagnostics')?.textContent || '',
  }));
  assert(diag.version.length > 0 && diag.version !== '—', '自检后没有显示版本：' + diag.version);
  assert(diag.routes >= 10, '自检没有列出路由：' + diag.routes);
  assert(/最近错误/.test(diag.lastError), '自检没有显示 lastError 行');

  // 回收站：至少 1 项 → 逐项恢复成功 → 空（流程顺序无关，前序流程也可能删过页）。
  assert(info.trash.length >= 1, '回收站里没有可恢复的页面');
  assertMatch(info.trash[0].at, /^删除于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, '回收站删除时间格式不对');
  assert(info.trash.every((row) => row.restore), '回收站条目缺少「恢复」按钮');
  const trashIds = info.trash.map((row) => row.id);

  const nodesBefore = await page.evaluate(() => wikiBrain.nodes.length);
  let remaining = trashIds.length;
  for (const trashId of trashIds) {
    await page.click(`#settings-mount .trash-item[data-id="${trashId}"] [data-act="restore"]`);
    await waitToast(page, '已恢复');
    remaining -= 1;
    await page.waitForFunction(
      (count) => document.querySelectorAll('#settings-mount .trash-item').length === count,
      { timeout: 15000 },
      remaining,
    );
  }
  await page.waitForFunction(
    (expected) => wikiBrain.nodes.length === expected,
    { timeout: 15000 },
    nodesBefore + trashIds.length,
  );
  const restored = await page.evaluate((ids) => ({
    missing: ids.filter((id) => !wikiBrain.state.nodesById.has(id)),
    empty: document.querySelector('#settings-mount .settings-empty')?.hidden === false,
  }), trashIds);
  assertEqual(restored.missing.length, 0, '回收站恢复后页面没有全部回到星图：' + restored.missing.join(','));
  assert(restored.empty, '回收站空了以后没有显示空提示');

  // 增量重建 / 全量重排
  await page.click('#settings-mount [data-act="reindex-incremental"]');
  await page.waitForFunction(
    () => /增量重建完成/.test(document.querySelector('#settings-mount .settings-status')?.textContent || ''),
    { timeout: 15000 },
  );
  await page.click('#settings-mount [data-act="reindex-full"]');
  await page.waitForFunction(
    () => /全量重排完成/.test(document.querySelector('#settings-mount .settings-status')?.textContent || ''),
    { timeout: 15000 },
  );

  // 类型吸附系数滑杆：默认 1.5；松手 → POST /settings → 重排提示 → 值持久（GET 读回）。
  const slider0 = await page.evaluate(() => {
    const input = document.querySelector('#settings-mount input#settings-cohesion');
    return {
      exists: Boolean(input),
      value: input?.value ?? '',
      min: input?.min ?? '',
      max: input?.max ?? '',
      step: input?.step ?? '',
      label: document.querySelector('#settings-mount .settings-cohesion-label')?.textContent.trim() || '',
      hint: document.querySelector('#settings-mount [data-act="cohesion-hint"]')?.textContent.trim() || '',
      shown: document.querySelector('#settings-mount #settings-cohesion-value')?.textContent.trim() || '',
    };
  });
  assert(slider0.exists, '设置面板缺少「类型吸附系数」滑杆');
  assertEqual(slider0.min, '0', '滑杆最小值不是 0');
  assertEqual(slider0.max, '4', '滑杆最大值不是 4');
  assertEqual(slider0.step, '0.5', '滑杆步长不是 0.5');
  assert(/吸附系数/.test(slider0.label), '滑杆标签不对：' + slider0.label);
  assert(/0 = 完全按链接/.test(slider0.hint), '滑杆说明不对：' + slider0.hint);
  assertEqual(Number(slider0.value), 1.5, '滑杆默认值不是 1.5：' + slider0.value);

  await page.evaluate(() => {
    const input = document.querySelector('#settings-mount input#settings-cohesion');
    input.value = '3';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await waitToast(page, '吸附系数');
  await page.waitForFunction(
    () => document.querySelector('#settings-mount input#settings-cohesion')?.value === '3',
    { timeout: 10000 },
  );
  const slider1 = await page.evaluate(async () => {
    const response = await fetch('/api/wiki-brain/settings').then((res) => res.json()).catch(() => null);
    return {
      shown: document.querySelector('#settings-mount #settings-cohesion-value')?.textContent.trim() || '',
      status: document.querySelector('#settings-mount [data-act="cohesion-status"]')?.getAttribute('data-state') || '',
      serverValue: response?.cohesion,
      stored: window.wikiBrain?.state?.graph?.layoutCohesion ?? null,
    };
  });
  assertEqual(slider1.shown, '3', '拖动后当前值文本没有变成 3：' + slider1.shown);
  assertEqual(slider1.serverValue, 3, 'POST /settings 没有把吸附系数存成 3：' + slider1.serverValue);

  // 复位，避免影响后续流程
  await page.evaluate(() => {
    const input = document.querySelector('#settings-mount input#settings-cohesion');
    input.value = '1.5';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(
    () => document.querySelector('#settings-mount input#settings-cohesion')?.value === '1.5',
    { timeout: 10000 },
  );

  await ctx.shot('26-settings.png');

  // 切换知识库 → 带 ?kb= 重新加载
  const targetKb = info.kbItems.find((item) => item.pressed === 'false')?.name;
  assert(targetKb, '没有另一个可切换的知识库');
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }),
    page.click(`#settings-mount .kb-item[data-kb="${targetKb}"]`),
  ]);
  const search = await page.evaluate(() => location.search);
  assertMatch(search, /[?&]kb=/, '切换知识库没有带 ?kb= 重新加载');
  assert(
    decodeURIComponent(search).includes(targetKb),
    `切换后的 URL 里不是目标知识库：${decodeURIComponent(search)}`,
  );

  await waitReady(page);
  await openPanel(page, 'settings');
  const afterSwitch = await page.evaluate(() => ({
    kbItems: document.querySelectorAll('#settings-mount .kb-item').length,
    kbTitle: document.getElementById('kb-title')?.textContent.trim() || '',
  }));
  assertEqual(afterSwitch.kbItems, 2, '重新加载后设置面板没有恢复知识库列表');
  assert(afterSwitch.kbTitle.length > 0, '重新加载后顶部没有知识库名');

  assertNoConsoleErrors(errors);
}

// ───────────────────────── P9 ?demo=1：三个面板都能打开且有内容 ─────────────────────────

async function flowDemoPanels(ctx) {
  const { page, errors, requests } = await ctx.open({ pathname: '/wiki-brain?demo=1' });
  await waitReady(page);

  // 资料：点行看原文（demo 用内置内容兜底，不发请求）→ 勾选后批量预览 / 写入。
  await openImportPanel(page);
  const files = await page.evaluate(() => document.querySelectorAll('#import-mount .raw-item').length);
  assert(files > 0, '?demo=1 资料面板没有列出假 raw 文件');

  await openRawDoc(page, 'raw/案例-2026-0311.md');
  const doc = await docViewerInfo(page);
  assert(doc.open, '?demo=1 点文件行没有打开 #doc-viewer');
  assert(doc.title.includes('案例-2026-0311'), '?demo=1 文档面板标题不对：' + doc.title);
  assert(doc.textLen > 20, '?demo=1 文档面板没有正文：' + doc.textLen);
  await page.click('#doc-viewer .docview-close');
  await page.waitForFunction(() => document.getElementById('doc-viewer')?.hidden === true, { timeout: 5000 });

  await checkRawFile(page, 'raw/kv-cache-paging.png');
  await previewBatch(page, 1);
  const plan = await page.evaluate(() => {
    const box = document.querySelector('#import-mount .batch-box');
    const row = box.querySelector('.batch-row');
    return {
      summary: box.querySelector('.result-summary')?.textContent.trim() || '',
      pages: row?.querySelector('.batch-pages')?.textContent.trim() || '',
      conflicts: /矛盾 1/.test(row?.querySelector('.batch-note')?.textContent || ''),
    };
  });
  assertMatch(plan.summary, /^计划 1 份 · 成功 1 份 · 新建 1 页 \/ 更新 1 页 \/ 矛盾 1 处$/, '?demo=1 预览摘要不对：' + plan.summary);
  assert(plan.pages.length > 0, '?demo=1 预览没有列出要改动的页面');
  assert(plan.conflicts, '?demo=1 预览没有列出矛盾');

  const before = await page.evaluate(() => wikiBrain.nodes.length);
  await writeBatch(page, 1);
  await page.waitForFunction((count) => wikiBrain.nodes.length === count + 1, { timeout: 15000 }, before);
  const demoResult = await page.evaluate(() => document.querySelector('#import-mount .batch-box .result-summary')?.textContent.trim() || '');
  assertMatch(demoResult, /^写入 1 份 · 成功 1 份 · 新建 1 页 \/ 更新 1 页 \/ 矛盾 1 处$/, '?demo=1 写入结果摘要不对：' + demoResult);

  // 待确认
  await openPanel(page, 'review');
  await page.waitForSelector('#review-mount .finding-item', { timeout: 10000 });
  const queue = await page.evaluate(() => ({
    groups: document.querySelectorAll('#review-mount .review-group').length,
    items: document.querySelectorAll('#review-mount .finding-item').length,
    summary: document.querySelector('#review-mount [data-summary]')?.textContent.trim() || '',
    empty: document.querySelector('#review-mount .panel-empty')?.hidden ?? true,
  }));
  assertEqual(queue.groups, 3, '?demo=1 待确认没有三个分组');
  assert(queue.items > 0, '?demo=1 待确认队列为空');
  assert(/待办 \d+/.test(queue.summary), '?demo=1 待确认没有 summary');
  assert(queue.empty, '?demo=1 有待办时仍显示空提示');

  // 设置
  await openPanel(page, 'settings');
  await page.waitForSelector('#settings-mount .kb-item', { timeout: 10000 });
  const settings = await page.evaluate(() => ({
    kb: document.querySelectorAll('#settings-mount .kb-item').length,
    model: document.querySelector('#settings-mount [data-info="model"]')?.textContent.trim() || '',
    hasTrash: Boolean(document.querySelector('#settings-mount .trash-list')),
    inc: Boolean(document.querySelector('#settings-mount [data-act="reindex-incremental"]')),
  }));
  assert(settings.kb >= 1, '?demo=1 设置面板没有知识库');
  assert(/deepseek/.test(settings.model), '?demo=1 设置面板没有模型信息');
  assert(settings.hasTrash && settings.inc, '?demo=1 设置面板缺少回收站或重建按钮');

  const apiCalls = requests.filter((url) => url.includes('/api/wiki-brain/'));
  assertEqual(apiCalls.length, 0, '?demo=1 面板仍在请求后端：' + apiCalls.slice(0, 3).join(', '));

  await ctx.shot('27-demo-panels.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── P10 外部变更：自动软刷新 ─────────────────────────

const AUTO_REFRESH_TARGET = 'concept/kv-cache-full';

async function flowAutoRefresh(ctx) {
  const { page, errors, requests } = await ctx.open();
  await waitReady(page);

  const pollingInfo = await page.evaluate(() => ({
    has: Boolean(window.wikiBrain?.polling),
    intervalMs: window.wikiBrain?.polling?.intervalMs,
    start: typeof window.wikiBrain?.polling?.start,
    stop: typeof window.wikiBrain?.polling?.stop,
    active: window.wikiBrain?.polling?.active,
  }));
  assert(pollingInfo.has, 'window.wikiBrain 没有暴露 polling');
  assertEqual(pollingInfo.intervalMs, 4000, '轮询间隔不是 4 秒');
  assert(pollingInfo.start === 'function' && pollingInfo.stop === 'function', 'polling 缺少 start / stop');
  assertEqual(pollingInfo.active, true, 'API 模式没有启动轮询');

  // 详情抽屉开着，模拟用户正看着这一页。
  await page.evaluate((id) => window.wikiBrain.openPage(id), AUTO_REFRESH_TARGET);
  await page.waitForFunction(
    (id) => window.wikiBrain.detail.isOpen() && window.wikiBrain.detail.current()?.page?.id === id,
    { timeout: 15000 },
    AUTO_REFRESH_TARGET,
  );
  const before = await page.evaluate((id) => ({
    title: window.wikiBrain.state.nodesById.get(id)?.title || '',
    drawer: document.querySelector('#detail-body .drawer-title')?.textContent.trim() || '',
  }), AUTO_REFRESH_TARGET);
  assert(before.title && before.drawer, '打开详情失败：' + JSON.stringify(before));

  // 外部改文件（标题 + generatedAt），不刷新页面，等轮询自己发现。
  const title1 = '显存打满（外部修改）';
  const firstTouch = await fixturePost(page, '/__fixture__/touch', {
    id: AUTO_REFRESH_TARGET,
    title: title1,
    generatedAt: '2026-12-09T13:10:00+08:00',
  });
  assertEqual(firstTouch.ok, true, '夹具 touch 失败');
  await page.waitForFunction(
    (payload) => {
      const title = window.wikiBrain.state.nodesById.get(payload.id)?.title;
      const drawer = document.querySelector('#detail-body .drawer-title')?.textContent.trim();
      return title === payload.title && drawer === payload.title;
    },
    { timeout: 6000 },
    { id: AUTO_REFRESH_TARGET, title: title1 },
  );
  const afterFirst = await page.evaluate((id) => ({
    selected: window.wikiBrain.selectedId,
    detailOpen: window.wikiBrain.detail.isOpen(),
    refreshes: window.wikiBrain.polling.refreshes,
    drawer: document.querySelector('#detail-body .drawer-title')?.textContent.trim() || '',
  }), AUTO_REFRESH_TARGET);
  assertEqual(afterFirst.selected, AUTO_REFRESH_TARGET, '自动刷新把选中清掉了');
  assertEqual(afterFirst.detailOpen, true, '自动刷新关掉了详情抽屉');
  assertEqual(afterFirst.drawer, title1, '详情抽屉没有跟着更新');
  assert(afterFirst.refreshes >= 1, '没有发生软刷新（polling.refreshes = ' + afterFirst.refreshes + '）');

  // 标签页隐藏：不发请求，也不更新界面。
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await delay(800);
  const hiddenStart = apiRequestCount(requests);
  const title2 = '显存打满（隐藏期间修改）';
  const secondTouch = await fixturePost(page, '/__fixture__/touch', {
    id: AUTO_REFRESH_TARGET,
    title: title2,
    generatedAt: '2026-12-09T13:20:00+08:00',
  });
  assertEqual(secondTouch.ok, true, '夹具第二次 touch 失败');
  await delay(4500);
  const hiddenEnd = apiRequestCount(requests);
  assertEqual(hiddenEnd, hiddenStart, `标签页隐藏期间仍然请求了后端（${hiddenEnd - hiddenStart} 次）`);
  const hiddenTitle = await page.evaluate((id) => window.wikiBrain.state.nodesById.get(id)?.title, AUTO_REFRESH_TARGET);
  assertEqual(hiddenTitle, title1, '标签页隐藏期间界面仍被刷新了');

  // 恢复可见：立刻查一次，2 秒内更新。
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(
    (payload) => window.wikiBrain.state.nodesById.get(payload.id)?.title === payload.title,
    { timeout: 2000 },
    { id: AUTO_REFRESH_TARGET, title: title2 },
  );
  const visible = await page.evaluate((id) => ({
    title: window.wikiBrain.state.nodesById.get(id)?.title,
    selected: window.wikiBrain.selectedId,
    detailOpen: window.wikiBrain.detail.isOpen(),
  }), AUTO_REFRESH_TARGET);
  assertEqual(visible.title, title2, '恢复可见后没有立即刷新');
  assertEqual(visible.selected, AUTO_REFRESH_TARGET, '恢复可见后选中丢了');
  assertEqual(visible.detailOpen, true, '恢复可见后详情抽屉被关掉了');
  // 详情按现有方式重载：等它从「载入页面…」回到正文再截图。
  await page.waitForFunction(
    (payload) => document.querySelector('#detail-body .drawer-title')?.textContent.trim() === payload.title,
    { timeout: 5000 },
    { title: title2 },
  );
  await delay(300);

  await ctx.shot('28-auto-refresh.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── P11 顶部「待复核」口径 ─────────────────────────

async function flowReviewCountConsistency(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  const info = await page.evaluate(() => {
    const dd = document.querySelector('#hud-stats dd[data-stat="unverified"]');
    const stat = dd?.closest('.stat');
    const lampCounts = { green: 0, yellow: 0, red: 0 };
    for (const node of window.wikiBrain.nodes) lampCounts[node.lamp] = (lampCounts[node.lamp] || 0) + 1;
    return {
      top: Number(dd?.textContent.trim() || -1),
      counts: window.wikiBrain.state.status?.counts || {},
      byLamp: window.wikiBrain.state.graph?.stats?.byLamp || {},
      lampCounts,
      badge: Number(document.getElementById('rail-badge')?.textContent.trim() || -1),
      legend: [...document.querySelectorAll('#legend .lamp-item')].map((item) => item.textContent.trim()),
      hint: [stat?.title, dd?.getAttribute('aria-label')].filter(Boolean).join(' | '),
    };
  });
  // 主路径 = 真宿主形状：/status.counts 没有 byLamp、unverified 含红灯 → 前端必须回落到 graph.stats.byLamp.yellow。
  assert(!info.counts.byLamp, '夹具默认应当复现真宿主：/status.counts 里没有 byLamp');
  assertEqual(
    info.counts.unverified,
    info.byLamp.yellow + info.byLamp.red,
    '夹具没有模拟出真宿主的 unverified 口径（含红灯页）',
  );
  assertEqual(info.top, info.byLamp.yellow, '顶部「待复核」不等于图例口径 byLamp.yellow');
  assertEqual(info.top, info.lampCounts.yellow, '顶部「待复核」不等于黄灯节点数');
  assert(info.lampCounts.red > 0, '夹具里应当有红灯页（有矛盾）');
  assert(
    info.top !== info.lampCounts.yellow + info.lampCounts.red,
    '顶部「待复核」把有矛盾的页面也算进去了（' + info.top + ' = 黄灯 + 红灯）',
  );
  assert(info.top !== info.counts.unverified, '顶部「待复核」仍然用了含红灯的 unverified 总数');
  // 图例只放主题；状态灯图例已移除（状态在顶栏用「数字 + 颜色」表达，避免与主题色混淆）。
  assertEqual(info.legend.length, 0, '图例里不应再出现状态灯项：' + info.legend.join(','));
  assert(/不含有矛盾/.test(info.hint), '「待复核」没有写清口径（tooltip / aria-label）：' + info.hint);
  // 左侧「待确认」角标 = 待复核（同口径）+ 已过期 + 有矛盾，不能再用含红灯的 unverified。
  assertEqual(
    info.badge,
    info.byLamp.yellow + (info.counts.stale ?? 0) + (info.counts.conflicts ?? 0),
    '「待确认」角标口径不对（应为 待复核 + 已过期 + 矛盾）',
  );

  // 宿主将来若在 counts 里带 byLamp：前端优先用它。
  const { page: host, errors: hostErrors } = await ctx.open({ pathname: '/wiki-brain?kb=with-bylamp' });
  await waitReady(host);
  const hostInfo = await host.evaluate(() => ({
    top: Number(document.querySelector('#hud-stats dd[data-stat="unverified"]')?.textContent.trim() || -1),
    counts: window.wikiBrain.state.status?.counts || {},
    byLamp: window.wikiBrain.state.graph?.stats?.byLamp || {},
  }));
  assertEqual(hostInfo.counts.byLamp?.yellow, hostInfo.byLamp.yellow, 'with-bylamp 的 /status.counts.byLamp 不对');
  assertEqual(hostInfo.top, hostInfo.counts.byLamp.yellow, 'counts.byLamp 存在时没有优先用它');

  // 两者都没有 byLamp 时回落到 counts.unverified。
  const fallback = await host.evaluate(() => {
    const status = window.wikiBrain.state.status;
    const graph = window.wikiBrain.state.graph;
    window.wikiBrain.shell.renderGraph({ ...graph, stats: null });
    window.wikiBrain.shell.renderStatus({ counts: { unverified: 7 } });
    const value = Number(document.querySelector('#hud-stats dd[data-stat="unverified"]')?.textContent.trim() || -1);
    window.wikiBrain.shell.renderStatus(status);
    window.wikiBrain.shell.renderGraph(graph);
    return value;
  });
  assertEqual(fallback, 7, '两者都没有 byLamp 时没有回落到 counts.unverified');
  const restored = await host.evaluate(() =>
    Number(document.querySelector('#hud-stats dd[data-stat="unverified"]')?.textContent.trim() || -1),
  );
  assertEqual(restored, hostInfo.byLamp.yellow, '恢复真实状态后「待复核」计数不对');

  await ctx.shot('29-review-count.png');
  assertNoConsoleErrors(errors);
  assertNoConsoleErrors(hostErrors);
}

// ───────────────────────── P12 回收站「删除于」时间格式 ─────────────────────────

async function flowTrashTimeFormat(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  // 正常删除一页（走真实 UI）。
  const victim = 'entity/scheduler';
  await page.evaluate((id) => window.wikiBrain.openPage(id), victim);
  await page.waitForFunction(
    (id) => window.wikiBrain.detail.isOpen() && window.wikiBrain.detail.current()?.page?.id === id,
    { timeout: 15000 },
    victim,
  );
  await page.waitForSelector('#page-actions [data-act="delete"]', { timeout: 8000 });
  await page.click('#page-actions [data-act="delete"]');
  await page.waitForSelector('#page-actions [data-confirm="delete"]', { timeout: 8000 });
  await page.click('#page-actions [data-confirm="delete"]');
  await waitToast(page, '已移入回收站');
  await page.waitForFunction((id) => window.wikiBrain.nodes.every((node) => node.id !== id), { timeout: 15000 }, victim);

  // 真宿主的回收站时间戳是紧凑格式（`YYYYMMDDTHHmmssSSSZ`，约定 §5.5）：
  // 用夹具的测试接口造一条，确保显示层真的解析了紧凑串。
  const compact = '20261209T130335321Z';
  const seeded = await fixturePost(page, '/__fixture__/trash', { id: AUTO_REFRESH_TARGET, at: compact });
  assertEqual(seeded.ok, true, '夹具注入回收站条目失败');

  await openPanel(page, 'settings');
  await page.waitForFunction(
    () => document.querySelectorAll('#settings-mount .trash-item').length >= 2,
    { timeout: 15000 },
  );
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('#settings-mount .trash-item')].map((row) => ({
      id: row.dataset.id,
      at: row.querySelector('.trash-at')?.textContent.trim() || '',
      title: row.querySelector('.trash-at')?.getAttribute('title') || '',
    })),
  );
  assert(rows.some((row) => row.id === victim), '回收站里没有刚删除的页面：' + rows.map((r) => r.id).join(','));
  assert(rows.some((row) => row.id === AUTO_REFRESH_TARGET), '回收站里没有紧凑时间戳条目');
  for (const row of rows) {
    assertMatch(row.at, /^删除于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, '「删除于」不是 YYYY-MM-DD HH:mm:ss');
    assert(!/\d{8}T\d{9}Z/.test(row.at), '「删除于」显示的是原始紧凑时间戳：' + row.at);
  }
  assertMatch(
    rows.find((row) => row.id === AUTO_REFRESH_TARGET).at,
    /:35$/,
    '紧凑时间戳的秒没有保留（20261209T130335321Z）',
  );
  const panelText = await page.evaluate(() => document.querySelector('#settings-mount .trash-list')?.textContent || '');
  assert(!panelText.includes(compact), '回收站里漏出了原始紧凑时间戳');

  await ctx.shot('30-trash-time.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── P13 开始使用：新建知识库 ─────────────────────────

async function flowOnboardingCreate(ctx) {
  const { page, errors } = await ctx.open({ pathname: '/wiki-brain' });
  // 先让夹具进入“干净安装”状态：/status 返回 KB_NOT_FOUND。
  await page.evaluate(async () => {
    await fetch('/__fixture__/empty', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });

  await page.waitForSelector('#onboard-create', { timeout: 15000 });
  const initial = await page.evaluate(() => ({
    fatalHidden: document.getElementById('fatal').hidden,
    appHidden: document.getElementById('app').hidden,
    hasDemo: Boolean(document.getElementById('onboard-demo')),
    namePlaceholder: document.querySelector('#onboard-name')?.placeholder || '',
    extraFields: document.querySelectorAll('#onboard-create input').length,
    error: document.querySelector('.onboard-error')?.hidden === false,
  }));
  assertEqual(initial.appHidden, true, '没有知识库时不该显示主界面');
  assertEqual(initial.fatalHidden, true, '干净安装不该显示红色「载入失败」');
  assertEqual(initial.hasDemo, false, '插件不再内置示例库，引导页不该有「载入示例库」按钮');
  assert(/例如：通用知识库/.test(initial.namePlaceholder), '知识库名称输入框提示文案不对：' + initial.namePlaceholder);
  assertEqual(initial.extraFields, 1, '引导页只该有一个输入框（主题退役后不再填领域/标题）');
  await ctx.shot('31a-onboarding.png');

  // 必填校验：名称为空 → 前端拦下，不发请求。
  await page.click('#onboard-create button[type="submit"]');
  await page.waitForSelector('.onboard-error:not([hidden])', { timeout: 5000 });
  const firstError = await page.evaluate(() => document.querySelector('.onboard-error')?.textContent || '');
  assert(/知识库名称/.test(firstError), '缺知识库名称时没有提示：' + firstError);

  // 正式创建：填名称 → 提交 → 页面重载后进入知识库。
  await page.type('#onboard-name', '验收演示库');
  await page.click('#onboard-create button[type="submit"]');
  await page.waitForFunction(() => window.wikiBrain?.ready === true, { timeout: 30000 });
  await page.waitForSelector('#app:not([hidden])', { timeout: 15000 });
  const after = await page.evaluate(() => ({
    title: document.getElementById('kb-title')?.textContent || '',
    onboarding: Boolean(document.querySelector('#onboard-create')),
    nodes: window.wikiBrain?.nodes?.length ?? -1,
  }));
  assertEqual(after.onboarding, false, '建库成功后引导页还在');
  assert(after.nodes >= 1, '建库后星图没有渲染：' + after.nodes);
  await ctx.shot('31-onboarding-created.png');
  // 干净安装时 /status 的 404 是**预期信号**（前端据此进引导），浏览器会记一条资源 404。
  assertNoConsoleErrors(errors, { ignore: [/Failed to load resource.*404/] });
}

// ───────────────────────── P14 从本机导入文件到 raw/ ─────────────────────────

async function flowImportFromDisk(ctx) {
  const { page, errors } = await ctx.open({ pathname: '/wiki-brain' });
  await waitReady(page);
  await openImportPanel(page);

  const before = await page.evaluate(() => document.querySelectorAll('#import-mount .raw-item').length);

  // 造两个真实文件（一个合法、一个同名重复之外的普通 md），用系统文件选择器等价的方式塞进 input。
  const fs = await import('node:fs/promises');
  const pathMod = await import('node:path');
  const dir = pathMod.join(ctx.outDir, 'import-fixtures');
  await fs.mkdir(dir, { recursive: true });
  const fileA = pathMod.join(dir, '验收资料-A.md');
  const fileB = pathMod.join(dir, '验收资料-B.txt');
  await fs.writeFile(fileA, '# 验收资料 A\n\n来自本机导入。\n', 'utf8');
  await fs.writeFile(fileB, '验收资料 B 的纯文本内容。\n', 'utf8');

  const input = await page.$('#raw-import-files');
  assert(input, '资料面板缺少「从本机导入」的文件选择框');
  await input.uploadFile(fileA, fileB);
  await page.waitForFunction(
    (count) => document.querySelectorAll('#import-mount .raw-item').length === count,
    { timeout: 15000 },
    before + 2,
  );

  const listed = await page.evaluate(() =>
    [...document.querySelectorAll('#import-mount .raw-item .raw-name')].map((node) => node.textContent.trim()),
  );
  assert(listed.includes('验收资料-A.md'), '导入后列表里没有 A：' + listed.join('、'));
  assert(listed.includes('验收资料-B.txt'), '导入后列表里没有 B：' + listed.join('、'));

  const notice = await page.evaluate(() => {
    const node = document.querySelector('#import-mount .panel-status');
    return node && !node.hidden ? node.textContent : '';
  });
  assert(/已复制 2 个文件/.test(notice), '导入结果提示不对：' + notice);

  // 再导入同一个文件 → 同名跳过（不覆盖），列表数量不变。
  const input2 = await page.$('#raw-import-files');
  await input2.uploadFile(fileA);
  await page.waitForFunction(
    () => /1 个同名文件已跳过/.test(document.querySelector('#import-mount .panel-status')?.textContent || ''),
    { timeout: 15000 },
  );
  const afterCount = await page.evaluate(() => document.querySelectorAll('#import-mount .raw-item').length);
  assertEqual(afterCount, before + 2, '重复导入把列表改坏了');

  await ctx.shot('32-import-from-disk.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── 装配 ─────────────────────────

const PANEL_FLOWS = [
  { id: 'P1', name: 'P1 资料面板：raw 列表、大小/时间、待编译/已编译标记、刷新', run: flowImportList },
  { id: 'P2', name: 'P2 预览：点行看原文、勾选后批量计划（新建/更新/矛盾）', run: flowImportPlan },
  { id: 'P3', name: 'P3 写入：批量写入进度 → 结果摘要 → 星图节点增加', run: flowImportWrite },
  { id: 'P4', name: 'P4 重复导入：提示「已编译过，跳过」、写入是空操作', run: flowImportSkipped },
  { id: 'P5', name: 'P5 待确认：分组计数、忽略后隐藏且刷新仍隐藏、可恢复', run: flowReviewQueue },
  { id: 'P6', name: 'P6 点行在文档面板看正文、行内「复核」直接标已复核、可转详情', run: flowReviewJumpAndVerify },
  { id: 'P7', name: 'P7 深度检查：建议按 kind 展示，带「复制修复指令」给 Agent 执行', run: flowReviewDeep },
  { id: 'P8', name: 'P8 设置：自检、回收站恢复、增量/全量重建、?kb= 切换', run: flowSettings },
  { id: 'P9', name: 'P9 ?demo=1：三个面板都有内容且零后端请求', run: flowDemoPanels },
  { id: 'P10', name: 'P10 外部变更：可见时自动软刷新、隐藏时不请求、恢复可见立即刷新', run: flowAutoRefresh },
  { id: 'P11', name: 'P11 顶部「待复核」= 图例口径（byLamp.yellow），不含红灯页', run: flowReviewCountConsistency },
  { id: 'P12', name: 'P12 回收站「删除于」是 YYYY-MM-DD HH:mm:ss，不是紧凑时间戳', run: flowTrashTimeFormat },
  { id: 'P13', name: 'P13 开始使用：干净安装的引导、必填校验、新建知识库并进入', run: flowOnboardingCreate },
  { id: 'P14', name: 'P14 从本机导入：选文件复制进 raw/，同名跳过不覆盖', run: flowImportFromDisk },
  { id: 'P15', name: 'P15 批量导入：勾选两份新资料 → 批量预览（不写入）→ 批量写入（都标成已编译）', run: flowImportBatch },
  { id: 'P16', name: 'P16 批量复核：全选 / 批量忽略 / 恢复 / 批量复核', run: flowReviewBatch },
];

export async function runFlows({ browser, baseUrl, outDir, only = null, log = () => {} }) {
  const flows = only
    ? PANEL_FLOWS.filter((flow) => flow.id === only || flow.name.includes(only) || flow.id.endsWith(only))
    : PANEL_FLOWS;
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

export { PANEL_FLOWS };
