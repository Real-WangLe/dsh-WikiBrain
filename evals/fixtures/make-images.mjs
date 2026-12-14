/**
 * make-images.mjs — 生成 vision 评测的 5 张图（可重复运行，幂等）。
 *
 *   node --no-warnings evals/fixtures/make-images.mjs [--force]
 *
 * 输出到 `evals/fixtures/images/`（开发任务 E1b 指定的图片夹具目录）：
 *   ① hmi.png       故障屏：错误码 E0101 + “显存打满”       900×620
 *   ② nameplate.png 铭牌：型号 DEMO-GPU-200 + 显存/功耗       820×520
 *   ③ wiring.png    接线图：端子号 X1-1 / X1-2 / X2-7         1000×680
 *   ④ blurred.png   对 ① 的同一张图做 CSS filter: blur(14px)  900×600
 *   ⑤ irrelevant.png 无关图（风景）                            780×560
 *
 * 幂等：5 张都在就什么都不做；`--force` 才重渲染。图片本身由本脚本从 HTML 确定性生成，
 * 不依赖网络；需要 `puppeteer-core` + `/usr/bin/google-chrome`。
 *
 * vision 套件在图片缺失时自动调用本模块；也可手动运行。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../..');
export const IMAGES_DIR = path.join(REPO_ROOT, 'evals', 'fixtures', 'images');
const CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/google-chrome';

const FONT = '"Noto Sans CJK SC", "Noto Serif CJK SC", "Source Han Sans SC", sans-serif';

/** ① 故障屏（④ 复用同一段内容）。 */
function hmiHtml({ blur = false } = {}) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 100vw; height: 100vh; overflow: hidden;
      background: #0b1220; font-family: ${FONT}; color: #e5eefb;
      ${blur ? 'filter: blur(14px);' : ''} }
    .screen { padding: 26px 30px; height: 100%; display: flex; flex-direction: column; gap: 18px; }
    .statusbar { display: flex; justify-content: space-between; font-size: 20px; color: #93a7c4;
      border-bottom: 2px solid #1e2a3d; padding-bottom: 10px; }
    .alert { display: flex; align-items: center; gap: 26px; background: #2a1114;
      border: 2px solid #ef4444; border-radius: 12px; padding: 22px 26px; }
    .alert .label { font-size: 20px; color: #fca5a5; width: 110px; }
    .alert .code { font-size: 76px; font-weight: 800; letter-spacing: 4px; color: #ff5b5b; font-family: monospace; }
    .alert .name { font-size: 34px; font-weight: 700; }
    .rows { display: flex; flex-direction: column; gap: 12px; font-size: 24px; }
    .row { display: flex; gap: 18px; background: #121c2c; border-radius: 8px; padding: 12px 18px; }
    .row b { color: #7fb7ff; width: 90px; font-weight: 500; }
    .warn { color: #ffb020; font-weight: 700; }
    .hint { margin-top: auto; font-size: 20px; color: #8fa3c0; border-top: 2px dashed #24344d; padding-top: 12px; }
  </style></head><body><div class="screen">
    <div class="statusbar"><span>控制台 · 故障诊断</span><span>2026-12-09 07:12</span></div>
    <div class="alert">
      <div class="label">错误码</div>
      <div class="code">E0101</div>
      <div class="name">推理请求过载</div>
    </div>
    <div class="rows">
      <div class="row"><b>提示</b><span class="warn">显存打满</span></div>
      <div class="row"><b>集群</b><span>示例平台 B-300 · 3 个实例组</span></div>
      <div class="row"><b>处理</b><span>记录代码 → 查散热 → 重启实例</span></div>
    </div>
    <div class="hint">按推理专业流程处置，未确认前禁止上线。</div>
  </div></body></html>`;
}

/** ② 铭牌。 */
function nameplateHtml() {
  const rows = [
    ['型号', 'DEMO-GPU-200'],
    ['显存', '80 GB'],
    ['额定功耗', '700 W'],
    ['互联', 'PCIe 5.0'],
    ['散热', '风冷'],
    ['出厂编号', 'DEMO-2026-001'],
    ['制造日期', '2026-05']
  ];
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 100vw; height: 100vh; display: grid; place-items: center;
      background: #3a3f45; font-family: ${FONT}; }
    .plate { width: 88%; background: linear-gradient(135deg, #d8dde3, #aeb6bf 55%, #cfd6dd);
      border: 6px solid #868f99; border-radius: 10px; padding: 22px 28px;
      box-shadow: inset 0 0 24px rgba(255,255,255,.55), 0 10px 24px rgba(0,0,0,.45); color: #1f2328; }
    h1 { font-size: 26px; text-align: center; letter-spacing: 3px; margin-bottom: 14px;
      border-bottom: 2px solid #6d7680; padding-bottom: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 22px; }
    td { padding: 7px 6px; border-bottom: 1px dashed #7d868f; }
    td:first-child { width: 34%; color: #3c444c; }
    td:last-child { font-family: monospace; font-size: 24px; font-weight: 700; }
  </style></head><body><div class="plate">
    <h1>推理加速卡 铭牌</h1>
    <table>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>
  </div></body></html>`;
}

/** ③ 接线图。 */
function wiringHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 100vw; height: 100vh; background: #f7f3e8; font-family: ${FONT}; color: #1f2937; }
    .wrap { padding: 26px 34px; }
    h1 { font-size: 26px; margin-bottom: 6px; }
    p { font-size: 18px; color: #4b5563; margin-bottom: 14px; }
    svg { width: 100%; height: 470px; background: #fffdf7; border: 2px solid #94a3b8; border-radius: 8px; }
    .lbl { font-size: 21px; font-family: monospace; font-weight: 700; fill: #111827; }
    .wire { font-size: 18px; font-family: monospace; fill: #b91c1c; }
    .box { fill: #e2e8f0; stroke: #475569; stroke-width: 2; }
  </style></head><body><div class="wrap">
    <h1>接线图（示例） 调度器 X1 / X2 端子排</h1>
    <p>线号 101 / 102 / 103；端子号见标注，接线前断电并验电。</p>
    <svg viewBox="0 0 900 470">
      <rect class="box" x="60" y="60" width="230" height="330" rx="10"/>
      <text class="lbl" x="92" y="105">Scheduler</text>
      <text class="lbl" x="92" y="145">X1 端子排</text>
      <text class="lbl" x="92" y="185">X2 端子排</text>
      <circle cx="250" cy="140" r="9" fill="#0f766e"/><text class="lbl" x="270" y="132">X1-1</text>
      <circle cx="250" cy="205" r="9" fill="#0f766e"/><text class="lbl" x="270" y="197">X1-2</text>
      <circle cx="250" cy="300" r="9" fill="#0f766e"/><text class="lbl" x="270" y="292">X2-7</text>
      <path d="M250 140 H470 V110 H690" stroke="#b91c1c" stroke-width="4" fill="none"/>
      <path d="M250 205 H520 V230 H690" stroke="#1d4ed8" stroke-width="4" fill="none"/>
      <path d="M250 300 H560 V350 H690" stroke="#15803d" stroke-width="4" fill="none"/>
      <text class="wire" x="330" y="130">101</text>
      <text class="wire" x="360" y="200">102</text>
      <text class="wire" x="400" y="292">103</text>
      <rect class="box" x="690" y="80" width="160" height="90" rx="8"/><text class="lbl" x="712" y="132">KM1 线圈</text>
      <rect class="box" x="690" y="200" width="160" height="90" rx="8"/><text class="lbl" x="712" y="252">继电器 KA3</text>
      <rect class="box" x="690" y="320" width="160" height="90" rx="8"/><text class="lbl" x="712" y="372">压力开关</text>
    </svg>
  </div></body></html>`;
}

/** ⑤ 无关图：风景。 */
function landscapeHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 100vw; height: 100vh; overflow: hidden; font-family: ${FONT}; }
    .sky { height: 62%; background: linear-gradient(#8ec5ff, #d9ecff 60%, #ffe9c7); position: relative; }
    .sun { position: absolute; right: 90px; top: 60px; width: 92px; height: 92px; border-radius: 50%;
      background: #ffd166; box-shadow: 0 0 60px #ffd166; }
    .cloud { position: absolute; background: #fff; border-radius: 50px; opacity: .92; }
    .c1 { width: 170px; height: 52px; left: 70px; top: 100px; }
    .c2 { width: 120px; height: 40px; left: 170px; top: 78px; }
    .hill { position: absolute; bottom: -70px; width: 460px; height: 250px; border-radius: 50%;
      background: #6aa84f; }
    .h1 { left: -60px; } .h2 { right: -40px; background: #4f8f3a; }
    .ground { height: 38%; background: linear-gradient(#79b356, #4d7f38); position: relative; }
    .tree { position: absolute; bottom: 60px; width: 0; height: 0; }
    .trunk { position: absolute; bottom: 0; width: 10px; height: 60px; background: #6b4a2f; left: -5px; }
    .crown { position: absolute; bottom: 46px; width: 70px; height: 70px; border-radius: 50%;
      background: #2f6b2a; left: -35px; }
    .t1 { left: 140px; } .t2 { left: 320px; bottom: 40px; } .t3 { right: 160px; bottom: 90px; }
    .caption { position: absolute; left: 34px; bottom: 22px; color: #fff; font-size: 22px;
      text-shadow: 0 2px 8px rgba(0,0,0,.45); }
  </style></head><body>
    <div class="sky"><div class="sun"></div><div class="cloud c1"></div><div class="cloud c2"></div>
      <div class="hill h1"></div><div class="hill h2"></div></div>
    <div class="ground">
      <div class="tree t1"><div class="trunk"></div><div class="crown"></div></div>
      <div class="tree t2"><div class="trunk"></div><div class="crown"></div></div>
      <div class="tree t3"><div class="trunk"></div><div class="crown"></div></div>
      <div class="caption">站前广场 · 2026 秋</div>
    </div>
  </body></html>`;
}

/** 图片清单：name → { html, width, height }。 */
export const IMAGE_SPECS = [
  { name: 'hmi.png', width: 900, height: 620, html: () => hmiHtml({ blur: false }) },
  { name: 'nameplate.png', width: 820, height: 520, html: nameplateHtml },
  { name: 'wiring.png', width: 1000, height: 680, html: wiringHtml },
  { name: 'blurred.png', width: 900, height: 600, html: () => hmiHtml({ blur: true }) },
  { name: 'irrelevant.png', width: 780, height: 560, html: landscapeHtml }
];

/**
 * 确保 5 张图存在；缺失或 `force` 时重新渲染。
 * @param {{ force?: boolean, outDir?: string, log?: (line: string) => void }} [options]
 */
export async function generateImages({ force = false, outDir = IMAGES_DIR, log = () => {} } = {}) {
  await fs.mkdir(outDir, { recursive: true });
  /** @type {{ name: string, path: string, width: number, height: number }[]} */
  const files = [];
  const missing = [];
  for (const spec of IMAGE_SPECS) {
    const target = path.join(outDir, spec.name);
    if (!force) {
      try {
        await fs.access(target);
        files.push({ name: spec.name, path: target, width: spec.width, height: spec.height });
        continue;
      } catch {
        /* 需要生成 */
      }
    }
    missing.push(spec.name);
  }
  if (missing.length === 0) return { dir: outDir, files, generated: 0 };

  const { default: puppeteer } = await import('puppeteer-core');
  let browser = null;
  try {
    browser = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars'],
      protocolTimeout: 60000
    });
    const page = await browser.newPage();
    for (const spec of IMAGE_SPECS) {
      if (!missing.includes(spec.name)) continue;
      await page.setViewport({ width: spec.width, height: spec.height, deviceScaleFactor: 1 });
      await page.setContent(spec.html(), { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const target = path.join(outDir, spec.name);
      await page.screenshot({ path: target, type: 'png' });
      files.push({ name: spec.name, path: target, width: spec.width, height: spec.height });
      log(`  生成 ${spec.name}（${spec.width}×${spec.height}）`);
    }
  } finally {
    await browser?.close();
  }
  return { dir: outDir, files, generated: missing.length };
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const force = process.argv.includes('--force');
  const result = await generateImages({ force, log: (line) => console.log(line) });
  console.log(
    `[eval] 图片 ${result.files.length} 张，新生成 ${result.generated} 张 → ${path.relative(REPO_ROOT, result.dir)}/`
  );
}
