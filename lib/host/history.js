/**
 * 页面版本历史与回收站（约定 §5.5）。
 *
 * 目录布局（相对知识库根）：
 *   .wiki-brain/history/<id>/<at>.md   覆盖前保存的整份页面
 *   .wiki-brain/trash/<at>/<id>.md     删除的页面（可恢复）
 * `<id>` 里的 `/` 变成子目录（`concept/trn-lock` → `.../concept/trn-lock/…`）。
 *
 * `at` 格式：`YYYYMMDDTHHmmssSSSZ`（UTC，可字典序排序）；同一毫秒内多次分配
 * 追加 `-1`、`-2`（`-1`…`-9`）。同一毫秒内超过 9 次时把基础毫秒数 +1 再继续，
 * 这样**任何**两个 at 都能用字典序正确排序（代价：极端情况下 at 比 now() 晚
 * 几个毫秒）。
 *
 * 本模块不依赖 `fsx.js`（并行开发、尚不存在），自带最小的路径安全检查：
 * - ID 必须是 ASCII kebab-case 段用 `/` 连接，禁止绝对路径、`..`、空段、
 *   反斜杠、`.`、非 ASCII 字符；非法一律抛 `WIKI_BAD_PATH`。
 * - `at` 必须匹配固定格式（防止用 at 做路径穿越）。
 * - 所有写文件都是“同目录临时文件 + rename”的原子写。
 *
 * 注意：这里的路径检查是**词法级**的，不解析符号链接；知识库根之内若有符号
 * 链接逃逸，交给 api 层的 `fsx.resolveInRoot` 兜（本模块只写 .wiki-brain 与
 * 页面路径，且页面 ID 已限制为 ASCII kebab-case）。
 */

import { mkdir, readFile, readdir, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';

const NOOP_LOGGER = Object.freeze({
  info() {},
  warn() {},
  error() {},
});

const HISTORY_DIR = '.wiki-brain/history';
const TRASH_DIR = '.wiki-brain/trash';

/** 页面 ID 的单个路径段：ASCII kebab-case */
const SEGMENT_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** 历史 / 回收站版本号 */
const AT_RE = /^\d{8}T\d{6}\d{3}Z(?:-\d+)?$/;

/**
 * 构造带 code 的错误。
 * @param {string} code
 * @param {string} message
 * @returns {Error & { code: string }}
 */
function wikiError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * 校验页面 ID。
 * @param {unknown} id
 * @returns {string} 原样返回（已校验）
 */
function assertPageId(id) {
  if (typeof id !== 'string' || id.length === 0) {
    throw wikiError('WIKI_BAD_PATH', `页面 ID 非法：${JSON.stringify(id)}`);
  }
  if (id.length > 512) {
    throw wikiError('WIKI_BAD_PATH', '页面 ID 过长');
  }
  if (id.includes('\\') || id.includes('\0')) {
    throw wikiError('WIKI_BAD_PATH', `页面 ID 非法：${JSON.stringify(id)}`);
  }
  if (id.startsWith('/')) {
    throw wikiError('WIKI_BAD_PATH', `页面 ID 不能是绝对路径：${id}`);
  }
  const segments = id.split('/');
  for (const segment of segments) {
    if (!SEGMENT_RE.test(segment)) {
      throw wikiError('WIKI_BAD_PATH', `页面 ID 段非法：${JSON.stringify(segment)}（${id}）`);
    }
  }
  return id;
}

/**
 * 校验版本号。
 * @param {unknown} at
 * @returns {string}
 */
function assertAt(at) {
  if (typeof at !== 'string' || !AT_RE.test(at)) {
    throw wikiError('WIKI_BAD_PATH', `历史版本号非法：${JSON.stringify(at)}`);
  }
  return at;
}

/**
 * 毫秒时间戳 → `YYYYMMDDTHHmmssSSSZ`。
 * @param {number} ms
 * @returns {string}
 */
function formatAt(ms) {
  const iso = new Date(ms).toISOString(); // 2026-12-09T12:19:13.123Z
  return (
    iso.slice(0, 4) +
    iso.slice(5, 7) +
    iso.slice(8, 10) +
    'T' +
    iso.slice(11, 13) +
    iso.slice(14, 16) +
    iso.slice(17, 19) +
    iso.slice(20, 23) +
    'Z'
  );
}

/**
 * 解析 at → 排序键（毫秒 + 冲突序号；无后缀为 0）。
 * @param {string} at
 * @returns {{ ms: number, seq: number }}
 */
function parseAt(at) {
  // 位置固定：YYYYMMDDTHHmmssSSSZ，'Z' 在索引 18，冲突后缀从索引 19 开始
  const ms = Date.UTC(
    Number(at.slice(0, 4)),
    Number(at.slice(4, 6)) - 1,
    Number(at.slice(6, 8)),
    Number(at.slice(9, 11)),
    Number(at.slice(11, 13)),
    Number(at.slice(13, 15)),
    Number(at.slice(15, 18)),
  );
  const tail = at.slice(19); // '' 或 '-1'
  const seq = tail.startsWith('-') ? Number(tail.slice(1)) : 0;
  return { ms, seq: Number.isFinite(seq) ? seq : 0 };
}

/**
 * at 升序比较器（数字感知，容忍超过 9 次的同毫秒冲突）。
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareAt(a, b) {
  const pa = parseAt(a);
  const pb = parseAt(b);
  if (pa.ms !== pb.ms) return pa.ms - pb.ms;
  if (pa.seq !== pb.seq) return pa.seq - pb.seq;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * 路径转 POSIX 相对形式。
 * @param {string} abs
 * @param {string} rootAbs
 * @returns {string}
 */
function toRelPosix(abs, rootAbs) {
  const rel = abs.startsWith(rootAbs + sep) ? abs.slice(rootAbs.length + 1) : abs;
  return rel.split(sep).join('/');
}

/**
 * 把 fs 的 ENOENT 映射成 WIKI_NOT_FOUND，其余原样抛。
 * @template T
 * @param {() => Promise<T>} fn
 * @param {string} message
 * @returns {Promise<T>}
 */
async function mapNotFound(fn, message) {
  try {
    return await fn();
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      throw wikiError('WIKI_NOT_FOUND', message);
    }
    throw err;
  }
}

/**
 * @param {string} abs
 * @returns {Promise<boolean>}
 */
async function pathExists(abs) {
  try {
    await stat(abs);
    return true;
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return false;
    throw err;
  }
}

let tmpCounter = 0;

/**
 * 原子写字节（同目录临时文件 + rename）。
 * @param {string} abs
 * @param {Buffer|string} data
 * @returns {Promise<void>}
 */
async function writeAtomic(abs, data) {
  const dir = dirname(abs);
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.${basename(abs)}.${process.pid}.${tmpCounter++}.tmp`);
  try {
    await writeFile(tmp, data);
    await rename(tmp, abs);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
}

/**
 * 创建历史 / 回收站管理器。
 *
 * @param {{
 *   root?: string,
 *   now?: () => Date,
 *   logger?: { info?: Function, warn?: Function, error?: Function },
 * }} [options]
 */
export function createHistory({ root, now, logger } = {}) {
  if (typeof root !== 'string' || root.length === 0) {
    throw wikiError('CONFIG_INVALID', 'createHistory 需要 root（知识库根目录）');
  }
  const rootAbs = resolve(root);
  const log = logger || NOOP_LOGGER;
  const clock = typeof now === 'function' ? now : () => new Date();

  const historyBase = join(rootAbs, ...HISTORY_DIR.split('/'));
  const trashBase = join(rootAbs, ...TRASH_DIR.split('/'));

  /** @returns {number} 当前毫秒 */
  function nowMs() {
    const value = clock();
    const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
    if (!Number.isFinite(ms)) {
      throw wikiError('CONFIG_INVALID', 'now() 返回的时间非法');
    }
    return ms;
  }

  /**
   * 页面文件的绝对路径（ID 已校验）。
   * @param {string} id
   * @returns {string}
   */
  function pagePath(id) {
    return join(rootAbs, ...id.split('/')) + '.md';
  }

  /**
   * 分配唯一 at。
   * @param {(at: string) => Promise<boolean>} isTaken
   * @returns {Promise<string>}
   */
  async function allocateAt(isTaken) {
    const baseMs = nowMs();
    for (let bump = 0; bump < 1000; bump += 1) {
      const stamp = formatAt(baseMs + bump);
      for (let seq = 0; seq <= 9; seq += 1) {
        const at = seq === 0 ? stamp : `${stamp}-${seq}`;
        if (!(await isTaken(at))) return at;
      }
    }
    throw wikiError('WIKI_EXISTS', '无法分配历史版本号（同一毫秒内冲突过多）');
  }

  /**
   * 历史版本目录。
   * @param {string} id
   * @returns {string}
   */
  function historyDir(id) {
    return join(historyBase, ...id.split('/'));
  }

  /**
   * 回收站里某个 id 的候选存放路径。
   * @param {string} id
   * @param {string} at
   * @returns {string}
   */
  function trashPath(id, at) {
    return join(trashBase, at, ...id.split('/')) + '.md';
  }

  /**
   * 读当前页面字节。
   * @param {string} id
   * @returns {Promise<Buffer>}
   */
  async function readCurrent(id) {
    const abs = pagePath(id);
    return mapNotFound(() => readFile(abs), `页面不存在：${id}.md`);
  }

  /**
   * 把当前文件整份复制进历史。
   * @param {string} id
   * @returns {Promise<{ at: string, path: string }>}
   */
  async function snapshot(id) {
    assertPageId(id);
    const bytes = await readCurrent(id);
    const dir = historyDir(id);
    const at = await allocateAt((candidate) => pathExists(join(dir, `${candidate}.md`)));
    const abs = join(dir, `${at}.md`);
    await writeAtomic(abs, bytes);
    if (typeof log.info === 'function') {
      log.info({ event: 'history.snapshot', id, at });
    }
    return { at, path: toRelPosix(abs, rootAbs) };
  }

  /**
   * 列出历史版本（按 at 升序）。
   * @param {string} id
   * @returns {Promise<{ at: string, size: number, current: boolean }[]>}
   */
  async function list(id) {
    assertPageId(id);
    const dir = historyDir(id);
    let names;
    try {
      names = await readdir(dir);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
      throw err;
    }
    let currentBytes = null;
    try {
      currentBytes = await readFile(pagePath(id));
    } catch (err) {
      if (!err || (err.code !== 'ENOENT' && err.code !== 'ENOTDIR')) throw err;
    }
    const versions = [];
    for (const name of names) {
      if (!name.endsWith('.md')) continue;
      const at = name.slice(0, -3);
      if (!AT_RE.test(at)) continue;
      const abs = join(dir, name);
      let info;
      try {
        info = await stat(abs);
      } catch (err) {
        if (err && err.code === 'ENOENT') continue;
        throw err;
      }
      if (!info.isFile()) continue;
      let current = false;
      if (currentBytes) {
        try {
          const bytes = await readFile(abs);
          current = bytes.equals(currentBytes);
        } catch (err) {
          if (!err || err.code !== 'ENOENT') throw err;
        }
      }
      versions.push({ at, size: info.size, current });
    }
    versions.sort((a, b) => compareAt(a.at, b.at));
    return versions;
  }

  /**
   * 读历史版本全文。
   * @param {string} id
   * @param {string} at
   * @returns {Promise<string>}
   */
  async function read(id, at) {
    assertPageId(id);
    const stamp = assertAt(at);
    const abs = join(historyDir(id), `${stamp}.md`);
    return mapNotFound(() => readFile(abs, 'utf8'), `历史版本不存在：${id} @ ${stamp}`);
  }

  /**
   * 把当前文件移入回收站。
   * @param {string} id
   * @returns {Promise<{ at: string, path: string }>}
   */
  async function trash(id) {
    assertPageId(id);
    const abs = pagePath(id);
    await mapNotFound(() => stat(abs), `页面不存在：${id}.md`);
    const at = await allocateAt((candidate) => pathExists(join(trashBase, candidate)));
    await mkdir(join(trashBase, at), { recursive: true });
    const dest = join(trashBase, at, ...id.split('/')) + '.md';
    await mkdir(dirname(dest), { recursive: true });
    await rename(abs, dest);
    if (typeof log.info === 'function') {
      log.info({ event: 'history.trash', id, at });
    }
    return { at, path: toRelPosix(dest, rootAbs) };
  }

  /**
   * 列出回收站（按 at 升序）。
   * @returns {Promise<{ id: string, at: string }[]>}
   */
  async function listTrash() {
    let atDirs;
    try {
      atDirs = await readdir(trashBase, { withFileTypes: true });
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
      throw err;
    }
    const entries = [];
    for (const dirent of atDirs) {
      if (!dirent.isDirectory()) continue;
      const at = dirent.name;
      if (!AT_RE.test(at)) continue;
      const base = join(trashBase, at);
      /** @type {{ id: string }[]} */
      const stack = [{ id: '' }];
      while (stack.length > 0) {
        const current = stack.pop();
        const dir = current.id ? join(base, ...current.id.split('/')) : base;
        let children;
        try {
          children = await readdir(dir, { withFileTypes: true });
        } catch (err) {
          if (err && err.code === 'ENOENT') continue;
          throw err;
        }
        for (const child of children) {
          const nextId = current.id ? `${current.id}/${child.name}` : child.name;
          if (child.isDirectory()) {
            stack.push({ id: nextId });
          } else if (child.isFile() && child.name.endsWith('.md')) {
            entries.push({ id: nextId.slice(0, -3), at });
          }
        }
      }
    }
    entries.sort((a, b) => {
      const byAt = compareAt(a.at, b.at);
      if (byAt !== 0) return byAt;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    return entries;
  }

  /**
   * 恢复回收站里的页面。
   * @param {string} id
   * @param {string} [at] 省略 = 最近一次
   * @returns {Promise<{ path: string }>}
   */
  async function restore(id, at) {
    assertPageId(id);
    let stamp;
    let source;
    if (at === undefined || at === null) {
      const entries = (await listTrash()).filter((entry) => entry.id === id);
      if (entries.length === 0) {
        throw wikiError('WIKI_NOT_FOUND', `回收站里没有该页面：${id}`);
      }
      stamp = entries[entries.length - 1].at;
      source = trashPath(id, stamp);
    } else {
      stamp = assertAt(at);
      source = trashPath(id, stamp);
      if (!(await pathExists(source))) {
        throw wikiError('WIKI_NOT_FOUND', `回收站里没有该页面：${id} @ ${stamp}`);
      }
    }
    const dest = pagePath(id);
    if (await pathExists(dest)) {
      throw wikiError('WIKI_EXISTS', `目标页面已存在，无法恢复：${id}.md`);
    }
    await mkdir(dirname(dest), { recursive: true });
    await rename(source, dest);
    // 清掉空的 at 目录（只删自己刚清空的那一层，失败忽略）。
    await rmdir(join(trashBase, stamp)).catch(() => {});
    if (typeof log.info === 'function') {
      log.info({ event: 'history.restore', id, at: stamp });
    }
    return { path: toRelPosix(dest, rootAbs) };
  }

  /**
   * 把历史版本整份写回当前路径（回滚）。
   * @param {string} id
   * @param {string} at
   * @returns {Promise<{ path: string }>}
   */
  async function writeBack(id, at) {
    assertPageId(id);
    const stamp = assertAt(at);
    const abs = join(historyDir(id), `${stamp}.md`);
    const bytes = await mapNotFound(
      () => readFile(abs),
      `历史版本不存在：${id} @ ${stamp}`,
    );
    const dest = pagePath(id);
    await writeAtomic(dest, bytes);
    if (typeof log.info === 'function') {
      log.info({ event: 'history.write-back', id, at: stamp });
    }
    return { path: toRelPosix(dest, rootAbs) };
  }

  return { snapshot, list, read, trash, listTrash, restore, writeBack };
}
