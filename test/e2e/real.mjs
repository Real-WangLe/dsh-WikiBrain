// 真栈 e2e 入口（B3）：起真实装配的服务（假 LLM）→ 无头 Chrome 跑 10 条流程 →
// 截图写到 test/e2e/out/real-*.png → 汇总并按需非零码退出。
//
//   node --no-warnings test/e2e/real.mjs              跑全部
//   node --no-warnings test/e2e/real.mjs --only=05    只跑第 5 条（也接受名字片段、逗号分隔多条）
//   node --no-warnings test/e2e/real.mjs --headed     有头模式
//
// 与 test/e2e/run.mjs 的区别：这里没有 fixture-server 的假 API——路由由真实
// `lib/index.js` 装配，`lib/host/api.js` 与 kb/search/ask/ingest/lint/lifecycle/watcher
// 都是真的；只有宿主 LLM 被换成一个确定性的假实现（test/e2e/real-server.mjs）。
//
// 前置：先 node scripts/build-web.mjs 生成 web/app.js；
// 还需要一份示例知识库放在仓库的 examples/sample-kb（本仓库不发布示例数据，
// 想跑这套流程就自己拷一份进去，或把 real-server 里的 KB_NAME 指到你的库）。

import path from 'node:path';
import { access, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

import { startRealServer } from './real-server.mjs';
import { runRealFlows, REAL_FLOWS } from './real-flows.mjs';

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
  const needles = only ? only.split(',').map((item) => item.trim()).filter(Boolean) : [];
  if (needles.length && !REAL_FLOWS.some((flow) => needles.some((needle) => flow.id === needle || flow.name.includes(needle)))) {
    throw new Error('没有匹配 --only=' + only + ' 的流程');
  }

  await mkdir(outDir, { recursive: true });
  server = await startRealServer({ port: 0 });
  console.log(`[real-e2e] 真栈服务 ${server.url}（知识库 ${server.kbRoot}）`);
  console.log(`[real-e2e] 截图 ${path.relative(repoRoot, outDir)}/real-*.png  （${headed ? '有头' : '无头'} Chrome）`);

  browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: !headed,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars'],
    defaultViewport: { width: 1600, height: 900 },
    protocolTimeout: 120000,
  });

  results = await runRealFlows({
    browser,
    baseUrl: server.url,
    server,
    outDir,
    only,
    log: (line) => console.log(line),
  });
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
      await server.stop();
    } catch {
      /* 已关闭 */
    }
  }
}

const passed = results.filter((item) => item.ok).length;
const failed = results.length - passed;
const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);

console.log('');
if (failure) {
  console.error(`[real-e2e] 运行失败：${failure?.message || failure}`);
  if (failure?.stack) console.error(failure.stack.split('\n').slice(0, 6).join('\n'));
}
console.log(`[real-e2e] ${passed} 通过 / ${failed} 失败（共 ${results.length} 条，${seconds}s）`);
for (const item of results.filter((entry) => !entry.ok)) {
  console.log(`  ✗ ${item.name}`);
  for (const line of String(item.error).split('\n')) console.log(`    ${line}`);
}
process.exitCode = failure || failed > 0 ? 1 : 0;
