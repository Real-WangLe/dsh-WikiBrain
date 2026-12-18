// e2e 用户流程（约定 §7 / 设计文档 §6）。
//
// 每个流程自己开一个页面、装 console / pageerror / dialog 监听，跑完把页面关掉；
// 失败不中断后续流程。由 run.mjs 调用，返回 [{ id, name, ok, ms, error, shots }]。
//
// 只依赖夹具（test/e2e/fixture-server.mjs）和 web/app.js，不碰 lib/。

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

/** 开一个页面：装监听 → （可选）装拦截 → goto。 */
async function openPage(browser, { baseUrl, pathname = '/wiki-brain', intercept, emulate } = {}) {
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
  if (emulate?.length) await page.emulateMediaFeatures(emulate);
  if (intercept) await intercept(page);
  await page.goto(baseUrl + pathname, { waitUntil: 'domcontentloaded', timeout: 30000 });
  return { page, errors, warnings, dialogs, requests };
}

/** 等相机取景动画停下来（自转不改距离，所以看距离就够了）。 */
async function settleCamera(page, { timeout = 8000, interval = 200, stableGaps = 2 } = {}) {
  const started = Date.now();
  let previous = null;
  let stable = 0;
  for (;;) {
    // 取「相机到轨道中心」的距离：自转只改方位、不改这段距离，
    // 而 position.length() 在领域隔离（轨道中心离原点很远）时会随自转一直变。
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
    if (Date.now() - started >= timeout) {
      if (process.env.DEBUG_SETTLE) console.log(`[settle] 超时 ${timeout}ms，最后距离 ${Number(distance).toFixed(1)}`);
      return false;
    }
    previous = distance;
    await delay(interval);
  }
}

/** 等到壳就绪、画布有尺寸、取景动画结束。 */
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
  await settleCamera(page);
}

/** 真实鼠标点中画布上的某个节点（相机没对准时重试，避免被邻近节点抢走）。 */
async function clickNode(page, id, tries = 4) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    await page.evaluate(
      ({ targetId, attemptIndex }) => {
        wikiBrain.selectPage(null);
        wikiBrain.focusNode(targetId, { animate: false, distance: 100 + attemptIndex * 55 });
      },
      { targetId: id, attemptIndex: attempt },
    );
    await delay(480);
    const xy = await page.evaluate((target) => wikiBrain.screenXY(target), id);
    if (!xy || !xy.visible) continue;
    if (xy.x < 4 || xy.y < 4 || xy.x > VIEWPORT.width - 4 || xy.y > VIEWPORT.height - 4) continue;
    await page.mouse.click(xy.x, xy.y);
    await delay(380);
    const selected = await page.evaluate(() => wikiBrain.selectedId);
    if (selected === id) return;
  }
  throw new Error('点不中节点：' + id);
}

function assertNoConsoleErrors(errors, { ignore = [] } = {}) {
  const real = errors.filter((text) => !ignore.some((pattern) => pattern.test(text)));
  assert(real.length === 0, '有 console / page 错误：\n  ' + real.join('\n  '));
}

/** 星图标签不能叠成一团：可见标签两两不得相交。 */
async function assertLabelsReadable(page, where) {
  const info = await page.evaluate(() => {
    const rects = [...document.querySelectorAll('#labels .lbl')]
      .filter((element) => element.style.visibility !== 'hidden')
      .map((element) => {
        const box = element.getBoundingClientRect();
        return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, text: element.textContent };
      });
    const collisions = [];
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        const a = rects[i];
        const b = rects[j];
        if (a.left < b.right - 2 && a.right - 2 > b.left && a.top < b.bottom - 2 && a.bottom - 2 > b.top) {
          collisions.push(a.text + ' ∩ ' + b.text);
        }
      }
    }
    return { count: rects.length, collisions };
  });
  assert(info.count >= 3, `${where}可见标签太少（${info.count} 个），取景或标签层异常`);
  assertEqual(info.collisions.length, 0, `${where}标签互相重叠：` + info.collisions.join('；'));
}

// ───────────────────────── ① 星图首屏 ─────────────────────────

async function flowGraph(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  const info = await page.evaluate(() => {
    const stats = {};
    for (const dd of document.querySelectorAll('#hud-stats dd[data-stat]')) {
      stats[dd.dataset.stat] = Number(dd.textContent.trim());
    }
    const legendTypes = [...document.querySelectorAll('#legend button[data-type]')].map(
      (button) => button.dataset.type,
    );
    const typeIds = [...new Set(wikiBrain.nodes.map((node) => node.type))];
    const lampCounts = { green: 0, yellow: 0, red: 0 };
    for (const node of wikiBrain.nodes) lampCounts[node.lamp] = (lampCounts[node.lamp] || 0) + 1;
    const canvas = document.querySelector('#graph canvas');
    return {
      mode: wikiBrain.mode,
      nodeCount: wikiBrain.graph.nodeCount,
      linkCount: wikiBrain.graph.links.length,
      edgeCount: wikiBrain.graph.edgeCount,
      pairCount: wikiBrain.graph.pairCount,
      backboneCount: wikiBrain.graph.backboneCount,
      showAll: wikiBrain.graph.showAll,
      labelCount: wikiBrain.graph.labelCount,
      typeIds,
      stats,
      legendTypes,
      lampCounts,
      canvas: canvas ? { width: canvas.width, height: canvas.height } : null,
      kbTitle: document.getElementById('kb-title').textContent.trim(),
      a11yCount: document.querySelectorAll('#a11y-node-list button').length,
      navs: [...document.querySelectorAll('.rail-btn[data-nav]')].map((button) => button.dataset.nav),
      hasAskPanel: Boolean(document.getElementById('ask-panel')),
      hasPageActions: Boolean(document.getElementById('page-actions')),
      hudStatCount: document.querySelectorAll('#hud-stats dd[data-stat]').length,
    };
  });

  assertEqual(info.mode, 'api', '默认应走真 API（不是 demo 模式）');
  assert(info.nodeCount >= 20, '星图节点太少：' + info.nodeCount);
  assert(info.canvas && info.canvas.width > 100, '星图画布没有渲染');
  assert(info.labelCount > 0, '画布上没有标签（取景或标签层异常）');
  assert(info.kbTitle.length > 0, '顶部没有显示知识库名');

  // 顶部计数 vs 图与图例
  assertEqual(info.stats.pages, info.nodeCount, '顶部「页面」与图节点数不一致');
  // 顶部「连线」= 知识库关系总数（graph.edges 有向边）；默认画的是降密后的主干，二者不再相等。
  assertEqual(info.stats.edges, info.edgeCount, '顶部「连线」与关系总数不一致');
  assertEqual(info.linkCount, info.backboneCount, '默认视图应只画主干连线');
  assertEqual(info.showAll, false, '默认不应处于「全部关系」状态');
  assert(info.linkCount < info.edgeCount, `默认主干没有降密：可见 ${info.linkCount} / 总共 ${info.edgeCount}`);
  assert(info.backboneCount <= info.pairCount && info.pairCount <= info.edgeCount, '主干/无向对/有向边计数关系不对');
  // 主题已退役：图例与顶部统计都改按「页面类型」（Case/Concept/Entity/Procedure/Overview/Source）。
  assertEqual(info.stats.types, info.typeIds.length, '顶部「类型」与图里不同类型数不一致');
  assertEqual(info.legendTypes.length, info.typeIds.length, '图例里的类型数与图里不同类型数不一致');
  for (const id of info.typeIds) assert(info.legendTypes.includes(id), `图例缺少类型 ${id}`);
  assertEqual(info.stats.verified, info.lampCounts.green, '顶部「已复核」与绿灯节点数不一致');
  assertEqual(info.stats.unverified, info.lampCounts.yellow, '顶部「待复核」与黄灯节点数不一致');
  assertEqual(info.lampCounts.green + info.lampCounts.yellow + info.lampCounts.red, info.nodeCount, '三色灯之和不等于页面数');
  assertEqual(info.hudStatCount, 7, '顶部状态条的计数项不是 7 个');
  assertEqual(info.a11yCount, info.nodeCount, '读屏节点列表条数与节点数不一致');

  // 契约里 B2 的挂载点
  assert(info.hasAskPanel, '缺少 #ask-panel 挂载点');
  assert(info.hasPageActions, '缺少 #page-actions 挂载点');
  for (const nav of ['import', 'review', 'settings']) assert(info.navs.includes(nav), `左侧导航缺少 ${nav}`);

  await ctx.shot('01-graph.png');
  await assertLabelsReadable(page, '默认视图下');

  // 配色方案切换（只在星图工具栏）：默认方案一，点一下切到方案二并持久化，再点回去。
  await page.evaluate(() => {
    try {
      localStorage.removeItem('wiki-brain:palette');
    } catch {
      /* ignore */
    }
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady(page);
  const palette0 = await page.evaluate(() => {
    const button = document.querySelector('.dock .tools button[data-act="palette"]');
    return {
      exists: Boolean(button),
      scheme: button?.dataset.palette || '',
      body: document.body.dataset.palette || '',
      label: button?.querySelector('.tool-palette-label')?.textContent.trim() || '',
      title: button?.getAttribute('title') || '',
      pressed: button?.getAttribute('aria-pressed'),
      haspopup: button?.getAttribute('aria-haspopup'),
      expanded: button?.getAttribute('aria-expanded'),
      labButton: Boolean(document.querySelector('.dock .tools button[data-act="palette-lab"]')),
      menuHidden: document.getElementById('palette-menu')?.hidden ?? null,
    };
  });
  assert(palette0.exists, '星图工具栏缺少配色方案按钮');
  assert(palette0.labButton, '工具栏缺少调色盘按钮（应该在配色按钮右边）');
  assertEqual(palette0.scheme, 'a', '默认配色方案不是 A');
  assertEqual(palette0.body, 'a', 'body[data-palette] 不是 a');
  assert(/配色 A/.test(palette0.title), '配色按钮 tooltip 没有显示当前方案名：' + palette0.title);
  assertEqual(palette0.label, '配色 A', '配色按钮文案不对：' + palette0.label);
  assertEqual(palette0.pressed, null, '配色按钮改成了菜单触发器，不该再有 aria-pressed');
  assertEqual(palette0.haspopup, 'menu', '配色按钮没有 aria-haspopup=menu');
  assertEqual(palette0.expanded, 'false', '菜单默认应该是收起的');
  assertEqual(palette0.menuHidden, true, '配色菜单默认应该 hidden');

  /** 读一套方案的关键取色（节点缓冲 / 图例圆点 / 选中描边 / 矛盾令牌）。 */
  const readScheme = () =>
    page.evaluate(() => {
      const pick = (type) => {
        const node = wikiBrain.nodes.find((item) => item.type === type);
        return node ? wikiBrain.graphView.nodeColorHex(node.id) : '';
      };
      return {
        scheme: document.querySelector('.dock .tools button[data-act="palette"]')?.dataset.palette || '',
        body: document.body.dataset.palette || '',
        label: document.querySelector('.dock .tools button[data-act="palette"] .tool-palette-label')?.textContent.trim() || '',
        colors: {
          Case: pick('Case'),
          Concept: pick('Concept'),
          Entity: pick('Entity'),
          Procedure: pick('Procedure'),
          Overview: pick('Overview'),
          Source: pick('Source'),
        },
        legendDot: getComputedStyle(document.querySelector('#legend button[data-type="Case"] .dot')).backgroundColor,
        accent: wikiBrain.graphView.accentHex,
        selectionAccent: getComputedStyle(document.documentElement).getPropertyValue('--selection-accent').trim(),
        conflict: getComputedStyle(document.body).getPropertyValue('--conflict').trim(),
      };
    });

  /** 打开配色菜单 → 选中某个方案（菜单式交互，取代旧的三态循环）。 */
  const pickScheme = async (id) => {
    await page.click('.dock .tools button[data-act="palette"]');
    await page.waitForFunction(() => document.getElementById('palette-menu')?.hidden === false, { timeout: 5000 });
    await page.click(`#palette-menu [data-scheme-pick="${id}"]`);
    await page.waitForFunction((target) => document.body.dataset.palette === target, { timeout: 5000 }, id);
  };

  // A 冰河（默认）
  const ice = await readScheme();
  assertEqual(
    JSON.stringify(ice.colors),
    JSON.stringify({ Case: 'a2d1ff', Concept: '1bd0dc', Entity: '4e8fe1', Procedure: 'b49fd5', Overview: '797c7e', Source: '83bf9b' }),
    '默认方案 A 取色不对：' + JSON.stringify(ice.colors),
  );
  assertEqual(ice.legendDot, 'rgb(162, 209, 255)', '方案 A 下 Case 图例圆点颜色不对：' + ice.legendDot);
  assert(/^ffc53d$/i.test(ice.accent), '方案 A 下选中描边不是琥珀 #FFC53D：' + ice.accent);
  assert(/^#?ff3b30$/i.test(ice.conflict), '方案 A 下 --conflict 不是正红：' + ice.conflict);

  // 菜单：3 个内置方案 + 新建入口，当前方案高亮、内置行没有删除
  await page.click('.dock .tools button[data-act="palette"]');
  await page.waitForFunction(() => document.getElementById('palette-menu')?.hidden === false, { timeout: 5000 });
  const menu0 = await page.evaluate(() => ({
    expanded: document.querySelector('.dock .tools button[data-act="palette"]')?.getAttribute('aria-expanded'),
    isOn: document.querySelector('.dock .tools button[data-act="palette"]')?.classList.contains('is-on'),
    newEntry: Boolean(document.querySelector('#palette-menu [data-palette-new]')),
    rows: [...document.querySelectorAll('#palette-menu .menu-row')].map((row) => ({
      scheme: row.dataset.scheme,
      active: row.classList.contains('is-active'),
      checked: row.querySelector('[data-scheme-pick]')?.getAttribute('aria-checked'),
      swatches: row.querySelectorAll('.menu-swatch').length,
      name: row.querySelector('.menu-name')?.textContent.trim() || '',
      del: Boolean(row.querySelector('[data-scheme-delete]')),
    })),
  }));
  assertEqual(menu0.expanded, 'true', '打开菜单后 aria-expanded 不是 true');
  assert(menu0.isOn, '打开菜单后按钮没有 .is-on');
  assert(menu0.newEntry, '菜单里没有「新建配色方案」入口');
  assertEqual(menu0.rows.length, 3, '菜单里内置方案不是 3 个：' + menu0.rows.length);
  assertEqual(
    JSON.stringify(menu0.rows.map((row) => row.scheme)),
    JSON.stringify(['a', 'b', 'c']),
    '菜单方案顺序不对：' + JSON.stringify(menu0.rows.map((row) => row.scheme)),
  );
  assert(menu0.rows.every((row) => row.swatches === 6), '菜单每行应该有 6 个类型色块');
  assert(menu0.rows[0].active && menu0.rows[0].checked === 'true', '当前方案 A 没有高亮/勾选');
  assert(menu0.rows.every((row) => !row.del), '内置方案不该有删除按钮');
  assertEqual(menu0.rows[1].name, '配色 B', '方案名不是「配色 B」：' + menu0.rows[1].name);

  // 菜单里点 B → 切到炉火
  await page.click('#palette-menu [data-scheme-pick="b"]');
  await page.waitForFunction(() => document.body.dataset.palette === 'b', { timeout: 5000 });
  await page.waitForFunction(() => document.getElementById('palette-menu')?.hidden === true, { timeout: 5000 });
  const ember = await readScheme();
  assertEqual(ember.scheme, 'b', '菜单里选 B 没有切过去');
  assert(/^da8cb1$/i.test(ember.colors.Case), '方案 B 下 Case 颜色不对：' + ember.colors.Case);
  assert(/^b8585e$/i.test(ember.colors.Procedure), '方案 B 下流程颜色不对：' + ember.colors.Procedure);
  assert(/^e3f0fb$/i.test(ember.accent), '方案 B 下选中描边不是 #E3F0FB：' + ember.accent);
  assert(/22d3ee/i.test(ember.conflict), '方案 B 下矛盾色不是冷青：' + ember.conflict);

  // C 双极
  await pickScheme('c');
  const bipolar = await readScheme();
  assert(/^f0adaa$/i.test(bipolar.colors.Case), '方案 C 下 Case 颜色不对：' + bipolar.colors.Case);
  assert(/^009bb4$/i.test(bipolar.colors.Procedure), '方案 C 下流程颜色不对：' + bipolar.colors.Procedure);
  assert(/^f2f8ff$/i.test(bipolar.accent), '方案 C 下选中描边不是 #F2F8FF：' + bipolar.accent);
  assert(/ff1744/i.test(bipolar.conflict), '方案 C 下矛盾色不是 #FF1744：' + bipolar.conflict);

  // 回到 A
  await pickScheme('a');
  const backToIce = await readScheme();
  assert(/^a2d1ff$/i.test(backToIce.colors.Case), '回到 A 后 Case 颜色没有恢复：' + backToIce.colors.Case);
  assert(/^ffc53d$/i.test(backToIce.accent), '回到 A 后选中描边没有恢复琥珀：' + backToIce.accent);

  // ── 调色盘：草稿预览 → 保存并替换 → 取消 → 恢复默认 → 未保存关闭回滚 ──
  await page.click('.dock .tools button[data-act="palette-lab"]');
  await page.waitForSelector('#palette-lab.is-open', { timeout: 5000 });
  const lab = await page.evaluate(() => {
    const host = document.getElementById('palette-lab');
    const rows = [...host.querySelectorAll('.lab-row')];
    return {
      expanded: document.querySelector('.dock .tools button[data-act="palette-lab"]')?.getAttribute('aria-expanded'),
      fields: rows.map((row) => row.dataset.field),
      inputs: rows.map((row) => row.querySelector('input.lab-input')?.value || ''),
      hexes: rows.map((row) => row.querySelector('.lab-hex')?.textContent.trim() || ''),
      contrast: rows.map((row) => row.querySelector('.lab-contrast')?.textContent.trim() || ''),
      oklch: rows.map((row) => row.querySelector('.lab-oklch')?.textContent.trim() || ''),
      status: host.querySelector('.lab-status')?.textContent.trim() || '',
      builtin: host.dataset.builtin,
      dirty: host.dataset.dirty,
      saveDisabled: host.querySelector('[data-lab-save]')?.disabled,
      restoreHidden: host.querySelector('[data-lab-restore]')?.hidden,
      restoreDisabled: host.querySelector('[data-lab-restore]')?.disabled,
      schemeLabel: host.querySelector('.lab-scheme')?.textContent.trim() || '',
      copy: Boolean(host.querySelector('[data-lab-copy]')),
    };
  });
  assertEqual(lab.expanded, 'true', '打开调色盘后按钮 aria-expanded 不是 true');
  assertEqual(
    JSON.stringify(lab.fields),
    JSON.stringify(['Case', 'Concept', 'Entity', 'Procedure', 'Overview', 'Source', 'conflict', 'selection']),
    '调色盘 8 行顺序不对：' + JSON.stringify(lab.fields),
  );
  assertEqual(lab.inputs[0], '#a2d1ff', '调色盘 Case 取色器初值不对：' + lab.inputs[0]);
  assertEqual(lab.hexes[0], '#A2D1FF', '调色盘 Case hex 文本不对：' + lab.hexes[0]);
  assert(/^\d+\.\d$/.test(lab.contrast[0]), '调色盘没有显示对比度：' + lab.contrast[0]);
  assert(/L\s*\.\d+/.test(lab.oklch[0]), '调色盘没有显示 OKLCH：' + lab.oklch[0]);
  assert(/配色 A/.test(lab.schemeLabel), '调色盘没有显示当前方案名：' + lab.schemeLabel);
  assertEqual(lab.builtin, 'true', '内置方案的调色盘 data-builtin 不是 true');
  assertEqual(lab.dirty, 'false', '刚打开调色盘就有未保存修改');
  assertEqual(lab.saveDisabled, true, '没有改动时「保存并替换方案」应该是禁用的');
  assertEqual(lab.restoreHidden, false, '内置方案应该显示「恢复默认」');
  assert(lab.copy, '调色盘缺少「复制配色 JSON」');

  // 改色 = 草稿预览：球变了，但还没落盘
  await page.evaluate(() => {
    const input = document.querySelector('#palette-lab .lab-row[data-field="Case"] input.lab-input');
    input.value = '#ff00aa';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForFunction(
    () => wikiBrain.graphView.nodeColorHex(wikiBrain.nodes.find((node) => node.type === 'Case')?.id || '') === 'ff00aa',
    { timeout: 5000 },
  );
  const draft = await page.evaluate(() => ({
    dirty: document.getElementById('palette-lab')?.dataset.dirty,
    status: document.querySelector('#palette-lab .lab-status')?.textContent.trim() || '',
    stored: localStorage.getItem('wiki-brain:palettes'),
    savedCase: wikiBrain.savedPalette?.color?.Case || '',
  }));
  assertEqual(draft.dirty, 'true', '改色后 data-dirty 不是 true');
  assert(/未保存/.test(draft.status), '改色后状态没有提示未保存：' + draft.status);
  assertEqual(draft.savedCase.toLowerCase(), '#a2d1ff', '草稿阶段不应该改动已保存值：' + draft.savedCase);
  assert(!/ff00aa/i.test(draft.stored || ''), '草稿阶段不应该落盘：' + draft.stored);

  // 保存并替换
  await page.click('#palette-lab [data-lab-save]');
  await page.waitForFunction(
    () => document.getElementById('palette-lab')?.dataset.dirty === 'false',
    { timeout: 5000 },
  );
  const saved = await page.evaluate(() => ({
    stored: JSON.parse(localStorage.getItem('wiki-brain:palettes') || 'null'),
    caseColor: wikiBrain.graphView.nodeColorHex(wikiBrain.nodes.find((node) => node.type === 'Case')?.id || '') || '',
    legendDot: getComputedStyle(document.querySelector('#legend button[data-type="Case"] .dot')).backgroundColor,
    status: document.querySelector('#palette-lab .lab-status')?.textContent.trim() || '',
  }));
  assertEqual(saved.stored?.builtins?.a?.color?.Case, '#FF00AA', '保存后内置方案 A 的 Case 覆盖没有写入：' + JSON.stringify(saved.stored));
  assertEqual(saved.caseColor, 'ff00aa', '保存后节点颜色不对：' + saved.caseColor);
  assertEqual(saved.legendDot, 'rgb(255, 0, 170)', '保存后图例圆点没有更新：' + saved.legendDot);
  assert(/已保存/.test(saved.status), '保存后状态没有提示已保存：' + saved.status);

  // 取消修改
  await page.evaluate(() => {
    const input = document.querySelector('#palette-lab .lab-row[data-field="Concept"] input.lab-input');
    input.value = '#445566';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForFunction(
    () => wikiBrain.graphView.nodeColorHex(wikiBrain.nodes.find((node) => node.type === 'Concept')?.id || '') === '445566',
    { timeout: 5000 },
  );
  await page.click('#palette-lab [data-lab-cancel]');
  await page.waitForFunction(
    () => wikiBrain.graphView.nodeColorHex(wikiBrain.nodes.find((node) => node.type === 'Concept')?.id || '') === '1bd0dc',
    { timeout: 5000 },
  );

  // 恢复默认：内置方案回到代码基准
  await page.click('#palette-lab [data-lab-restore]');
  await page.waitForFunction(
    () => wikiBrain.graphView.nodeColorHex(wikiBrain.nodes.find((node) => node.type === 'Case')?.id || '') === 'a2d1ff',
    { timeout: 5000 },
  );
  const restored = await page.evaluate(() => ({
    builtins: JSON.parse(localStorage.getItem('wiki-brain:palettes') || 'null')?.builtins,
    restoreDisabled: document.querySelector('#palette-lab [data-lab-restore]')?.disabled,
  }));
  assertEqual(Object.keys(restored.builtins || {}).length, 0, '恢复默认后 builtins 应该是空的：' + JSON.stringify(restored.builtins));
  assertEqual(restored.restoreDisabled, true, '恢复默认后按钮应该重新禁用');

  // 有未保存修改时关闭面板 → 回滚
  await page.evaluate(() => {
    const input = document.querySelector('#palette-lab .lab-row[data-field="Entity"] input.lab-input');
    input.value = '#778899';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForFunction(
    () => wikiBrain.graphView.nodeColorHex(wikiBrain.nodes.find((node) => node.type === 'Entity')?.id || '') === '778899',
    { timeout: 5000 },
  );
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('palette-lab')?.hidden === true, { timeout: 5000 });
  await page.waitForFunction(
    () => wikiBrain.graphView.nodeColorHex(wikiBrain.nodes.find((node) => node.type === 'Entity')?.id || '') === '4e8fe1',
    { timeout: 5000 },
  );

  // 自建方案：新建 D → 改色 → 保存 → 刷新仍在 → 删除
  await page.click('.dock .tools button[data-act="palette"]');
  await page.waitForFunction(() => document.getElementById('palette-menu')?.hidden === false, { timeout: 5000 });
  await page.click('#palette-menu [data-palette-new]');
  await page.waitForFunction(() => document.body.dataset.palette === 'd', { timeout: 5000 });
  const custom = await page.evaluate(() => ({
    label: document.querySelector('.dock .tools button[data-act="palette"] .tool-palette-label')?.textContent.trim() || '',
    stored: JSON.parse(localStorage.getItem('wiki-brain:palettes') || 'null'),
    rows: [...document.querySelectorAll('#palette-menu .menu-row')].map((row) => row.dataset.scheme),
  }));
  assertEqual(custom.label, '配色 D', '新建方案后按钮文案不是「配色 D」：' + custom.label);
  assertEqual(custom.stored?.custom?.length, 1, '新建方案没有写进 custom：' + JSON.stringify(custom.stored));
  assertEqual(custom.stored?.custom?.[0]?.id, 'd', '新建方案 id 不是 d');
  assert(custom.rows.includes('d'), '新建后菜单里没有「配色 D」行');

  await page.click('.dock .tools button[data-act="palette-lab"]');
  await page.waitForSelector('#palette-lab.is-open', { timeout: 5000 });
  const customLab = await page.evaluate(() => ({
    builtin: document.getElementById('palette-lab')?.dataset.builtin,
    restoreHidden: document.querySelector('#palette-lab [data-lab-restore]')?.hidden,
    schemeLabel: document.querySelector('#palette-lab .lab-scheme')?.textContent.trim() || '',
  }));
  assertEqual(customLab.builtin, 'false', '自建方案的 data-builtin 不是 false');
  assertEqual(customLab.restoreHidden, true, '自建方案不该有「恢复默认」');
  assert(/配色 D/.test(customLab.schemeLabel), '自建方案调色盘标题不对：' + customLab.schemeLabel);
  await page.evaluate(() => {
    const input = document.querySelector('#palette-lab .lab-row[data-field="Case"] input.lab-input');
    input.value = '#112233';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('#palette-lab [data-lab-save]');
  await page.waitForFunction(() => document.getElementById('palette-lab')?.dataset.dirty === 'false', { timeout: 5000 });
  const customSaved = await page.evaluate(() => JSON.parse(localStorage.getItem('wiki-brain:palettes') || 'null'));
  assertEqual(customSaved?.custom?.[0]?.color?.Case, '#112233', '自建方案保存后颜色不对：' + JSON.stringify(customSaved));

  // 刷新后仍是自建方案 + 保存的颜色
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady(page);
  const afterReload = await page.evaluate(() => ({
    palette: wikiBrain.palette,
    caseColor: wikiBrain.graphView.nodeColorHex(wikiBrain.nodes.find((node) => node.type === 'Case')?.id || '') || '',
    label: document.querySelector('.dock .tools button[data-act="palette"] .tool-palette-label')?.textContent.trim() || '',
  }));
  assertEqual(afterReload.palette, 'd', '刷新后没有恢复自建方案 D');
  assertEqual(afterReload.caseColor, '112233', '刷新后自建方案的颜色丢了：' + afterReload.caseColor);
  assertEqual(afterReload.label, '配色 D', '刷新后按钮文案不是「配色 D」：' + afterReload.label);

  // 删除自己建的 D → 回到 A
  await page.click('.dock .tools button[data-act="palette"]');
  await page.waitForFunction(() => document.getElementById('palette-menu')?.hidden === false, { timeout: 5000 });
  await page.click('#palette-menu [data-scheme-delete="d"]');
  await page.waitForFunction(() => document.body.dataset.palette === 'a', { timeout: 5000 });
  const afterDelete = await page.evaluate(() => ({
    stored: JSON.parse(localStorage.getItem('wiki-brain:palettes') || 'null'),
    rows: [...document.querySelectorAll('#palette-menu .menu-row')].map((row) => row.dataset.scheme),
  }));
  assertEqual(afterDelete.stored?.custom?.length, 0, '删除后 custom 应该为空：' + JSON.stringify(afterDelete.stored));
  assertEqual(JSON.stringify(afterDelete.rows), JSON.stringify(['a', 'b', 'c']), '删除后菜单应该只剩 3 个内置方案');
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    try {
      localStorage.removeItem('wiki-brain:palettes');
      localStorage.removeItem('wiki-brain:palette');
      localStorage.removeItem('wiki-brain:palette-overrides');
    } catch {
      /* ignore */
    }
  });

  // 导航 → 侧栏容器 → Esc 关闭
  await page.click('.rail-btn[data-nav="import"]');
  await page.waitForSelector('#panel-import:not([hidden])', { timeout: 5000 });
  const panel = await page.evaluate(() => ({
    open: !document.getElementById('side-panel').hidden,
    title: document.getElementById('side-title').textContent.trim(),
    mount: Boolean(document.getElementById('import-mount')),
  }));
  assert(panel.open, '资料面板没打开');
  assertEqual(panel.title, '资料', '资料面板标题不对');
  assert(panel.mount, '缺少 #import-mount 挂载点');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('side-panel').hidden === true, { timeout: 5000 });

  assertNoConsoleErrors(errors);
}

// ───────────────────────── ② 点节点 → 详情抽屉 ─────────────────────────

async function flowDetail(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  const NODE = 'entity/paged-kv';
  const expectedTitle = await page.evaluate((id) => wikiBrain.state.nodesById.get(id)?.title, NODE);
  assert(expectedTitle, '夹具里找不到页面 ' + NODE);

  await clickNode(page, NODE);
  await page.waitForFunction(() => wikiBrain.detail.isOpen() && Boolean(document.querySelector('#detail-body .drawer-title')), {
    timeout: 10000,
  });
  await settleCamera(page);

  const detail = await page.evaluate(() => {
    const body = document.getElementById('detail-body');
    const img = body.querySelector('.md-body img');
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
      assetSrc: img?.getAttribute('src') || '',
      assetLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
      loadingText: body.textContent.includes('载入页面…'),
      actionsPageId: document.getElementById('page-actions').dataset.pageId,
      ariaLabel: document.getElementById('detail-drawer').getAttribute('aria-label'),
    };
  });

  assertEqual(detail.id, NODE, '详情抽屉没打开到目标页面');
  assertEqual(detail.title, expectedTitle, '详情标题不对');
  assert(!detail.loadingText, '详情还在载入状态');
  assert(detail.blocks >= 4, '正文没有渲染出内容（块数 ' + detail.blocks + '）');
  assert(detail.headings >= 2, '正文没有渲染出小节标题');
  assert(detail.footnotes >= 1, '正文里的脚注没有渲染成可点的出处');
  assert(detail.outLinks >= 1, '出链区没有可点的页面');
  assert(detail.backLinks >= 1, '入链区没列出页面');
  assert(detail.sources >= 1, '溯源区没列出原始资料');
  assert(/\/api\/wiki-brain\/asset\?path=raw%2F/.test(detail.assetSrc), '正文里的相对图片没有改写成 /asset：' + detail.assetSrc);
  assert(detail.assetLoaded, '改写后的图片没有加载成功');
  assertEqual(detail.actionsPageId, NODE, '#page-actions 没带上 data-page-id（B2 挂载点）');
  assertEqual(detail.ariaLabel, '页面详情', '详情抽屉缺少 aria-label');

  await ctx.shot('02-detail.png');

  // 脚注 → 跳到溯源条目
  await page.evaluate(() => document.querySelector('.md-body sup.fn a')?.click());
  await delay(250);
  const focusId = await page.evaluate(() => document.activeElement?.id || '');
  assert(focusId.startsWith('source-'), '点脚注没有跳到溯源条目（focus=' + focusId + '）');

  // 出链 chip → 换页
  const outTarget = await page.evaluate(() => {
    const chip = document.querySelector('#detail-body section[data-section="links"] .chip:not([disabled])');
    const id = chip?.dataset.selectPage;
    chip?.click();
    return id || null;
  });
  assert(outTarget, '出链 chip 没有可点目标');
  await page.waitForFunction(
    (target) => wikiBrain.selectedId === target && document.querySelector('#detail-body .drawer-title'),
    { timeout: 10000 },
    outTarget,
  );
  const afterOut = await page.evaluate(() => ({ id: wikiBrain.detail.current()?.id, title: document.querySelector('#detail-body .drawer-title')?.textContent.trim() }));
  assertEqual(afterOut.id, outTarget, '点出链没有切换页面');
  assert(afterOut.title.length > 0, '切换后详情没有标题');

  // 入链 chip → 换回
  const backTarget = await page.evaluate(() => {
    const chips = [...document.querySelectorAll('#detail-body section[data-section="backlinks"] .chip:not([disabled])')];
    const chip = chips.find((item) => item.dataset.selectPage);
    const id = chip?.dataset.selectPage;
    chip?.click();
    return id || null;
  });
  assert(backTarget, '入链 chip 没有可点目标');
  await page.waitForFunction((target) => wikiBrain.selectedId === target, { timeout: 10000 }, backTarget);

  // Esc 关闭
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => wikiBrain.detail.isOpen() === false, { timeout: 5000 });

  assertNoConsoleErrors(errors);
}

// ───────────────────────── ③ 搜索 → 候选 → 回车 ─────────────────────────

async function flowSearch(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  const QUERY = '显存打满';
  await page.focus('#search');
  await page.type('#search', QUERY, { delay: 25 });
  await page.waitForSelector('#search-hits:not([hidden]) .hit', { timeout: 10000 });

  const list = await page.evaluate(() => ({
    expanded: document.getElementById('search').getAttribute('aria-expanded'),
    hits: [...document.querySelectorAll('#search-hits .hit')].map((row) => ({
      id: row.dataset.pageId,
      selected: row.getAttribute('aria-selected'),
      title: row.querySelector('.hit-title')?.textContent.trim(),
      section: row.querySelector('.hit-section')?.textContent.trim(),
      hasSnippet: Boolean(row.querySelector('.hit-snippet')?.textContent.trim()),
    })),
    activeDescendant: document.getElementById('search').getAttribute('aria-activedescendant'),
  }));

  assertEqual(list.expanded, 'true', '搜索框没有展开 aria-expanded');
  assert(list.hits.length >= 1, '搜索「' + QUERY + '」没有候选');
  assertEqual(list.hits[0].selected, 'true', '第一项候选没有被标为选中');
  assertEqual(list.activeDescendant, 'search-opt-0', 'aria-activedescendant 没指向第一项');
  assert(list.hits[0].title && list.hits[0].hasSnippet, '候选项缺少标题或摘要');
  assert(
    list.hits.some((hit) => hit.id === 'concept/kv-cache-full'),
    '候选里没有「显存打满」页：' + list.hits.map((hit) => hit.id).join(','),
  );

  // ↓ 换一项再回第一项
  await page.keyboard.press('ArrowDown');
  await delay(120);
  const afterDown = await page.evaluate(() => document.getElementById('search').getAttribute('aria-activedescendant'));
  assertEqual(afterDown, 'search-opt-1', '方向键没有移动搜索候选');
  await page.keyboard.press('ArrowUp');
  await delay(120);

  await ctx.shot('03-search.png');

  const firstId = list.hits[0].id;
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => wikiBrain.detail.isOpen(), { timeout: 10000 });
  await page.waitForFunction((id) => wikiBrain.selectedId === id, { timeout: 10000 }, firstId);

  const picked = await page.evaluate(() => ({
    selected: wikiBrain.selectedId,
    title: document.querySelector('#detail-body .drawer-title')?.textContent.trim(),
    expected: wikiBrain.state.nodesById.get(wikiBrain.selectedId)?.title,
    query: document.getElementById('search').value,
    panelHidden: document.getElementById('search-hits').hidden,
  }));
  assertEqual(picked.selected, firstId, '回车没有选中第一项候选');
  assertEqual(picked.title, picked.expected, '详情标题与候选页面不一致');
  assertEqual(picked.query, '', '选中后搜索框没有清空');
  assert(picked.panelHidden, '选中后候选面板没有收起');

  assertNoConsoleErrors(errors);
}

// ───────────────────────── ④ 键盘遍历 ─────────────────────────

async function flowKeyboard(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  await page.evaluate(() => {
    document.getElementById('graph').focus();
  });
  const before = await page.evaluate(() => wikiBrain.state.activeNodeId);
  assert(before, '键盘遍历前没有活动节点');

  await page.keyboard.press('ArrowRight');
  await page.waitForFunction((id) => wikiBrain.state.activeNodeId !== id, { timeout: 5000 }, before);
  const after = await page.evaluate(() => wikiBrain.state.activeNodeId);
  assert(after && after !== before, '方向键没有在节点间移动');

  const announcement = await page.evaluate(() => document.getElementById('graph-status').textContent);
  assert(announcement.includes('已选中'), '读屏状态没有播报选中项：' + announcement);
  assertEqual(
    await page.evaluate(() => wikiBrain.detail.isOpen()),
    false,
    '方向键只应选中，不应打开详情',
  );

  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction((id) => wikiBrain.state.activeNodeId === id, { timeout: 5000 }, before);

  await page.keyboard.press('Enter');
  await page.waitForFunction(() => wikiBrain.detail.isOpen(), { timeout: 8000 });
  assertEqual(await page.evaluate(() => wikiBrain.detail.current()?.id), before, 'Enter 打开的页面不是当前活动节点');
  await settleCamera(page);
  await ctx.shot('04-keyboard.png');

  // 读屏节点列表：Tab 到列表里，焦点即选中，点激活 → 打开详情
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => wikiBrain.detail.isOpen() === false, { timeout: 5000 });
  const listId = await page.evaluate(() => {
    const button = document.querySelector('#a11y-node-list button');
    button?.focus();
    return button?.dataset.nodeId || null;
  });
  assert(listId, '读屏节点列表为空');
  await page.waitForFunction((id) => wikiBrain.selectedId === id, { timeout: 5000 }, listId);
  const current = await page.evaluate(() => document.querySelector('#a11y-node-list button[aria-current="true"]')?.dataset.nodeId);
  assertEqual(current, listId, '读屏列表没有标出 aria-current');
  await page.evaluate(() => document.querySelector('#a11y-node-list button')?.click());
  await page.waitForFunction(() => wikiBrain.detail.isOpen(), { timeout: 8000 });
  assertEqual(await page.evaluate(() => wikiBrain.detail.current()?.id), listId, '读屏列表点击没有打开对应详情');

  assertNoConsoleErrors(errors);
}

// ───────────────────────── ⑤ 2D/3D、领域隔离、标签 ─────────────────────────

async function flowViews(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);

  // 2D
  await page.click('[data-dim="2"]');
  await page.waitForFunction(() => wikiBrain.graph.is2D === true, { timeout: 8000 });
  const twoD = await page.evaluate(() => ({
    pressed: document.querySelector('[data-dim="2"]').getAttribute('aria-pressed'),
    pressed3: document.querySelector('[data-dim="3"]').getAttribute('aria-pressed'),
    rotateDisabled: document.querySelector('[data-act="rotate"]').disabled,
    flat: wikiBrain.graph.nodes.every((node) => node.z === 0),
  }));
  assertEqual(twoD.pressed, 'true', '2D 按钮没有按下');
  assertEqual(twoD.pressed3, 'false', '切到 2D 后 3D 按钮仍然按下');
  assert(twoD.rotateDisabled, '2D 下自转按钮没有禁用');
  assert(twoD.flat, '2D 下节点 z 不为 0');
  await settleCamera(page);
  await ctx.shot('05-2d.png');

  // 3D
  await page.click('[data-dim="3"]');
  await page.waitForFunction(() => wikiBrain.graph.is2D === false, { timeout: 8000 });
  const threeD = await page.evaluate(() => ({
    pressed: document.querySelector('[data-dim="3"]').getAttribute('aria-pressed'),
    rotated: wikiBrain.graph.nodes.some((node) => node.z !== 0),
  }));
  assertEqual(threeD.pressed, 'true', '3D 按钮没有按下');
  assert(threeD.rotated, '切回 3D 后节点没有恢复 z');

  // 打开一页详情，再切类型隔离：应清掉选中
  await page.evaluate(() => wikiBrain.openPage('entity/paged-kv'));
  await page.waitForFunction(() => wikiBrain.detail.isOpen(), { timeout: 8000 });

  const typeId = await page.evaluate(() => document.querySelector('#legend button[data-type]')?.dataset.type);
  assert(typeId, '图例里没有类型按钮');
  await page.click(`#legend button[data-type="${typeId}"]`);
  await page.waitForFunction((id) => wikiBrain.state.isolated === id, { timeout: 5000 }, typeId);
  await settleCamera(page);
  const isolated = await page.evaluate((id) => ({
    dimmed: wikiBrain.graph.dimmedCount(),
    total: wikiBrain.nodes.length,
    selected: wikiBrain.selectedId,
    drawerOpen: wikiBrain.detail.isOpen(),
    pressed: document.querySelector(`#legend button[data-type="${id}"]`).getAttribute('aria-pressed'),
    active: document.querySelector(`#legend button[data-type="${id}"]`).classList.contains('is-on'),
    inType: wikiBrain.nodes.filter((node) => node.type === id).length,
  }), typeId);
  assert(isolated.dimmed > 0, '类型隔离后没有节点被压暗');
  assertEqual(isolated.dimmed, isolated.total - isolated.inType, '压暗的节点数不等于该类型外节点数');
  assertEqual(isolated.selected, null, '类型隔离后没有清掉选中');
  assertEqual(isolated.drawerOpen, false, '类型隔离后详情抽屉没关');
  assertEqual(isolated.pressed, 'true', '图例按钮没有标为按下');
  assert(isolated.active, '图例按钮没有加 is-on');
  await ctx.shot('05-isolate.png');
  await assertLabelsReadable(page, '类型隔离下');

  // 取消隔离
  await page.click(`#legend button[data-type="${typeId}"]`);
  await page.waitForFunction(() => wikiBrain.state.isolated === null, { timeout: 5000 });
  await delay(400);
  const restored = await page.evaluate((id) => ({
    dimmed: wikiBrain.graph.dimmedCount(),
    pressed: document.querySelector(`#legend button[data-type="${id}"]`).getAttribute('aria-pressed'),
  }), typeId);
  assertEqual(restored.dimmed, 0, '取消隔离后仍有节点被压暗');
  assertEqual(restored.pressed, 'false', '取消隔离后图例按钮仍然是按下状态');

  // 标签开关
  const labelOn = await page.evaluate(() => document.querySelectorAll('#labels .lbl').length);
  assert(labelOn > 0, '默认没有渲染标签');
  await page.click('[data-act="labels"]');
  await page.waitForFunction(() => wikiBrain.graph.labels === false, { timeout: 5000 });
  const labelOff = await page.evaluate(() => ({
    dom: document.querySelectorAll('#labels .lbl').length,
    pressed: document.querySelector('[data-act="labels"]').getAttribute('aria-pressed'),
  }));
  assertEqual(labelOff.dom, 0, '关掉标签后 DOM 里还有标签');
  assertEqual(labelOff.pressed, 'false', '标签按钮没有取消按下');
  await page.click('[data-act="labels"]');
  await page.waitForFunction(() => wikiBrain.graph.labels === true, { timeout: 5000 });
  await page.waitForFunction(() => document.querySelectorAll('#labels .lbl').length > 0, { timeout: 5000 });

  // 降密：全部关系开关 → 全量无向线；再关 → 主干；选中页面 → 临时展开它的全部原关系。
  const densityBefore = await page.evaluate(() => ({
    links: wikiBrain.graph.links.length,
    pairs: wikiBrain.graph.pairCount,
    backbone: wikiBrain.graph.backboneCount,
    edgeCount: wikiBrain.graph.edgeCount,
  }));
  assertEqual(densityBefore.links, densityBefore.backbone, '打开「全部关系」前应只画主干');
  assert(densityBefore.links < densityBefore.pairs, '默认主干没有降密（可见线应少于全部无向对）');
  await page.click('[data-act="links"]');
  await page.waitForFunction(() => wikiBrain.graph.showAll === true, { timeout: 5000 });
  const densityAll = await page.evaluate(() => ({
    links: wikiBrain.graph.links.length,
    pairs: wikiBrain.graph.pairCount,
    pressed: document.querySelector('[data-act="links"]').getAttribute('aria-pressed'),
    title: document.querySelector('[data-act="links"]')?.getAttribute('title') || '',
  }));
  assertEqual(densityAll.links, densityAll.pairs, '「全部关系」应画出全部无向线');
  assertEqual(densityAll.pressed, 'true', '「全部关系」按钮没有按下');
  assert(/亮线|互链/.test(densityAll.title), '「全部关系」按钮缺少互链/单向说明：' + densityAll.title);
  await delay(350);
  await ctx.shot('05-links-all.png');
  await page.click('[data-act="links"]');
  await page.waitForFunction(() => wikiBrain.graph.showAll === false, { timeout: 5000 });
  const densityBack = await page.evaluate(() => ({
    links: wikiBrain.graph.links.length,
    pressed: document.querySelector('[data-act="links"]').getAttribute('aria-pressed'),
  }));
  assertEqual(densityBack.links, densityBefore.backbone, '关闭「全部关系」后没有回到主干');
  assertEqual(densityBack.pressed, 'false', '「全部关系」按钮没有取消按下');

  // 选中一个带隐藏边的页面：可见线应临时补齐它的全部原关系；关掉详情后收回。
  const hiddenPair = await page.evaluate(() => {
    const pair = wikiBrain.graph.pairs.find((item) => !item.backbone);
    return pair ? { source: pair.source, target: pair.target } : null;
  });
  assert(hiddenPair, '夹具里没有可展开的隐藏边');
  await page.evaluate((id) => wikiBrain.openPage(id), hiddenPair.source);
  await page.waitForFunction(() => wikiBrain.detail.isOpen(), { timeout: 8000 });
  const reveal = await page.evaluate(() => {
    const selected = wikiBrain.selectedId;
    const links = wikiBrain.graph.links;
    const incident = wikiBrain.graph.pairs.filter((pair) => pair.source === selected || pair.target === selected);
    const hiddenIncident = incident.filter((pair) => !pair.backbone);
    return {
      selected,
      incident: incident.length,
      hiddenIncident: hiddenIncident.length,
      visibleIncident: incident.filter((pair) => links.includes(pair)).length,
      links: links.length,
      backbone: wikiBrain.graph.backboneCount,
    };
  });
  assertEqual(reveal.selected, hiddenPair.source, '选中页面不对');
  assert(reveal.hiddenIncident > 0, '选中页面没有隐藏边可展开（夹具前提不成立）');
  assertEqual(reveal.visibleIncident, reveal.incident, '选中页面的原关系没有全部展开');
  assertEqual(reveal.links, reveal.backbone + reveal.hiddenIncident, '选中后可见线数不等于主干 + 该页隐藏边');
  await delay(350);
  await ctx.shot('05-links-focus.png');
  await page.evaluate(() => wikiBrain.closeDetail());
  await page.waitForFunction(() => wikiBrain.selectedId === null, { timeout: 5000 });
  const collapsed = await page.evaluate(() => wikiBrain.graph.links.length);
  assertEqual(collapsed, densityBefore.backbone, '关闭详情后隐藏边没有收回');

  assertNoConsoleErrors(errors);
}

// ───────────────────────── ⑥ 401 引导 ─────────────────────────

async function flowUnauthorized(ctx) {
  const { page, errors } = await ctx.open({
    intercept: async (target) => {
      await target.setRequestInterception(true);
      target.on('request', (request) => {
        const url = request.url();
        if (url.includes('/api/wiki-brain/status') || url.includes('/api/wiki-brain/graph')) {
          request
            .respond({
              status: 401,
              contentType: 'application/json; charset=utf-8',
              body: JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: '需要登录 DSH' } }),
            })
            .catch(() => {});
        } else {
          request.continue().catch(() => {});
        }
      });
    },
  });

  await page.waitForSelector('#unauthorized:not([hidden])', { timeout: 20000 });
  const gate = await page.evaluate(() => {
    const box = document.getElementById('unauthorized');
    const demo = document.getElementById('demo-link');
    return {
      appHidden: document.getElementById('app').hidden,
      bootHidden: document.getElementById('boot').hidden,
      text: box.textContent.replace(/\s+/g, ' ').trim(),
      demoHref: demo?.getAttribute('href') || '',
      demoText: demo?.textContent.trim() || '',
      demoVisible: Boolean(demo && demo.offsetParent !== null),
      inlineDemo: Boolean(document.querySelector('a[href="?demo=1"]')),
    };
  });

  assert(gate.appHidden, '401 时主界面没有隐藏');
  assert(gate.bootHidden, '401 时载入提示没有隐藏');
  assert(gate.text.includes('需要先登录 DSH'), '401 引导没有说明要登录：' + gate.text);
  assert(gate.text.includes('DSH 侧栏'), '401 引导没有指向 DSH 入口');
  // 不再链到 web/demo.html（插件包里没有这个生成物）：离线演示走内置数据（?demo=1）。
  assert(!gate.demoHref.includes('demo.html'), '401 引导里不该再有 demo.html 死链：' + gate.demoHref);
  assert(/离线演示/.test(gate.text), '401 引导没有提到离线演示：' + gate.text);
  assert(gate.inlineDemo, '401 引导缺少「用内置演示数据打开」链接');

  await ctx.shot('06-unauthorized.png');

  // 401 是预期的网络错误，控制台里只允许它
  assertNoConsoleErrors(errors, { ignore: [/401/, /Failed to load resource/i, /UNAUTHORIZED/] });
}

// ───────────────────────── ⑦ 正文清洗（XSS） ─────────────────────────

async function flowSanitize(ctx) {
  const { page, errors, dialogs } = await ctx.open();
  await waitReady(page);

  await page.evaluate(() => wikiBrain.openPage('concept/xss-demo'));
  await page.waitForFunction(
    () => wikiBrain.detail.isOpen() && (document.querySelector('#detail-body .drawer-title')?.textContent || '').includes('渲染安全测试页'),
    { timeout: 10000 },
  );
  await settleCamera(page);

  const result = await page.evaluate(() => {
    const body = document.getElementById('detail-body');
    const all = [...body.querySelectorAll('*')];
    const dangerousAttr = all.filter((element) =>
      [...element.attributes].some((attr) => /^on/i.test(attr.name) || /^javascript:/i.test(attr.value)),
    );
    const anchors = [...body.querySelectorAll('a')];
    const text = body.textContent;
    return {
      pwned: window.__xssPwned,
      scripts: body.querySelectorAll('script').length,
      iframes: body.querySelectorAll('iframe').length,
      styles: body.querySelectorAll('style').length,
      dangerousAttr: dangerousAttr.length,
      jsLinks: anchors.filter((anchor) => /^javascript:/i.test(anchor.getAttribute('href') || '')).length,
      removedMarkers: body.querySelectorAll('.link-removed').length,
      stillText: text.includes('正常文字应当保留'),
      leakedSource: /alert\(|<script|__xssPwned|onerror/i.test(text),
      safeLink: (() => {
        const anchor = anchors.find((item) => item.dataset.pageId);
        return anchor ? { id: anchor.dataset.pageId, href: anchor.getAttribute('href') } : null;
      })(),
      trigger: (() => {
        const anchor = anchors.find((item) => (item.textContent || '').includes('点我不会执行'));
        return anchor ? { href: anchor.getAttribute('href'), cls: anchor.className } : null;
      })(),
      blockedScheme: (() => {
        const anchor = anchors.find((item) => (item.textContent || '').includes('发送反馈'));
        return anchor
          ? { href: anchor.getAttribute('href'), removed: anchor.classList.contains('link-removed') }
          : null;
      })(),
      blocks: body.querySelectorAll('.md-body > *').length,
    };
  });

  assertEqual(result.pwned, undefined, '页码里的 <script> 被执行了（window.__xssPwned 被赋值）');
  assertEqual(dialogs.length, 0, '出现了 alert 弹窗：' + dialogs.join(' / '));
  assertEqual(result.scripts, 0, '正文里出现了 <script> 节点');
  assertEqual(result.iframes, 0, '正文里出现了 <iframe> 节点');
  assertEqual(result.styles, 0, '正文里出现了 <style> 节点');
  assertEqual(result.dangerousAttr, 0, '正文里还有 on* / javascript: 属性');
  assertEqual(result.jsLinks, 0, '正文里还有 javascript: 链接');
  assert(result.removedMarkers >= 1, '白名单外的协议链接没有被去掉（缺 .link-removed 标记）');
  assert(
    result.blockedScheme && !result.blockedScheme.href && result.blockedScheme.removed,
    'mailto: 链接没有被去掉：' + JSON.stringify(result.blockedScheme),
  );
  assert(result.stillText, '正常文字被误删了');
  assert(!result.leakedSource, '正文里漏出了原始 HTML / 脚本源码');
  assert(result.blocks >= 2, '测试页正文没有渲染');
  assert(result.safeLink && result.safeLink.id === 'concept/kv-cache-full', '正常相对链接没有改写成内部页面链接');
  assert(result.trigger && !result.trigger.href, '危险链接的 href 仍然可执行');

  await ctx.shot('07-sanitize.png');

  // 正常链接仍然可以跳页
  await page.evaluate(() => document.querySelector('#detail-body a[data-page-id]')?.click());
  await page.waitForFunction(() => wikiBrain.selectedId === 'concept/kv-cache-full', { timeout: 8000 });

  assertNoConsoleErrors(errors);
}

// ───────────────────────── ⑧ 状态条提示行 ─────────────────────────

async function flowNotices(ctx) {
  const { page, errors } = await ctx.open({ pathname: '/wiki-brain?kb=degraded' });
  await waitReady(page);

  const info = await page.evaluate(() => ({
    notices: [...document.querySelectorAll('#notices .notice')].map((item) => item.textContent.replace(/\s+/g, ' ').trim()),
    hidden: document.getElementById('notices').hidden,
    badge: document.getElementById('rail-badge').textContent.trim(),
    badgeHidden: document.getElementById('rail-badge').hidden,
    kbName: wikiBrain.state.status?.kb?.name || '',
    watcherMode: wikiBrain.state.status?.watcher?.mode || '',
  }));

  assert(!info.hidden && info.notices.length >= 2, '降级状态下提示行不足：' + JSON.stringify(info.notices));
  const joined = info.notices.join(' | ');
  assert(/上限/.test(joined), '缺少规模超限提示：' + joined);
  assert(/轮询/.test(joined), '缺少 watcher 降级提示：' + joined);
  // 队列忙是后台写任务（批量复核 / 重建）的正常状态，不该以告警形式浮到顶部状态条。
  assert(!/队列忙|写入队列/.test(joined), '队列忙不应作为告警出现：' + joined);
  assert(!info.badgeHidden && Number(info.badge) > 0, '「待确认」角标没有显示待办数：' + info.badge);

  await ctx.shot('08-notices.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── ⑨ ?demo=1 无后端 ─────────────────────────

async function flowDemoMode(ctx) {
  const { page, errors, requests } = await ctx.open({ pathname: '/wiki-brain?demo=1' });
  await waitReady(page);

  await page.evaluate(() => wikiBrain.openPage('concept/kv-cache-full'));
  await page.waitForFunction(() => wikiBrain.detail.isOpen(), { timeout: 8000 });
  await settleCamera(page);
  const info = await page.evaluate(() => ({
    mode: wikiBrain.mode,
    nodes: wikiBrain.graph.nodeCount,
    title: document.querySelector('#detail-body .drawer-title')?.textContent.trim(),
    blocks: document.querySelectorAll('#detail-body .md-body > *').length,
    kbTitle: document.getElementById('kb-title').textContent.trim(),
    headText: document.querySelector('.ai-head').textContent.replace(/\s+/g, ' ').trim(),
    statsPages: document.querySelector('#hud-stats dd[data-stat="pages"]')?.textContent.trim(),
  }));

  assertEqual(info.mode, 'demo', '?demo=1 没有切到演示模式');
  assert(info.nodes >= 20, '演示数据节点太少：' + info.nodes);
  assert(info.title && info.blocks >= 3, '演示模式下详情没有渲染');
  assert(info.kbTitle.includes('演示'), '演示模式没有在标题里标出：' + info.kbTitle);
  assert(/AI 问答/.test(info.headText), 'AI 侧栏顶部缺少标题：' + info.headText);
  assert(!/只读|演示数据/.test(info.headText), 'AI 侧栏顶部有冗余标签：' + info.headText);
  assertEqual(Number(info.statsPages), info.nodes, '演示模式顶部页面数与节点数不一致');

  const apiCalls = requests.filter((url) => url.includes('/api/wiki-brain/'));
  assertEqual(apiCalls.length, 0, '?demo=1 仍在请求后端：' + apiCalls.slice(0, 3).join(', '));

  await ctx.shot('09-demo.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── ⑩ prefers-reduced-motion ─────────────────────────

async function flowReducedMotion(ctx) {
  const { page, errors } = await ctx.open({ emulate: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await waitReady(page);

  const info = await page.evaluate(() => ({
    reduced: wikiBrain.state.reducedMotion,
    rotate: wikiBrain.graph.rotate,
    pressed: document.querySelector('[data-act="rotate"]').getAttribute('aria-pressed'),
  }));
  assertEqual(info.reduced, true, '没有识别到 prefers-reduced-motion');
  assertEqual(info.rotate, false, '减少动态效果时仍在自转');
  assertEqual(info.pressed, 'false', '自转按钮仍显示按下');

  // 键盘取景不应有镜头动画：Enter 后立刻能拿到取景结果
  await page.evaluate(() => {
    document.getElementById('graph').focus();
  });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => wikiBrain.detail.isOpen(), { timeout: 8000 });
  await delay(250);
  const drawer = await page.evaluate(() => ({
    open: wikiBrain.detail.isOpen(),
    title: document.querySelector('#detail-body .drawer-title')?.textContent.trim() || '',
  }));
  assert(drawer.open && drawer.title, '减少动态效果时详情打不开');

  await ctx.shot('10-reduced-motion.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── ⑪ 面板宽度可拖动 / 持久化 / 复位 ─────────────────────────

async function flowLayoutResize(ctx) {
  const { page, errors } = await ctx.open();
  await waitReady(page);
  await page.evaluate(() => {
    try {
      localStorage.removeItem('wiki-brain:layout');
    } catch {
      /* ignore */
    }
  });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
  await waitReady(page);

  // 关掉自转，拖动过程中相机应完全不动（OrbitControls 没被抢到事件）。
  if (await page.$eval('[data-act="rotate"]', (button) => button.getAttribute('aria-pressed') === 'true')) {
    await page.click('[data-act="rotate"]');
    await delay(350);
  }
  const camera = () =>
    page.evaluate(() => {
      const view = wikiBrain.graphView;
      const camera = view.camera();
      const target = view.graph?.controls?.()?.target;
      return {
        x: camera.position.x,
        y: camera.position.y,
        z: camera.position.z,
        tx: target?.x ?? 0,
        ty: target?.y ?? 0,
        tz: target?.z ?? 0,
      };
    });
  const cameraBefore = await camera();

  const initial = await page.evaluate(() => {
    const ai = document.getElementById('resize-ai');
    const side = document.getElementById('resize-side');
    const rail = document.getElementById('resize-rail');
    const sidePanel = document.getElementById('side-panel');
    return {
      railExists: Boolean(rail),
      ai: wikiBrain.layout.ai,
      aiRole: ai?.getAttribute('role'),
      aiOrientation: ai?.getAttribute('aria-orientation'),
      aiTabindex: ai?.getAttribute('tabindex'),
      aiVisible: Boolean(ai && ai.getBoundingClientRect().width > 0),
      sideRole: side?.getAttribute('role'),
      sideOrientation: side?.getAttribute('aria-orientation'),
      sideTabindex: side?.getAttribute('tabindex'),
      sideVisible: Boolean(side && side.getBoundingClientRect().width > 0),
      sidePanelHidden: sidePanel?.hidden,
    };
  });
  assert(!initial.railExists, '左侧导航栏不应再有拖拽把手');
  assert(initial.aiVisible && initial.aiRole === 'separator' && initial.sideRole === 'separator', '缺少面板拖拽把手');
  assertEqual(initial.aiOrientation, 'vertical', 'AI 面板把手 aria-orientation 不对');
  assertEqual(initial.sideOrientation, 'vertical', '侧面板把手 aria-orientation 不对');
  assertEqual(initial.aiTabindex, '0', 'AI 面板把手不能键盘聚焦');
  assertEqual(initial.sideTabindex, '0', '侧面板把手不能键盘聚焦');
  assertEqual(initial.sidePanelHidden, true, '首屏侧面板不应打开');
  assertEqual(initial.sideVisible, false, '侧面板关闭时把手不应可见');

  const boxOf = (selector) =>
    page.$eval(selector, (node) => {
      const rect = node.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
  const doubleClickAt = async (point) => {
    await page.mouse.move(point.x, point.y);
    await page.mouse.down({ clickCount: 1 });
    await page.mouse.up({ clickCount: 1 });
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
  };

  // 打开「资料」侧面板：资料 / 待确认 / 设置共用这个面板，拖它的右边框。
  await page.click('[data-nav="import"]');
  await delay(300);
  const sideBefore = await page.evaluate(() => ({
    side: wikiBrain.layout.side,
    panelWidth: Math.round(document.getElementById('side-panel').getBoundingClientRect().width),
    handleWidth: document.getElementById('resize-side').getBoundingClientRect().width,
  }));
  assert(sideBefore.side > 0 && sideBefore.handleWidth > 0, '打开资料面板后没有可用的拖拽把手');
  assertEqual(sideBefore.panelWidth, sideBefore.side, '侧面板布局宽度与实际宽度不一致');

  // 拖动侧面板右边框：+80px，拖动期间星图 pointer-events 必须被禁用。
  const sideHandle = await boxOf('#resize-side');
  await page.mouse.move(sideHandle.x, sideHandle.y);
  await page.mouse.down();
  await page.mouse.move(sideHandle.x + 16, sideHandle.y, { steps: 3 });
  const midDrag = await page.evaluate(() => ({
    resizing: document.body.classList.contains('is-resizing'),
    graphPointerEvents: getComputedStyle(document.getElementById('graph')).pointerEvents,
    dragging: wikiBrain.layout.dragging,
  }));
  assertEqual(midDrag.resizing, true, '拖动期间没有进入 is-resizing 状态');
  assertEqual(midDrag.graphPointerEvents, 'none', '拖动期间星图仍能接收 pointer 事件');
  assertEqual(midDrag.dragging, 'side', '拖动状态没有记录侧面板');
  await page.mouse.move(sideHandle.x + 80, sideHandle.y, { steps: 3 });
  await delay(100);
  await page.mouse.up();
  await delay(120);
  const afterSide = await page.evaluate(() => ({
    side: wikiBrain.layout.side,
    stored: wikiBrain.layout.stored.side,
    storedRaw: localStorage.getItem('wiki-brain:layout'),
    resizing: document.body.classList.contains('is-resizing'),
    panelWidth: Math.round(document.getElementById('side-panel').getBoundingClientRect().width),
  }));
  assert(afterSide.side >= sideBefore.side + 75, `侧面板拖动没有变宽：${sideBefore.side} → ${afterSide.side}`);
  assertEqual(afterSide.stored, afterSide.side, '侧面板宽度没有写入内存布局状态');
  assert(afterSide.storedRaw && afterSide.storedRaw.includes('"side"'), '侧面板宽度没有持久化到 localStorage');
  assert(!afterSide.storedRaw.includes('"rail"'), '不应再存储左侧导航栏宽度');
  assertEqual(afterSide.panelWidth, afterSide.side, '侧面板布局宽度与实际宽度不一致');
  assertEqual(afterSide.resizing, false, '松手后仍停在 is-resizing 状态');
  const docPanelLeft = await page.evaluate(() =>
    Math.round(parseFloat(getComputedStyle(document.getElementById('doc-viewer')).left) || 0),
  );
  assert(
    Math.abs(docPanelLeft - afterSide.side) <= 1,
    `侧面板变宽后文档内容面板没有跟着右移：${docPanelLeft} vs ${afterSide.side}`,
  );

  // 拖动右栏把手：向左 80px，AI 面板变宽。
  const aiHandle = await boxOf('#resize-ai');
  const aiStart = await page.evaluate(() => wikiBrain.layout.ai);
  await page.mouse.move(aiHandle.x, aiHandle.y);
  await page.mouse.down();
  await page.mouse.move(aiHandle.x - 40, aiHandle.y, { steps: 3 });
  await page.mouse.move(aiHandle.x - 80, aiHandle.y, { steps: 3 });
  await delay(100);
  await page.mouse.up();
  await delay(120);
  const afterAi = await page.evaluate(() => ({
    ai: wikiBrain.layout.ai,
    stored: wikiBrain.layout.stored.ai,
    panelWidth: Math.round(document.getElementById('ask-panel').getBoundingClientRect().width),
    stageWidth: Math.round(document.querySelector('.stage').getBoundingClientRect().width),
  }));
  assert(afterAi.ai >= aiStart + 75, `右栏拖动没有变宽：${aiStart} → ${afterAi.ai}`);
  assertEqual(afterAi.stored, afterAi.ai, '右栏宽度没有写入内存布局状态');
  assertEqual(afterAi.panelWidth, afterAi.ai, '右栏布局状态与面板实际宽度不一致');
  assert(afterAi.stageWidth > 400, '拖动后中间星图被挤得太窄：' + afterAi.stageWidth);

  const cameraAfter = await camera();
  for (const key of ['x', 'y', 'z', 'tx', 'ty', 'tz']) {
    assert(
      Math.abs(cameraAfter[key] - cameraBefore[key]) < 0.5,
      `拖动把手时星图相机被移动了（${key}：${cameraBefore[key]} → ${cameraAfter[key]}）`,
    );
  }

  // 刷新后宽度保留。
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
  await waitReady(page);
  // 刷新后侧面板默认关闭：重新打开资料面板，才能量到它保存下来的宽度。
  await page.click('[data-nav="import"]');
  await delay(300);
  const reloaded = await page.evaluate(() => ({
    ai: wikiBrain.layout.ai,
    side: wikiBrain.layout.side,
  }));
  assert(Math.abs(reloaded.ai - afterAi.ai) <= 1, `刷新后 AI 面板宽度丢失：${afterAi.ai} → ${reloaded.ai}`);
  assert(Math.abs(reloaded.side - afterSide.side) <= 1, `刷新后侧面板宽度丢失：${afterSide.side} → ${reloaded.side}`);

  // 键盘 ±8px。
  await page.focus('#resize-side');
  await page.keyboard.press('ArrowRight');
  await delay(80);
  const keyboardSide = await page.evaluate(() => ({
    side: wikiBrain.layout.side,
    stored: wikiBrain.layout.stored.side,
  }));
  assertEqual(keyboardSide.side, reloaded.side + 8, '侧面板键盘方向键没有 ±8px');
  assertEqual(keyboardSide.stored, keyboardSide.side, '侧面板键盘调整后宽度没有持久化');
  await page.focus('#resize-ai');
  await page.keyboard.press('ArrowLeft');
  await delay(80);
  const keyboardAi = await page.evaluate(() => ({ ai: wikiBrain.layout.ai, stored: wikiBrain.layout.stored.ai }));
  assertEqual(keyboardAi.ai, reloaded.ai + 8, 'AI 面板键盘方向键没有 ±8px');
  assertEqual(keyboardAi.stored, keyboardAi.ai, '键盘调整后宽度没有持久化');

  // 双击复位默认值。
  const sideHandle2 = await boxOf('#resize-side');
  await doubleClickAt(sideHandle2);
  await delay(120);
  const resetSide = await page.evaluate(() => ({
    side: wikiBrain.layout.side,
    stored: wikiBrain.layout.stored.side,
    ai: wikiBrain.layout.ai,
  }));
  assertEqual(resetSide.side, 372, '双击侧面板把手没有复位到默认 372px');
  assertEqual(resetSide.stored, undefined, '双击侧面板后仍保留旧的 local 宽度');
  assertEqual(resetSide.ai, keyboardAi.ai, '复位移侧面板时误改了 AI 面板宽度');

  const aiHandle2 = await boxOf('#resize-ai');
  await doubleClickAt(aiHandle2);
  await delay(120);
  const resetAi = await page.evaluate(() => ({
    ai: wikiBrain.layout.ai,
    stored: wikiBrain.layout.stored.ai,
    raw: localStorage.getItem('wiki-brain:layout'),
  }));
  assertEqual(resetAi.ai, 384, '双击右栏把手没有复位到默认 384px');
  assertEqual(resetAi.stored, undefined, '双击右栏后仍保留旧的 local 宽度');
  assertEqual(resetAi.raw, null, '两块面板都复位后 localStorage 仍残留布局键');

  // 折叠 AI 时右栏把手消失；展开后恢复。
  await page.click('#ask-collapse');
  await delay(150);
  const collapsed = await page.evaluate(() => ({
    store: wikiBrain.layout.collapsed,
    aiHandleDisplay: getComputedStyle(document.getElementById('resize-ai')).display,
    sideHandleDisplay: getComputedStyle(document.getElementById('resize-side')).display,
    sideHandleVisible: Boolean(document.getElementById('resize-side').getBoundingClientRect().width > 0),
    panelWidth: Math.round(document.getElementById('ask-panel').getBoundingClientRect().width),
  }));
  assertEqual(collapsed.store, true, 'AI 折叠状态没有标记');
  assertEqual(collapsed.aiHandleDisplay, 'none', 'AI 折叠后右栏把手仍然显示');
  assert(collapsed.sideHandleDisplay !== 'none' && collapsed.sideHandleVisible, 'AI 折叠后侧面板把手不应被隐藏');
  assert(collapsed.panelWidth <= 31, 'AI 折叠后宽度不是 30px：' + collapsed.panelWidth);
  await page.click('#ask-expand');
  await delay(150);
  const expandedAi = await page.evaluate(() => ({
    store: wikiBrain.layout.collapsed,
    ai: wikiBrain.layout.ai,
    panelWidth: Math.round(document.getElementById('ask-panel').getBoundingClientRect().width),
  }));
  assertEqual(expandedAi.store, false, 'AI 展开状态没有恢复');
  assertEqual(expandedAi.ai, 384, 'AI 展开后宽度不是默认值');
  assertEqual(expandedAi.panelWidth, expandedAi.ai, 'AI 展开后布局宽度与实际宽度不一致');

  // 窄屏堆叠（≤980px）下不启用横向拖拽。
  await page.setViewport({ width: 900, height: 900 });
  await delay(250);
  const stacked = await page.evaluate(() => ({
    stacked: wikiBrain.layout.stacked,
    aiDisplay: getComputedStyle(document.getElementById('resize-ai')).display,
    sideDisplay: getComputedStyle(document.getElementById('resize-side')).display,
    railExists: Boolean(document.getElementById('resize-rail')),
    appColumns: getComputedStyle(document.getElementById('app')).gridTemplateColumns,
  }));
  assertEqual(stacked.stacked, true, '900px 宽没有进入堆叠布局');
  assert(!stacked.railExists, '左侧导航栏不应再有拖拽把手');
  assertEqual(stacked.aiDisplay, 'none', '堆叠布局下 AI 面板把手仍然显示');
  assertEqual(stacked.sideDisplay, 'none', '堆叠布局下侧面板把手仍然显示');
  assert(!stacked.appColumns.includes(' '), '堆叠布局仍是多列：' + stacked.appColumns);

  await ctx.shot('11-layout-resize.png');
  assertNoConsoleErrors(errors);
}

// ───────────────────────── 装配 ─────────────────────────

const FLOWS = [
  { id: '01', name: '① 星图首屏：渲染、顶部计数与图例一致、无 console 错误', run: flowGraph },
  { id: '02', name: '② 点节点 → 详情抽屉：正文渲染、出链/入链可点', run: flowDetail },
  { id: '03', name: '③ 搜索 → 候选 → 回车 → 选中节点', run: flowSearch },
  { id: '04', name: '④ 键盘遍历 → Enter 打开详情 → 读屏列表', run: flowKeyboard },
  { id: '05', name: '⑤ 2D/3D 切换、领域隔离与取消、标签开关', run: flowViews },
  { id: '06', name: '⑥ 401 引导与 demo 链接', run: flowUnauthorized },
  { id: '07', name: '⑦ 正文清洗：脚本不执行、危险链接与属性被去掉', run: flowSanitize },
  { id: '08', name: '⑧ 状态条：规模超限 / watcher 降级（队列忙不告警）', run: flowNotices },
  { id: '09', name: '⑨ ?demo=1 内置数据、零后端请求', run: flowDemoMode },
  { id: '10', name: '⑩ prefers-reduced-motion：不自转、无镜头动画', run: flowReducedMotion },
  { id: '11', name: '⑪ 面板宽度拖动 / 持久化 / 复位 / 折叠与窄屏', run: flowLayoutResize },
];

/**
 * 跑全部（或筛选后的）流程。
 * @param {{browser:any, baseUrl:string, outDir:string, only?:string|null, log?:(line:string)=>void}} options
 */
export async function runShell({ browser, baseUrl, outDir, only = null, log = () => {} }) {
  const flows = only
    ? FLOWS.filter((flow) => flow.id === only || flow.name.includes(only) || flow.id.endsWith(only))
    : FLOWS;
  if (!flows.length) throw new Error('没有匹配 --only=' + only + ' 的流程');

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

export { FLOWS };
