// model-pref.js —— 每个知识库自己指定「用哪个模型」的偏好（不碰 DSH 的会话默认模型）。
//
// 为什么不用 agentDefaultModel.saveSelection()：那会改掉整个 DSH 的默认模型（用户聊天也跟着变），
// 插件只想在自己的问答 / 编译里换模型。所以偏好存在知识库自己的 `.wiki-brain/model.json`：
//
//   { "provider": "deepseek", "model": "deepseek-chat", "at": "2026-12-10T..." }
//
// 没配 / 读不出来 → 返回 null，调用方回退到 DSH 的默认模型（agentDefaultModel.currentSelection()）。
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import { pathExists, writeFileAtomic } from './fsx.js';

/** 偏好文件名（相对知识库根）。 */
export const MODEL_PREF_PATH = path.join('.wiki-brain', 'model.json');

/** @param {unknown} value */
function str(value) {
  return typeof value === 'string' ? value : '';
}

/**
 * 读一个知识库的模型偏好。
 * @param {string} kbRoot 知识库根目录
 * @returns {Promise<{ provider:string, model:string } | null>}
 */
export async function readModelPref(kbRoot) {
  const file = path.join(path.resolve(str(kbRoot) || '.'), MODEL_PREF_PATH);
  if (!(await pathExists(file))) return null;
  let raw;
  try {
    raw = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
  const provider = str(raw?.provider).trim();
  const model = str(raw?.model).trim();
  if (provider === '' || model === '') return null;
  return { provider, model };
}

/**
 * 同步读偏好（装配阶段用：runtime 构建是同步的，异步读会让第一次 /status 拿到旧值）。
 * @param {string} kbRoot
 * @returns {{ provider:string, model:string } | null}
 */
export function readModelPrefSync(kbRoot) {
  const file = path.join(path.resolve(str(kbRoot) || '.'), MODEL_PREF_PATH);
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const provider = str(raw?.provider).trim();
    const model = str(raw?.model).trim();
    if (provider === '' || model === '') return null;
    return { provider, model };
  } catch {
    return null;
  }
}

/**
 * 写入（或清除）模型偏好。
 * @param {string} kbRoot
 * @param {{ provider:string, model:string } | null} pref 传 null = 恢复跟随 DSH 默认
 * @returns {Promise<{ provider:string, model:string } | null>}
 */
export async function writeModelPref(kbRoot, pref) {
  const root = path.resolve(str(kbRoot) || '.');
  const file = path.join(root, MODEL_PREF_PATH);
  if (pref === null || pref === undefined) {
    await fs.rm(file, { force: true });
    return null;
  }
  const provider = str(pref.provider).trim();
  const model = str(pref.model).trim();
  if (provider === '' || model === '') {
    const err = /** @type {Error & { code:string }} */ (new Error('provider 与 model 都不能为空'));
    err.code = 'BAD_REQUEST';
    throw err;
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  const payload = { provider, model, at: new Date().toISOString() };
  await writeFileAtomic(file, `${JSON.stringify(payload, null, 2)}\n`);
  return { provider, model };
}
