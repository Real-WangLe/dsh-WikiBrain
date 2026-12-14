/**
 * run.mjs — 提示词评测入口。
 *
 *   node --no-warnings evals/run.mjs                     真实模型跑全部 5 套
 *   node --no-warnings evals/run.mjs --mock              桩模型（只验证跑分器）
 *   node --no-warnings evals/run.mjs --suite=ask,vision  只跑指定套件
 *   node --no-warnings evals/run.mjs --update-baseline   用本次结果重写 evals/baseline.json
 *
 * 退出码：0 全部通过且不比基线差；1 有用例失败或比基线低超过 5 个百分点；2 缺 API key。
 * 真实模式需要 `WIKI_BRAIN_EVAL_API_KEY`（本脚本只检查是否存在，绝不打印）。
 * 可选：`WIKI_BRAIN_EVAL_MODEL`（默认 deepseek/deepseek-v4.1-flash）、`WIKI_BRAIN_EVAL_BASE_URL`。
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import { EVALS_DIR, OUT_DIR, createEvalLlm } from './harness.mjs';

const ALL_SUITES = ['ingest-plan', 'ingest-write', 'ask', 'lint-deep', 'vision'];
const BASELINE_PATH = path.join(EVALS_DIR, 'baseline.json');
const REGRESSION_PP = 5;

const argv = process.argv.slice(2);
const mock = argv.includes('--mock');
const updateBaseline = argv.includes('--update-baseline');
const suiteArg = argv.find((arg) => arg.startsWith('--suite='));
const selected = suiteArg
  ? suiteArg
      .slice('--suite='.length)
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
  : ALL_SUITES;

/** @param {number} value @param {number} digits */
function round(value, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** @param {number} rate 0..1 */
function percent(rate) {
  return `${(rate * 100).toFixed(1)}%`;
}

/** @param {string} text @param {number} width 终端列宽（中文按 2 列粗算） */
function pad(text, width) {
  const visible = [...String(text)].reduce((sum, ch) => sum + (/[\u4e00-\u9fff]/.test(ch) ? 2 : 1), 0);
  return String(text) + ' '.repeat(Math.max(0, width - visible));
}

/** @param {string} name */
async function readBaseline() {
  try {
    const parsed = JSON.parse(await fs.readFile(BASELINE_PATH, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.suites && typeof parsed.suites === 'object') {
      return parsed;
    }
  } catch {
    /* 缺失 / 损坏：按无基线处理 */
  }
  return null;
}

function usageLine() {
  console.log(
    '用法：node --no-warnings evals/run.mjs [--suite=ingest-plan,ask] [--mock] [--update-baseline]'
  );
}

async function main() {
  if (argv.includes('--help') || argv.includes('-h')) {
    usageLine();
    return 0;
  }
  const unknown = selected.filter((name) => !ALL_SUITES.includes(name));
  if (unknown.length > 0) {
    console.error(`[eval] 未知套件：${unknown.join('、')}（可选：${ALL_SUITES.join('、')}）`);
    return 2;
  }
  if (!mock && !process.env.WIKI_BRAIN_EVAL_API_KEY) {
    console.error('[eval] 缺少 WIKI_BRAIN_EVAL_API_KEY，无法跑真实模型。');
    console.error('[eval] 设置后重跑，或加 --mock 只验证跑分器：');
    console.error('       export WIKI_BRAIN_EVAL_API_KEY=...   # 不要把 key 写进仓库');
    console.error('       node --no-warnings evals/run.mjs --mock');
    return 2;
  }

  await fs.mkdir(OUT_DIR, { recursive: true });
  const llm = createEvalLlm({
    mock,
    logger: {
      info() {},
      warn: (message, detail) => console.error(`[llm] ${message}`, detail ? JSON.stringify(detail).slice(0, 300) : ''),
      error: (message, detail) => console.error(`[llm] ${message}`, detail ? JSON.stringify(detail).slice(0, 300) : '')
    }
  });

  console.log(`[eval] 模式 ${llm.mode}${mock ? '（桩，不验证模型能力）' : ''}，模型 ${llm.model}`);
  console.log(`[eval] 套件 ${selected.join(', ')}`);

  const baseline = await readBaseline();
  /** @type {{ suite: string, cases: number, pass: number, rate: number, tokens: number, ms: number, failure?: string }[]} */
  const summaries = [];
  let failedCases = 0;

  for (const suite of selected) {
    console.log(`\n[eval] ── ${suite} ──`);
    const started = Date.now();
    llm.resetUsage();
    /** @type {{ cases: any[], tokens: number }} */
    let result;
    try {
      const module = await import(`./suites/${suite}.eval.mjs`);
      result = await module.run({ llm, log: (line) => console.log(String(line)) });
    } catch (err) {
      result = {
        cases: [{ name: `${suite} 运行失败`, pass: false, detail: err?.stack ?? String(err), tokens: 0, ms: Date.now() - started }],
        tokens: 0
      };
    }
    const cases = Array.isArray(result.cases) ? result.cases : [];
    const pass = cases.filter((item) => item.pass).length;
    const ms = Date.now() - started;
    const tokens = Number(result.tokens) || 0;
    failedCases += cases.length - pass;

    for (const item of cases) {
      const flag = item.pass ? 'PASS' : 'FAIL';
      const detail = item.detail ? ` — ${item.detail}` : '';
      console.log(`  ${flag} ${item.name}${detail}`);
    }
    console.log(`  ${pass}/${cases.length} 通过，${tokens} tokens，${(ms / 1000).toFixed(1)}s`);

    const record = {
      suite,
      at: new Date().toISOString(),
      mock: llm.mode === 'mock',
      model: llm.model,
      cases: cases.map((item) => ({
        name: item.name,
        pass: Boolean(item.pass),
        detail: item.detail ?? '',
        tokens: item.tokens ?? 0,
        ms: item.ms ?? 0
      })),
      summary: { cases: cases.length, pass, rate: cases.length > 0 ? round(pass / cases.length) : 0, tokens, ms }
    };
    await fs.writeFile(path.join(OUT_DIR, `${suite}.json`), `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    summaries.push({
      suite,
      cases: cases.length,
      pass,
      rate: record.summary.rate,
      tokens,
      ms
    });
  }

  // ------------------------------------------------------------------ 汇总
  console.log('\n[eval] 汇总');
  console.log(`  ${pad('套件', 14)}${pad('用例', 6)}${pad('通过', 6)}${pad('通过率', 9)}${pad('tokens', 10)}耗时`);
  for (const row of summaries) {
    console.log(
      `  ${pad(row.suite, 14)}${pad(String(row.cases), 6)}${pad(String(row.pass), 6)}${pad(percent(row.rate), 9)}${pad(
        String(row.tokens),
        10
      )}${(row.ms / 1000).toFixed(1)}s`
    );
  }

  // ------------------------------------------------------------------ 基线
  /** @type {Record<string, { cases: number, pass: number, rate: number }>} */
  const baselineSuites = { ...(baseline?.suites ?? {}) };
  let regressed = false;
  let compared = 0;
  for (const row of summaries) {
    const base = baselineSuites[row.suite];
    if (!base || typeof base.rate !== 'number') {
      console.log(`  [基线] ${row.suite}: 无基线（${percent(row.rate)}）`);
      continue;
    }
    compared += 1;
    const deltaPp = (row.rate - base.rate) * 100;
    const sign = deltaPp >= 0 ? '+' : '';
    console.log(
      `  [基线] ${row.suite}: ${percent(base.rate)} → ${percent(row.rate)}（${sign}${deltaPp.toFixed(1)}pp，基线 ${base.pass}/${base.cases}）`
    );
    if (base.rate - row.rate > REGRESSION_PP / 100) {
      regressed = true;
      console.error(`  [基线] ${row.suite} 比基线低 ${(-deltaPp).toFixed(1)}pp（> ${REGRESSION_PP}pp），判定回归`);
    }
  }
  if (compared === 0) console.log('  [基线] 没有可对比的基线记录（用 --update-baseline 生成）');

  if (updateBaseline) {
    const suites = { ...baselineSuites };
    for (const row of summaries) {
      suites[row.suite] = { cases: row.cases, pass: row.pass, rate: row.rate };
    }
    const next = {
      generatedAt: new Date().toISOString(),
      model: llm.model,
      suites
    };
    await fs.writeFile(BASELINE_PATH, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    console.log(`\n[eval] 基线已写入 evals/baseline.json（model=${llm.model}）`);
    if (mock) console.log('[eval] 注意：这是 --mock 基线，只反映桩行为；真实基线请用真实模型重写。');
  }

  console.log(
    `\n[eval] 完成：${summaries.reduce((n, row) => n + row.pass, 0)}/${summaries.reduce((n, row) => n + row.cases, 0)} 用例通过`
  );
  if (failedCases > 0) {
    console.error(`[eval] ${failedCases} 个用例失败`);
    return 1;
  }
  if (regressed) return 1;
  return 0;
}

let code = 1;
try {
  code = await main();
} catch (err) {
  console.error('[eval] 跑分器异常：', err?.stack ?? err);
  code = 1;
}
process.exit(code);
