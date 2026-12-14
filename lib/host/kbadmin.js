// kbadmin.js —— 知识库层面的“管理”操作：新建空库、删除空库、把本机文件导入 raw/。
//
// 设计约束：
// - 纯函数 + 文件系统：不依赖任何 `@deepseek-ai/*` 宿主对象，可以被 api.js / 脚本 / 单测直接调用。
// - **不做隐式危险操作**：新建只建空库（index.md + raw/ + AGENTS.md）；导入只往 raw/ 里加文件，
//   同名一律跳过（报告出来），绝不覆盖已有资料；删除只有一个入口 `deleteKnowledgeBase`，
//   调用方必须同时给出库名与用户手打的确认名（严格相等），且只允许动 `<root>` 的一级子目录。
// - 所有路径都做越界校验（空段 / `.` / `..` / 分隔符 / 控制字符），拒绝逃出知识库目录。
// - 只接受 parse.js 能处理的类型（见 SUPPORTED_IMPORT_EXTS），避免 raw/ 里堆无法编译的文件。
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import YAML from 'yaml';

import { ensureDir, pathExists, writeFileAtomic } from './fsx.js';
import { renderIndex, scanBundle } from './bundle.js';
import { supportedKind } from './parse.js';

/** 单个导入文件的上限（与 parse.js 的 maxFileBytes 一致）。 */
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

/** 一次导入的合计上限，防止误选一个巨大目录。 */
export const MAX_IMPORT_TOTAL_BYTES = 80 * 1024 * 1024;

/** 知识库目录名：不能有路径分隔符 / 控制字符 / 首尾空白，也不能以点开头（会被“隐藏目录”规则跳过）。 */
const KB_NAME_RE = /^[^\x00-\x1f/\\<>:"|?*]{1,60}$/;

/** AGENTS.md 模板（知识库约定，模型读写页面前先读它）。 */
const AGENTS_TEMPLATE = fileURLToPath(new URL('./templates/AGENTS.md', import.meta.url));

/** 知识库根目录的默认位置由插件 config.root 决定（$DSH_HOME/wiki-brain）。 */

/** @param {unknown} value @returns {string} */
function str(value) {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

/** @param {string} code @param {string} message @returns {Error & { code: string }} */
function kbError(code, message) {
  const err = /** @type {Error & { code: string }} */ (new Error(message));
  err.code = code;
  return err;
}

/**
 * 名称是否是一个合法的知识库目录名。
 * @param {unknown} value
 */
export function isValidKbName(value) {
  const name = str(value).trim();
  if (name === '' || name === '.' || name === '..') return false;
  if (name.startsWith('.')) return false;
  return KB_NAME_RE.test(name);
}

/**
 * 新建一个空知识库：`<root>/<name>/` + `index.md` + `raw/` + `AGENTS.md`。
 *
 * 主题（领域）体系已退役：新库的 index.md 不再写 `x-wiki-brain-domains`，
 * 建库只填「知识库名称」。
 *
 * @param {string} root 知识库父目录（配置里的 `root`）
 * @param {{ name?: unknown, title?: unknown, description?: unknown }} input
 * @returns {Promise<{ name:string, title:string, path:string, root:string }>}
 */
export async function createKnowledgeBase(root, input = {}) {
  const rootAbs = path.resolve(str(root) || '.');
  const name = str(input.name).trim();
  if (!isValidKbName(name)) {
    throw kbError(
      'BAD_REQUEST',
      `知识库名称不合法：${name || '(空)'}（不能为空、不能以点开头、不能含路径分隔符，最多 60 字）`,
    );
  }
  const title = str(input.title).trim() || name;
  const description = str(input.description).trim() || `${title}（wiki-brain 知识库）`;

  const dirAbs = path.join(rootAbs, name);
  if (path.dirname(dirAbs) !== rootAbs) throw kbError('BAD_REQUEST', '知识库名称不能包含路径');
  if (await pathExists(dirAbs)) {
    throw kbError('WIKI_EXISTS', `知识库「${name}」已存在：${dirAbs}`);
  }

  const index = {
    okf_version: '0.3',
    title,
    description,
  };
  const indexText = `---\n${YAML.stringify(index, { lineWidth: 0 })}---\n`;

  await ensureDir(dirAbs);
  await ensureDir(path.join(dirAbs, 'raw'));
  await writeFileAtomic(path.join(dirAbs, 'index.md'), indexText);
  try {
    const template = await fs.readFile(AGENTS_TEMPLATE, 'utf8');
    await writeFileAtomic(path.join(dirAbs, 'AGENTS.md'), template);
  } catch {
    // 模板读不到不影响建库：插件内置模板会在 ingest 时作为兜底。
  }
  // 刚建的库还没有页面：用同一个渲染器把 index.md 正文补成规范形状（否则第一次 /lint 会报 index-drift）。
  try {
    const bundle = await scanBundle(dirAbs);
    await writeFileAtomic(path.join(dirAbs, 'index.md'), renderIndex(bundle));
  } catch {
    // 渲染失败保持上面的最小 frontmatter：kb.reindex() 会在加载时自愈。
  }

  return { name, title, path: dirAbs, root: rootAbs };
}

/**
 * 删除一个知识库：**物理删除**整个目录（含 `raw/` 与页面），不进回收站、不可恢复。
 *
 * 这是本模块唯一的删除入口，安全边界写死在这里（前端只是二次确认，不靠它兜底）：
 * 1. `confirmName` 必须**严格等于** `name`（调用方要求用户手打库名，防误点）；
 *    多一个空格、大小写不同都算不相等。
 * 2. `name` 必须通过 `isValidKbName`（不能为空 / `.` / `..` / 以点开头 / 含路径分隔符 / 超 60 字）。
 * 3. `path.resolve(root, name)` 之后 `dirname` 必须**等于** `root`：只能删 root 的一级子目录，
 *    不能删 root 本身，也不能顺着 `..` 或分隔符跑到外面去。
 * 4. 目标必须存在且是目录；不存在 → `NOT_FOUND`（不静默成功）。
 *
 * @param {string} root 知识库父目录（配置里的 `root`）
 * @param {unknown} name 要删除的知识库目录名
 * @param {unknown} confirmName 用户手打确认的库名
 * @returns {Promise<{ name:string, path:string }>}
 */
export async function deleteKnowledgeBase(root, name, confirmName) {
  const rootText = str(root).trim();
  if (rootText === '') throw kbError('BAD_REQUEST', '知识库根目录为空，拒绝删除');
  const rootAbs = path.resolve(rootText);
  const target = str(name).trim();
  if (!isValidKbName(target)) {
    throw kbError(
      'BAD_REQUEST',
      `知识库名称不合法：${target || '(空)'}（不能为空、不能以点开头、不能含路径分隔符，最多 60 字）`,
    );
  }
  // 严格相等：不做 trim / 大小写折叠，用户打错一个字就拒绝。
  if (str(confirmName) !== target) {
    throw kbError('BAD_REQUEST', `确认名称与知识库名称不一致（要删的是「${target}」），已取消删除`);
  }

  const dirAbs = path.resolve(rootAbs, target);
  const parent = path.dirname(dirAbs);
  if (parent !== rootAbs || dirAbs === rootAbs) {
    throw kbError('BAD_REQUEST', `只能删除知识库根目录下的一级目录：${target}`);
  }

  if (!(await pathExists(dirAbs))) {
    throw kbError('NOT_FOUND', `知识库不存在：${target}`);
  }
  let stat;
  try {
    stat = await fs.lstat(dirAbs);
  } catch {
    throw kbError('NOT_FOUND', `知识库不存在：${target}`);
  }
  if (stat.isSymbolicLink()) {
    // 只摘掉这个链接本身，绝不顺着它删到别处。
    await fs.unlink(dirAbs);
    return { name: target, path: dirAbs };
  }
  if (!stat.isDirectory()) {
    throw kbError('BAD_REQUEST', `不是目录，不能当作知识库删除：${dirAbs}`);
  }

  try {
    await fs.rm(dirAbs, { recursive: true, force: false });
  } catch (err) {
    if (/** @type {any} */ (err)?.code === 'ENOENT') {
      throw kbError('NOT_FOUND', `知识库不存在：${target}`);
    }
    throw kbError('INTERNAL', `删除知识库「${target}」失败：${/** @type {any} */ (err)?.message || err}`);
  }
  return { name: target, path: dirAbs };
}

/**
 * 规整导入文件的相对路径：`dir` + `name`，逐段校验，最多 5 层。
 * @param {unknown} dir @param {unknown} name
 * @returns {string} 相对 `raw/` 的 POSIX 路径
 */
export function normalizeImportPath(dir, name) {
  const segments = [];
  const push = (/** @type {unknown} */ value) => {
    const text = str(value).replace(/\\/g, '/').trim();
    if (text === '') return;
    for (const segment of text.split('/')) {
      const piece = segment.trim();
      if (piece === '') continue;
      if (piece === '.' || piece === '..') throw kbError('WIKI_BAD_PATH', `导入路径不能包含 . 或 ..：${text}`);
      if (/[\x00-\x1f]/.test(piece)) throw kbError('WIKI_BAD_PATH', '导入路径含控制字符');
      if (piece.length > 120) throw kbError('WIKI_BAD_PATH', `文件名太长：${piece}`);
      segments.push(piece);
    }
  };
  push(dir);
  push(name);
  if (segments.length === 0) throw kbError('BAD_REQUEST', '缺少文件名');
  if (segments.length > 6) throw kbError('WIKI_BAD_PATH', `目录层级太深（最多 5 层）：${segments.join('/')}`);
  return segments.join('/');
}

/**
 * 把一批文件写进 `<kbRoot>/raw/`（同名跳过，不覆盖）。调用方负责把 base64 解成 Buffer。
 *
 * @param {string} kbRoot 知识库根目录
 * @param {{ name?: unknown, dir?: unknown, content?: unknown, size?: unknown }[]} files
 * @returns {Promise<{ copied:{path:string,size:number}[], skipped:{path:string,reason:string}[], rejected:{path:string,reason:string}[], rawDir:string }>}
 */
export async function importRawFiles(kbRoot, files) {
  const kbAbs = path.resolve(str(kbRoot) || '.');
  const rawDir = path.join(kbAbs, 'raw');
  /** @type {{path:string,size:number}[]} */
  const copied = [];
  /** @type {{path:string,reason:string}[]} */
  const skipped = [];
  /** @type {{path:string,reason:string}[]} */
  const rejected = [];
  let total = 0;

  for (const item of Array.isArray(files) ? files : []) {
    /** @type {string} */
    let rel;
    try {
      rel = normalizeImportPath(item?.dir, item?.name);
    } catch (err) {
      rejected.push({ path: str(item?.name), reason: /** @type {any} */ (err)?.message ?? '路径不合法' });
      continue;
    }
    const ext = path.extname(rel).toLowerCase();
    if (supportedKind(ext) === null) {
      rejected.push({ path: rel, reason: `不支持的类型 ${ext || '(无扩展名)'}（支持 md/txt/csv/json/log/docx/xlsx/pdf/png/jpg/webp/gif）` });
      continue;
    }
    const bytes = toBuffer(item?.content);
    if (bytes === null) {
      rejected.push({ path: rel, reason: '内容不是合法的 base64' });
      continue;
    }
    if (bytes.length === 0) {
      rejected.push({ path: rel, reason: '文件是空的' });
      continue;
    }
    if (bytes.length > MAX_IMPORT_BYTES) {
      rejected.push({ path: rel, reason: `文件超过 ${Math.round(MAX_IMPORT_BYTES / 1024 / 1024)} MB` });
      continue;
    }
    total += bytes.length;
    if (total > MAX_IMPORT_TOTAL_BYTES) {
      rejected.push({ path: rel, reason: `本次导入合计超过 ${Math.round(MAX_IMPORT_TOTAL_BYTES / 1024 / 1024)} MB，已停止` });
      break;
    }
    const abs = path.join(rawDir, rel);
    if (!abs.startsWith(rawDir + path.sep)) {
      rejected.push({ path: rel, reason: '路径越界' });
      continue;
    }
    if (await pathExists(abs)) {
      skipped.push({ path: rel, reason: 'raw/ 里已有同名文件（不覆盖）' });
      continue;
    }
    await ensureDir(path.dirname(abs));
    await fs.writeFile(abs, bytes);
    copied.push({ path: rel, size: bytes.length });
  }

  return { copied, skipped, rejected, rawDir };
}

/**
 * @param {unknown} value base64 字符串或 Buffer / Uint8Array
 * @returns {Buffer|null}
 */
function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === 'string') {
    const text = value.replace(/^data:[^,]*,/, '').trim();
    if (text === '') return Buffer.alloc(0);
    try {
      return Buffer.from(text, 'base64');
    } catch {
      return null;
    }
  }
  return null;
}
