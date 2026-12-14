// 文件系统小工具：路径安全、原子写、递归列举。
// 契约：设计约定文档 §5.1。
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';

/**
 * 反斜杠 → 正斜杠。
 * @param {string} p
 * @returns {string}
 */
export function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/');
}

/** @param {string} message */
function badPath(message) {
  const err = new Error(message);
  err.code = 'WIKI_BAD_PATH';
  return err;
}

function isWithin(base, target) {
  if (!base) return false;
  if (target === base) return true;
  return target.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
}

function realpathOrNull(p) {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

// 检查 abs 是否通过符号链接逃出 root（绝对路径已做词法校验）。
function leavesRootThroughSymlink(rootAbs, abs) {
  if (!existsSync(rootAbs)) return false;
  let probe = abs;
  while (!existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) return false;
    probe = parent;
  }
  const realProbe = realpathOrNull(probe);
  if (!realProbe) return false;
  const realRoot = realpathOrNull(rootAbs) ?? rootAbs;
  return !isWithin(realRoot, realProbe);
}

/**
 * 相对路径 → 绝对路径；`..`、绝对路径、符号链接逃逸都抛 WIKI_BAD_PATH。
 * @param {string} root 知识库根
 * @param {string} rel 相对路径（/ 或 \ 分隔均可）
 * @returns {string} 绝对路径
 */
export function resolveInRoot(root, rel) {
  if (typeof root !== 'string' || root.trim() === '') throw badPath('知识库根路径为空');
  if (typeof rel !== 'string' || rel.trim() === '') throw badPath('相对路径为空');
  if (rel.includes('\u0000')) throw badPath(`路径包含非法字符：${rel}`);
  const posixRel = toPosix(rel);
  if (posixRel.startsWith('/') || /^[A-Za-z]:/.test(posixRel)) throw badPath(`不允许绝对路径：${rel}`);
  const rootAbs = path.resolve(root);
  /** @type {string[]} */
  const parts = [];
  for (const seg of posixRel.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') throw badPath(`不允许路径越界：${rel}`);
    parts.push(seg);
  }
  if (parts.length === 0) throw badPath(`路径为空：${rel}`);
  const abs = path.resolve(rootAbs, ...parts);
  if (!isWithin(rootAbs, abs)) throw badPath(`路径越界：${rel}`);
  if (leavesRootThroughSymlink(rootAbs, abs)) throw badPath(`路径通过符号链接越界：${rel}`);
  return abs;
}

/**
 * 递归创建目录（已存在不算错）。
 * @param {string} abs
 */
export async function ensureDir(abs) {
  await fs.mkdir(abs, { recursive: true });
}

/**
 * 原子写：同目录临时文件 + rename。
 * @param {string} abs
 * @param {string} text
 */
export async function writeFileAtomic(abs, text) {
  const dir = path.dirname(abs);
  await ensureDir(dir);
  const tmp = path.join(
    dir,
    `.${path.basename(abs)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  );
  const data = typeof text === 'string' ? text : String(text ?? '');
  /** @type {import('node:fs/promises').FileHandle|null} */
  let handle = null;
  try {
    handle = await fs.open(tmp, 'w');
    await handle.writeFile(data, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(tmp, abs);
  } catch (err) {
    if (handle) {
      try {
        await handle.close();
      } catch {
        /* 忽略清理失败 */
      }
    }
    try {
      await fs.unlink(tmp);
    } catch {
      /* 临时文件可能未创建 */
    }
    throw err;
  }
}

/**
 * 读 UTF-8 文本。
 * @param {string} abs
 * @returns {Promise<string>}
 */
export async function readTextFile(abs) {
  return await fs.readFile(abs, 'utf8');
}

/**
 * 路径是否存在（布尔，不抛错）。
 * @param {string} abs
 * @returns {Promise<boolean>}
 */
export async function pathExists(abs) {
  try {
    await fs.stat(abs);
    return true;
  } catch {
    return false;
  }
}

/**
 * 递归列出文件（相对路径，POSIX 分隔，按字典序排序）。
 * 目录名在 `ignore` 里的整棵子树跳过；符号链接跳过（避免环与逃逸）。
 * @param {string} root
 * @param {{ ignore?: string[] }} [opts]
 * @returns {Promise<string[]>}
 */
export async function listFilesRecursive(root, { ignore = [] } = {}) {
  const rootAbs = path.resolve(root);
  const ignoreSet = new Set(ignore);
  /** @type {string[]} */
  const out = [];
  /** @param {string} absDir @param {string} relDir */
  const walk = async (absDir, relDir) => {
    let entries;
    try {
      entries = await fs.readdir(absDir, { withFileTypes: true });
    } catch (err) {
      if (err && err.code === 'ENOENT') return;
      throw err;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (ignoreSet.has(entry.name)) continue;
        await walk(path.join(absDir, entry.name), rel);
      } else if (entry.isFile()) {
        out.push(rel);
      }
    }
  };
  await walk(rootAbs, '');
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * 删除文件；不存在时静默。
 * @param {string} abs
 */
export async function removeFileIfExists(abs) {
  try {
    await fs.unlink(abs);
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
  }
}
