// 首次安装时播种「示例知识库」：把随包发布的 assets/<kb>/ 复制到知识库根目录。
//
// 设计取舍：
// 1. **装完即用**：用户安装插件后不需要自己找资料、导入、预览、写入，直接就有可跳转、可问答的库；
// 2. **只播一次**：在 root 下写 `.wiki-brain/seed.json` 记录「播过哪些库」。用户主动删掉示例库后
//    不会被下次启动重新塞回来（想恢复就删掉这条记录或改配置）；
// 3. **绝不覆盖**：目标目录已存在（哪怕是自己重建的同名库）一律跳过，用户的改动优先；
// 4. **派生数据不带**：assets 里只有 index/AGENTS/log、页面与 raw 资料；graph.json / search.sqlite /
//    history 等由加载时的 reindex 重建，避免带着旧机器路径与旧布局版本；
// 5. **同步实现**：插件的装配阶段是同步的，这里用 `fs.cpSync`，失败只记日志、不影响插件启动。
import fs from 'node:fs';
import path from 'node:path';

/** 示例库资产目录名（插件包内 `assets/<SEED_DIR_NAME>/`）。 */
export const SEED_ASSET_DIR = 'llm-kb';
/** 播种记录文件（放在知识库根目录下，隐藏目录不会被当成知识库）。 */
const SEED_STATE_REL = path.join('.wiki-brain', 'seed.json');
/** 资产里应保留的目录（页面 + 资料）；其余（派生数据）一律不复制。 */
const CONTENT_DIRS = ['source', 'entity', 'concept', 'procedure', 'case', 'overview', 'raw'];
/** 单文件保留的元数据文件（清单用于「已编译」标记；其它 .wiki-brain 文件都要重建）。 */
const CONTENT_FILES = ['index.md', 'AGENTS.md', 'log.md'];

const NOOP_LOGGER = { info() {}, warn() {}, error() {} };

/** @param {unknown} logger */
function normalizeLogger(logger) {
  if (!logger || typeof logger !== 'object') return NOOP_LOGGER;
  const noop = () => {};
  return {
    info: typeof logger.info === 'function' ? logger.info.bind(logger) : noop,
    warn: typeof logger.warn === 'function' ? logger.warn.bind(logger) : noop,
    error: typeof logger.error === 'function' ? logger.error.bind(logger) : noop,
  };
}

/** @param {string} file */
function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 已播种记录：`{ version, seeded: [{ name, at }] }`；读不到 → null。
 * @param {string} rootAbs
 */
export function readSeedState(rootAbs) {
  const raw = readJsonSafe(path.join(rootAbs, SEED_STATE_REL));
  if (!raw || typeof raw !== 'object') return null;
  const seeded = Array.isArray(raw.seeded) ? raw.seeded.filter((item) => item && typeof item.name === 'string') : [];
  return { version: Number(raw.version) || 0, seeded };
}

/** @param {string} rootAbs @param {{version:number, seeded:object[]}} state */
function writeSeedState(rootAbs, state) {
  fs.mkdirSync(path.join(rootAbs, '.wiki-brain'), { recursive: true });
  fs.writeFileSync(path.join(rootAbs, SEED_STATE_REL), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

/** 目标目录看起来像不像一个知识库（有 index.md 即认为有人用过，绝不覆盖）。 */
function looksLikeKb(dirAbs) {
  try {
    return fs.statSync(path.join(dirAbs, 'index.md')).isFile();
  } catch {
    return false;
  }
}

/**
 * 把资产目录里的「内容」复制到 `targetDir`（只复制页面/资料/三份元文件）。
 * @param {string} srcDir
 * @param {string} targetDir
 */
function copyContent(srcDir, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  fs.mkdirSync(path.join(targetDir, 'raw'), { recursive: true });
  for (const name of CONTENT_DIRS) {
    const from = path.join(srcDir, name);
    if (!fs.existsSync(from)) continue;
    fs.cpSync(from, path.join(targetDir, name), { recursive: true });
  }
  for (const name of CONTENT_FILES) {
    const from = path.join(srcDir, name);
    if (!fs.existsSync(from)) continue;
    fs.copyFileSync(from, path.join(targetDir, name));
  }
  // 清单：有就带上（否则所有资料会显示「未编译」）；其它派生数据不要。
  const manifest = path.join(srcDir, '.wiki-brain', 'manifest.json');
  if (fs.existsSync(manifest)) {
    fs.mkdirSync(path.join(targetDir, '.wiki-brain'), { recursive: true });
    fs.copyFileSync(manifest, path.join(targetDir, '.wiki-brain', 'manifest.json'));
  }
}

/**
 * 首次安装播种示例知识库（同步；插件装配阶段调用）。
 *
 * @param {object} options
 * @param {string} options.root 知识库根目录（配置里的 `root`）
 * @param {string} [options.name] 目标库名（默认 `LLM通用知识库`）
 * @param {string} [options.assetsDir] 资产目录（默认 `<package>/assets/llm-kb`）
 * @param {boolean} [options.enabled] false = 不播种（配置 `seedExample: false`）
 * @param {unknown} [options.logger]
 * @returns {{ seeded:boolean, reason:string, name?:string, path?:string }}
 */
export function seedExampleKb({ root, name = 'LLM通用知识库', assetsDir, enabled = true, logger } = {}) {
  const log = normalizeLogger(logger);
  const rootText = typeof root === 'string' ? root.trim() : '';
  if (!rootText) return { seeded: false, reason: 'no-root' };
  if (!enabled) return { seeded: false, reason: 'disabled' };

  const rootAbs = path.resolve(rootText);
  const kbName = typeof name === 'string' ? name.trim() : '';
  if (!kbName || kbName.startsWith('.') || kbName.includes('/') || kbName.includes('\\')) {
    log.warn(`示例库名不合法，跳过播种：${kbName || '(空)'}`);
    return { seeded: false, reason: 'bad-name' };
  }
  const srcDir = path.resolve(String(assetsDir || ''));
  if (!assetsDir || !fs.existsSync(path.join(srcDir, 'index.md'))) {
    log.info(`未随包发布示例库资产（${srcDir || '未配置'}），跳过播种`);
    return { seeded: false, reason: 'no-assets' };
  }

  const target = path.join(rootAbs, kbName);
  // 用户删过示例库 → 尊重用户的删除，不再塞回来（记录见 seed.json）。
  const state = readSeedState(rootAbs) ?? { version: 0, seeded: [] };
  if (state.seeded.some((item) => item.name === kbName)) {
    return { seeded: false, reason: 'already-seeded' };
  }
  // 同名库已存在（用户自己建的 / 上次安装留下的）→ 跳过，绝不覆盖。
  if (looksLikeKb(target)) {
    log.info(`知识库「${kbName}」已存在，跳过示例库播种`);
    writeSeedState(rootAbs, {
      version: state.version,
      seeded: [...state.seeded, { name: kbName, at: new Date().toISOString(), skipped: 'exists' }],
    });
    return { seeded: false, reason: 'exists' };
  }

  try {
    copyContent(srcDir, target);
  } catch (err) {
    // 半成品目录比没有更糟：清掉再报错，下次启动重试。
    try {
      fs.rmSync(target, { recursive: true, force: true });
    } catch {
      /* 清不掉就留着，下次 looksLikeKb 会挡住覆盖 */
    }
    log.warn(`示例库播种失败：${err?.message ?? err}`);
    return { seeded: false, reason: 'copy-failed' };
  }

  writeSeedState(rootAbs, {
    version: state.version,
    seeded: [...state.seeded, { name: kbName, at: new Date().toISOString() }],
  });
  log.info(`已播种示例知识库：${target}（${kbName}；装完即可在侧栏打开并直接问答）`);
  return { seeded: true, reason: 'ok', name: kbName, path: target };
}
