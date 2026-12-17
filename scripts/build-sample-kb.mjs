#!/usr/bin/env node
// 把一份「真实知识库」快照成随插件发布的示例库资产（assets/llm-kb/）。
//
// 用法：
//   node scripts/build-sample-kb.mjs [源库路径] [--force]
// 默认源库：$DSH_HOME/wiki-brain/LLM通用知识库（或 WIKI_BRAIN_KB 环境变量）。
//
// 只复制「内容」：index.md / AGENTS.md / log.md、六类页面、raw/ 资料、.wiki-brain/manifest.json；
// graph.json / search.sqlite / history / staging / lint.json / ask-sessions.json 等派生数据一律不带
// （首次加载时由 reindex 重建，避免把旧机器路径与旧布局版本固化进安装包）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeContentHash, parsePage } from '../lib/host/wiki.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const packageDir = path.resolve(here, '..');
const target = path.join(packageDir, 'assets', 'llm-kb');

const args = process.argv.slice(2);
const force = args.includes('--force');
const explicit = args.find((arg) => !arg.startsWith('--'));
const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
const source = path.resolve(explicit || process.env.WIKI_BRAIN_KB || path.join(dshHome, 'wiki-brain', 'LLM通用知识库'));

/** 内容目录 + 元文件（与 lib/host/seed.js 的 CONTENT_DIRS / CONTENT_FILES 保持一致）。 */
const DIRS = ['source', 'entity', 'concept', 'procedure', 'case', 'overview', 'raw'];
const FILES = ['index.md', 'AGENTS.md', 'log.md'];

function fail(message) {
  console.error(`[build-sample-kb] ${message}`);
  process.exit(1);
}

if (!fs.existsSync(path.join(source, 'index.md'))) {
  fail(`源库不是知识库（缺少 index.md）：${source}`);
}
if (fs.existsSync(target) && !force) {
  fail(`目标已存在：${target}（加 --force 覆盖）`);
}

let pages = 0;
let raw = 0;
let bytes = 0;
fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });
for (const dir of DIRS) {
  const from = path.join(source, dir);
  if (!fs.existsSync(from)) continue;
  fs.cpSync(from, path.join(target, dir), { recursive: true });
  for (const file of walk(path.join(target, dir))) {
    bytes += fs.statSync(file).size;
    if (file.includes(`${path.sep}raw${path.sep}`)) raw += 1;
    else if (file.endsWith('.md')) pages += 1;
  }
}
for (const file of FILES) {
  const from = path.join(source, file);
  if (!fs.existsSync(from)) continue;
  fs.copyFileSync(from, path.join(target, file));
  bytes += fs.statSync(from).size;
}
// AGENTS.md 用插件当前模板覆盖：示例库里的那份可能还是旧版（带着旧行业示例）。
const agentsTemplate = path.join(packageDir, 'lib', 'host', 'templates', 'AGENTS.md');
if (fs.existsSync(agentsTemplate)) fs.copyFileSync(agentsTemplate, path.join(target, 'AGENTS.md'));
const manifest = path.join(source, '.wiki-brain', 'manifest.json');
if (fs.existsSync(manifest)) {
  fs.mkdirSync(path.join(target, '.wiki-brain'), { recursive: true });
  fs.copyFileSync(manifest, path.join(target, '.wiki-brain', 'manifest.json'));
  bytes += fs.statSync(manifest).size;
}

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(abs));
    else if (entry.isFile()) out.push(abs);
  }
  return out;
}

// 术语清洗：源库历史页面里可能残留旧模板时代的词，随包发布前统一换成中性说法。
// 只保留通用中文术语（旧模板时代写下的说法）；行业专有词应由源库侧清理，不在这里兜底。
const TERMS = [
  ['工单', '案例'], ['检修', '运维'], ['排故', '排障'], ['规程', '规范'], ['故障码', '错误码'],
];
let sanitized = 0;
for (const file of walk(target)) {
  if (!file.endsWith('.md')) continue;
  const text = fs.readFileSync(file, 'utf8');
  let next = text;
  for (const [from, to] of TERMS) next = next.split(from).join(to);
  // 复核人姓名属于个人信息：`human:<name>` 一律匿名成 `human:reviewer`（不写死任何用户名）。
  next = next.replace(/human:(?!reviewer\b)[A-Za-z0-9._-]+/g, 'human:reviewer');
  if (next !== text) {
    fs.writeFileSync(file, next);
    sanitized += 1;
  }
}

// 术语清洗与复核人匿名化都会改动页面正文，而 x-wiki-brain-content-hash 校验的是正文。
// 不重算的话，这些页面在别人首次安装后会立刻显示「正文被手工修改，原复核已失效」。
let rehashed = 0;
for (const file of walk(target)) {
  if (!file.endsWith('.md')) continue;
  const rel = path.relative(target, file).split(path.sep).join('/');
  if (rel.startsWith('raw/')) continue;
  const text = fs.readFileSync(file, 'utf8');
  let page;
  try {
    page = parsePage(text, { path: rel });
  } catch {
    continue;
  }
  if (!page.contentHash) continue;
  const nextHash = computeContentHash(page.body);
  if (nextHash === page.contentHash) continue;
  const updated = text.replace(/^x-wiki-brain-content-hash:[ \t]*.*$/m, `x-wiki-brain-content-hash: ${nextHash}`);
  if (updated === text) continue;
  fs.writeFileSync(file, updated);
  rehashed += 1;
}

// 安全检查：资产里不允许出现本机绝对路径（页面 sources 里可能出现 /raw/xxx 是相对路径，不算）。
const leaks = [];
for (const file of walk(target)) {
  if (!file.endsWith('.md') && !file.endsWith('.json')) continue;
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes(os.homedir()) || /\/home\/[A-Za-z0-9._-]+/.test(text)) leaks.push(path.relative(target, file));
}
if (leaks.length) fail(`资产里出现了本机路径：${leaks.slice(0, 5).join(', ')}`);

console.log(`[build-sample-kb] ${source}`);
console.log(`  → ${target}`);
console.log(
  `  ${pages} 个页面文件、${raw} 份 raw 资料、约 ${(bytes / 1024 / 1024).toFixed(2)} MB` +
    `（术语清洗 ${sanitized} 个文件，重算正文哈希 ${rehashed} 个页面）`,
);
