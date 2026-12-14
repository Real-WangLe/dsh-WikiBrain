// prefs.js —— 每个知识库的本地偏好（目前只有「对话记忆轮数」）。
//
// 存在 `<kb>/.wiki-brain/settings.json`，和「模型偏好」分开：
//   { "historyRounds": 16 }
//
// 约束：轮数 8–64，默认 16（太少追问会断，太多上下文会被历史占满）。
// 读不到 / 坏 JSON / 越界 → 一律回退默认值，不报错（偏好坏了不该让插件起不来）。
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import { pathExists, writeFileAtomic } from './fsx.js';

export const SETTINGS_PATH = path.join('.wiki-brain', 'settings.json');

export const HISTORY_ROUNDS_DEFAULT = 16;
export const HISTORY_ROUNDS_MIN = 8;
export const HISTORY_ROUNDS_MAX = 64;

/** @param {unknown} value */
function intOrNull(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.trunc(n);
  if (rounded < HISTORY_ROUNDS_MIN || rounded > HISTORY_ROUNDS_MAX) return null;
  return rounded;
}

/** 规整成「一定是合法轮数」的值。 @param {unknown} value */
export function normalizeHistoryRounds(value) {
  return intOrNull(value) ?? HISTORY_ROUNDS_DEFAULT;
}

/** @param {unknown} raw */
function parse(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return { historyRounds: normalizeHistoryRounds(source.historyRounds) };
}

/**
 * 同步读（装配阶段用）。
 * @param {string} kbRoot
 * @returns {{ historyRounds:number }}
 */
export function readPrefsSync(kbRoot) {
  const file = path.join(path.resolve(String(kbRoot || '.')), SETTINGS_PATH);
  try {
    return parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return { historyRounds: HISTORY_ROUNDS_DEFAULT };
  }
}

/**
 * 异步读。
 * @param {string} kbRoot
 * @returns {Promise<{ historyRounds:number }>}
 */
export async function readPrefs(kbRoot) {
  const file = path.join(path.resolve(String(kbRoot || '.')), SETTINGS_PATH);
  if (!(await pathExists(file))) return { historyRounds: HISTORY_ROUNDS_DEFAULT };
  try {
    return parse(JSON.parse(await fs.readFile(file, 'utf8')));
  } catch {
    return { historyRounds: HISTORY_ROUNDS_DEFAULT };
  }
}

/**
 * 写偏好（只覆盖传进来的字段）。
 * @param {string} kbRoot
 * @param {{ historyRounds?: number }} patch
 * @returns {Promise<{ historyRounds:number }>}
 */
export async function writePrefs(kbRoot, patch = {}) {
  const root = path.resolve(String(kbRoot || '.'));
  const current = await readPrefs(root);
  const next = { ...current };
  if (patch.historyRounds !== undefined) {
    const value = intOrNull(patch.historyRounds);
    if (value === null) {
      const err = /** @type {Error & { code:string }} */ (
        new Error(`记忆轮数必须是 ${HISTORY_ROUNDS_MIN}–${HISTORY_ROUNDS_MAX} 之间的整数`)
      );
      err.code = 'BAD_REQUEST';
      throw err;
    }
    next.historyRounds = value;
  }
  const file = path.join(root, SETTINGS_PATH);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await writeFileAtomic(file, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}
