// e2e 入口：起夹具（端口 0 自选）→ 无头 Chrome 跑 test/e2e/shell.mjs 与 ask.mjs 的流程 →
// 截图写到 test/e2e/out/ → 汇总通过 / 失败并以非零码退出。
//
//   node --no-warnings test/e2e/run.mjs            跑全部
//   node --no-warnings test/e2e/run.mjs --only=05  只跑第 5 条（也接受中文名片段、A3 这样的问答流程 ID）
//   node --no-warnings test/e2e/run.mjs --headed   有头模式，方便看动画
//
// 前置：先 node scripts/build-web.mjs 生成 web/app.js。

import path from 'node:path';
import { access, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { start, stop } from './fixture-server.mjs';
import { runShell, FLOWS } from './shell.mjs';
import { runAsk, ASK_FLOWS } from './ask.mjs';
import { runFlows, PANEL_FLOWS } from './flows.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const outDir = path.join(here, 'out');
const chromePath = process.env.CHROME_PATH || '/usr/bin/google-chrome';

const argv = process.argv.slice(2);
const headed = argv.includes('--headed');
const only = argv.find((item) => item.startsWith('--only='))?.slice('--only='.length) || null;

const startedAt = Date.now();
let browser = null;
let server = null;
let results = [];
let failure = null;

function matches(flow, needle) {
  return flow.id === needle || flow.name.includes(needle) || flow.id.endsWith(needle);
}

async function main() {
  try {
    await access(path.join(repoRoot, 'web/app.js'));
  } catch {
    throw new Error('web/app.js 不存在，先运行：node scripts/build-web.mjs');
  }
  try {
    await access(chromePath);
  } catch {
    throw new Error('找不到 Chrome：' + chromePath + '（可用 CHROME_PATH 覆盖）');
  }

  const wantShell = !only || FLOWS.some((flow) => matches(flow, only));
  const wantAsk = !only || ASK_FLOWS.some((flow) => matches(flow, only));
  const wantFlows = !only || PANEL_FLOWS.some((flow) => matches(flow, only));
  if (!wantShell && !wantAsk && !wantFlows) throw new Error('没有匹配 --only=' + only + ' 的流程');

  await mkdir(outDir, { recursive: true });
  server = await start({ port: 0 });
  console.log(`[e2e] 夹具 ${server.url}`);
  console.log(`[e2e] 截图 ${path.relative(repoRoot, outDir)}/  （${headed ? '有头' : '无头'} Chrome）`);

  browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: !headed,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars'],
    defaultViewport: { width: 1600, height: 900 },
    protocolTimeout: 90000,
  });

  if (wantShell) {
    results = await runShell({
      browser,
      baseUrl: server.url,
      outDir,
      only,
      log: (line) => console.log(line),
    });
  }
  if (wantAsk) {
    const askResults = await runAsk({
      browser,
      baseUrl: server.url,
      outDir,
      only,
      log: (line) => console.log(line),
    });
    results = results.concat(askResults);
  }
  if (wantFlows) {
    const panelResults = await runFlows({
      browser,
      baseUrl: server.url,
      outDir,
      only,
      log: (line) => console.log(line),
    });
    results = results.concat(panelResults);
  }
}

try {
  await main();
} catch (error) {
  failure = error;
} finally {
  if (browser) {
    try {
      await browser.close();
    } catch {
      /* 已关闭 */
    }
  }
  if (server) {
    try {
      await stop();
    } catch {
      /* 已关闭 */
    }
  }
}

const passed = results.filter((item) => item.ok).length;
const failed = results.length - passed;
const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
const shots = [...new Set(results.flatMap((item) => item.shots))];

if (failure) {
  console.error('\n[e2e] 无法跑测试：' + (failure?.message || failure));
  process.exitCode = 1;
} else {
  console.log('');
  if (failed) {
    console.log('[e2e] 失败详情：');
    for (const item of results.filter((entry) => !entry.ok)) {
      console.log(`  ${item.name}`);
      console.log('    ' + String(item.error || '').split('\n').join('\n    '));
      console.log('    截图：' + (item.shots.length ? item.shots.join(', ') : '无'));
    }
    console.log('');
  }
  console.log(`[e2e] ${passed} 通过 / ${failed} 失败，共 ${results.length} 条流程，${seconds}s`);
  console.log(`[e2e] 截图 ${shots.length} 张：${shots.join(', ')}`);
  process.exitCode = failed ? 1 : 0;
}
