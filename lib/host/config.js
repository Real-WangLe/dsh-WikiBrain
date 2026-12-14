// 配置默认值、校验与知识库发现（约定 §5.17）。
//
// 本模块不依赖任何宿主对象：`root` 由 index.js 解析后传入（config.root →
// dshHomePath('wiki-brain') → $DSH_HOME → ~/.dsh 的兜底顺序见 §5.20）。
import fs from 'node:fs';
import path from 'node:path';

import { parsePage } from './wiki.js';

/** 默认配置（约定 §5.17）。 */
export const DEFAULT_CONFIG = Object.freeze({
  root: null,
  kb: null,
  askMaxTokens: 3200,
  // 写入/规划的输出上限默认不设：`null` = 不向宿主传 maxTokens，由 DSH 的模型配置
  // 决定（适配器按 `defaultMaxTokens` 物化）。仍可显式写正数来收紧。
  ingestMaxTokens: null,
  askTimeoutMs: 120000,
  ingestTimeoutMs: 300000,
  concurrency: 3,
  git: false,
  searchLimit: 8,
  layout: 'incremental',
  watchVerifyMs: 5000,
  // 首次安装播种示例知识库：随包发布 assets/llm-kb/，装完即用（可关、绝不覆盖同名库、只播一次）。
  seedExample: true,
  seedKb: 'LLM通用知识库',
  seedDir: null,
});

/** 数值项：键 → 是否必须整数。 */
const NUMERIC_KEYS = [
  ['askMaxTokens', true],
  ['ingestMaxTokens', true],
  ['askTimeoutMs', false],
  ['ingestTimeoutMs', false],
  ['concurrency', true],
  ['searchLimit', true],
  ['watchVerifyMs', false],
];

/** 允许的布局模式。 */
const LAYOUTS = ['incremental', 'full'];

/**
 * @param {string} code
 * @param {string} message
 * @returns {Error & { code: string }}
 */
function configError(code, message) {
  const err = /** @type {Error & { code: string }} */ (new Error(message));
  err.code = code;
  return err;
}

/**
 * 校验 + 填默认值。`root` 必填，否则 `CONFIG_INVALID`。
 *
 * @param {Record<string, any>} [raw] cordis.patch.yml 里的 config
 * @returns {typeof DEFAULT_CONFIG & { root: string }} 已解析配置（`root` 为绝对路径）
 */
export function resolveConfig(raw = {}) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw configError('CONFIG_INVALID', '插件配置必须是对象');
  }
  const rawRoot = typeof raw.root === 'string' ? raw.root.trim() : '';
  if (rawRoot === '') {
    throw configError('CONFIG_INVALID', '缺少 root：请在插件配置里指定知识库根目录');
  }

  /** @type {any} */
  const config = { ...DEFAULT_CONFIG, root: path.resolve(rawRoot) };

  for (const [key, integer] of NUMERIC_KEYS) {
    const value = raw[key];
    if (value === undefined || value === null) continue;
    const valid =
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value > 0 &&
      (!integer || Number.isInteger(value));
    if (!valid) {
      throw configError(
        'CONFIG_INVALID',
        `${key} 必须是正${integer ? '整数' : '数'}（收到 ${describeValue(value)}）`,
      );
    }
    config[key] = value;
  }

  const layout = raw.layout === undefined || raw.layout === null ? DEFAULT_CONFIG.layout : raw.layout;
  if (!LAYOUTS.includes(layout)) {
    throw configError(
      'CONFIG_INVALID',
      `layout 只能是 ${LAYOUTS.map((item) => `'${item}'`).join(' 或 ')}（收到 ${describeValue(layout)}）`,
    );
  }
  config.layout = layout;

  if (raw.git !== undefined && raw.git !== null && typeof raw.git !== 'boolean') {
    throw configError('CONFIG_INVALID', `git 必须是布尔值（收到 ${describeValue(raw.git)}）`);
  }
  config.git = raw.git === true;

  if (raw.kb !== undefined && raw.kb !== null && typeof raw.kb !== 'string') {
    throw configError('CONFIG_INVALID', `kb 必须是知识库目录名（收到 ${describeValue(raw.kb)}）`);
  }
  config.kb = typeof raw.kb === 'string' && raw.kb.trim() !== '' ? raw.kb.trim() : null;

  // 示例库播种：开关 + 目标库名 + 资产目录（null = 插件包内 assets/llm-kb）。
  if (raw.seedExample !== undefined && raw.seedExample !== null && typeof raw.seedExample !== 'boolean') {
    throw configError('CONFIG_INVALID', `seedExample 必须是布尔值（收到 ${describeValue(raw.seedExample)}）`);
  }
  config.seedExample =
    raw.seedExample === undefined || raw.seedExample === null
      ? DEFAULT_CONFIG.seedExample
      : raw.seedExample === true;
  if (raw.seedKb !== undefined && raw.seedKb !== null && typeof raw.seedKb !== 'string') {
    throw configError('CONFIG_INVALID', `seedKb 必须是知识库目录名（收到 ${describeValue(raw.seedKb)}）`);
  }
  config.seedKb = typeof raw.seedKb === 'string' && raw.seedKb.trim() !== '' ? raw.seedKb.trim() : DEFAULT_CONFIG.seedKb;
  if (raw.seedDir !== undefined && raw.seedDir !== null && typeof raw.seedDir !== 'string') {
    throw configError('CONFIG_INVALID', `seedDir 必须是目录路径或 null（收到 ${describeValue(raw.seedDir)}）`);
  }
  config.seedDir = typeof raw.seedDir === 'string' && raw.seedDir.trim() !== '' ? path.resolve(raw.seedDir.trim()) : null;

  return config;
}

/** @param {unknown} value */
function describeValue(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return String(value);
  return typeof value;
}

/**
 * `index.md` 的 frontmatter title；读不到 / 解析失败 → 目录名。
 * @param {string} text index.md 全文
 * @param {string} fallback 目录名
 * @returns {string}
 */
function titleOfText(text, fallback) {
  try {
    const page = parsePage(text, { path: 'index.md' });
    const title = typeof page.title === 'string' ? page.title.trim() : '';
    return title !== '' ? title : fallback;
  } catch {
    return fallback;
  }
}

/**
 * 同步发现知识库：`root` 下每个含 `index.md` 的子目录是一个知识库。
 *
 * @param {string} root
 * @returns {{ name: string, path: string, title: string, hasIndex: boolean }[]}
 */
export function listKnowledgeBasesSync(root) {
  if (typeof root !== 'string' || root.trim() === '') return [];
  const rootAbs = path.resolve(root);

  /** @type {import('node:fs').Dirent[]} */
  let entries;
  try {
    entries = fs.readdirSync(rootAbs, { withFileTypes: true });
  } catch {
    // root 不存在 / 不可读 → 空数组（约定 §5.17，插件不因此崩）。
    return [];
  }

  /** @type {{ name: string, path: string, title: string, hasIndex: boolean }[]} */
  const list = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.')) continue; // 派生数据 / 隐藏目录不是知识库
    const dir = path.join(rootAbs, entry.name);
    const indexAbs = path.join(dir, 'index.md');
    let hasIndex = false;
    try {
      hasIndex = fs.statSync(indexAbs).isFile();
    } catch {
      hasIndex = false;
    }
    if (!hasIndex) continue;
    let title = entry.name;
    try {
      title = titleOfText(fs.readFileSync(indexAbs, 'utf8'), entry.name);
    } catch {
      title = entry.name;
    }
    list.push({ name: entry.name, path: dir, title, hasIndex: true });
  }

  list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return list;
}

/**
 * 异步版：逻辑与 `listKnowledgeBasesSync` 相同。
 *
 * @param {string} root
 * @returns {Promise<{ name: string, path: string, title: string, hasIndex: boolean }[]>}
 */
export async function listKnowledgeBases(root) {
  if (typeof root !== 'string' || root.trim() === '') return [];
  const rootAbs = path.resolve(root);

  /** @type {import('node:fs').Dirent[]} */
  let entries;
  try {
    entries = await fs.promises.readdir(rootAbs, { withFileTypes: true });
  } catch {
    return [];
  }

  /** @type {{ name: string, path: string, title: string, hasIndex: boolean }[]} */
  const list = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.')) continue;
    const dir = path.join(rootAbs, entry.name);
    const indexAbs = path.join(dir, 'index.md');
    let hasIndex = false;
    let text = '';
    try {
      const info = await fs.promises.stat(indexAbs);
      hasIndex = info.isFile();
      if (hasIndex) text = await fs.promises.readFile(indexAbs, 'utf8');
    } catch {
      hasIndex = false;
    }
    if (!hasIndex) continue;
    list.push({
      name: entry.name,
      path: dir,
      title: titleOfText(text, entry.name),
      hasIndex: true,
    });
  }

  list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return list;
}

/**
 * 从发现结果里取一个知识库：`name` 省略或找不到 → 第一个；空列表 → `KB_NOT_FOUND`。
 *
 * @param {{ name: string }[]} list
 * @param {string} [name]
 * @returns {{ name: string, path?: string, title?: string, hasIndex?: boolean }}
 */
export function resolveKb(list, name) {
  const entries = Array.isArray(list) ? list.filter((item) => item && typeof item.name === 'string') : [];
  if (entries.length === 0) {
    throw configError('KB_NOT_FOUND', '没有可用的知识库（root 下没有含 index.md 的子目录）');
  }
  const key = typeof name === 'string' ? name.trim() : '';
  if (key === '') return entries[0];
  return entries.find((item) => item.name === key) ?? entries[0];
}
