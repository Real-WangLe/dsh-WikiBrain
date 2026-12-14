// config.js 单元测试：默认值、校验、知识库发现、resolveKb（约定 §5.17）。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';

import {
  DEFAULT_CONFIG,
  listKnowledgeBases,
  listKnowledgeBasesSync,
  resolveConfig,
  resolveKb,
} from '../lib/host/config.js';

const REPO = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.join(REPO, 'test', 'fixtures', 'kb-mini');
const TMP_ROOT = path.join(REPO, '.tmp-test');
const tmpDirs = [];

after(async () => {
  for (const dir of tmpDirs) await fs.rm(dir, { recursive: true, force: true });
});

async function makeTmpDir(prefix = 'I1b-config-') {
  await fs.mkdir(TMP_ROOT, { recursive: true });
  const dir = await fs.mkdtemp(path.join(TMP_ROOT, prefix));
  tmpDirs.push(dir);
  return dir;
}

/** @param {string} code @param {() => any} fn */
function assertThrowsCode(code, fn) {
  let thrown = null;
  try {
    fn();
  } catch (err) {
    thrown = err;
  }
  assert.ok(thrown, `预期抛出 ${code}`);
  assert.equal(thrown.code, code);
}

test('DEFAULT_CONFIG 是约定 §5.17 的默认值', () => {
  assert.deepEqual({ ...DEFAULT_CONFIG }, {
    root: null,
    kb: null,
    askMaxTokens: 3200,
    // null = 不设插件上限，由 DSH 的模型配置决定（写入/规划不再固定 6000）
    ingestMaxTokens: null,
    askTimeoutMs: 120000,
    ingestTimeoutMs: 300000,
    concurrency: 3,
    git: false,
    searchLimit: 8,
    layout: 'incremental',
    watchVerifyMs: 5000,
    seedExample: true,
    seedKb: 'LLM通用知识库',
    seedDir: null,
  });
  assert.ok(Object.isFrozen(DEFAULT_CONFIG));
});

test('resolveConfig 填默认值并返回绝对 root', () => {
  const config = resolveConfig({ root: '/tmp/somewhere' });
  assert.equal(config.root, '/tmp/somewhere');
  assert.equal(config.kb, null);
  assert.equal(config.askMaxTokens, 3200);
  assert.equal(config.ingestMaxTokens, null);
  assert.equal(config.askTimeoutMs, 120000);
  assert.equal(config.ingestTimeoutMs, 300000);
  assert.equal(config.concurrency, 3);
  assert.equal(config.git, false);
  assert.equal(config.searchLimit, 8);
  assert.equal(config.layout, 'incremental');
  assert.equal(config.watchVerifyMs, 5000);
  assert.equal(config.seedExample, true);
  assert.equal(config.seedKb, 'LLM通用知识库');
  assert.equal(config.seedDir, null);
});

test('resolveConfig 把相对 root 解析成绝对路径', () => {
  const config = resolveConfig({ root: './examples' });
  assert.equal(config.root, path.resolve('./examples'));
  assert.ok(path.isAbsolute(config.root));
});

test('resolveConfig 覆盖数值项，且忽略未知键', () => {
  const config = resolveConfig({
    root: '/kb',
    askMaxTokens: 900,
    ingestMaxTokens: 3000,
    askTimeoutMs: 5000,
    ingestTimeoutMs: 9000,
    concurrency: 5,
    searchLimit: 12,
    watchVerifyMs: 2000,
    unknownKey: 'ignored',
  });
  assert.equal(config.askMaxTokens, 900);
  assert.equal(config.ingestMaxTokens, 3000);
  assert.equal(config.askTimeoutMs, 5000);
  assert.equal(config.ingestTimeoutMs, 9000);
  assert.equal(config.concurrency, 5);
  assert.equal(config.searchLimit, 12);
  assert.equal(config.watchVerifyMs, 2000);
  assert.equal(Object.hasOwn(config, 'unknownKey'), false);
});

test('resolveConfig：root 缺失 / 空串 / 非对象 → CONFIG_INVALID', () => {
  for (const raw of [undefined, {}, { root: '' }, { root: '   ' }, { root: 123 }, null, [], 'x']) {
    assertThrowsCode('CONFIG_INVALID', () => resolveConfig(raw));
  }
});

test('resolveConfig：数值项必须为正数，整数项不接受小数', () => {
  for (const key of ['askMaxTokens', 'ingestMaxTokens', 'askTimeoutMs', 'ingestTimeoutMs', 'concurrency', 'searchLimit', 'watchVerifyMs']) {
    for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '10', {}]) {
      assertThrowsCode('CONFIG_INVALID', () => resolveConfig({ root: '/kb', [key]: value }));
    }
  }
  assertThrowsCode('CONFIG_INVALID', () => resolveConfig({ root: '/kb', concurrency: 1.5 }));
  assertThrowsCode('CONFIG_INVALID', () => resolveConfig({ root: '/kb', askMaxTokens: 1.5 }));
});

test('ingestMaxTokens 默认不设上限；显式正数仍生效，非法值仍拒绝', () => {
  assert.equal(resolveConfig({ root: '/kb' }).ingestMaxTokens, null);
  assert.equal(resolveConfig({ root: '/kb', ingestMaxTokens: 8000 }).ingestMaxTokens, 8000);
  assert.equal(resolveConfig({ root: '/kb', ingestMaxTokens: null }).ingestMaxTokens, null);
  assertThrowsCode('CONFIG_INVALID', () => resolveConfig({ root: '/kb', ingestMaxTokens: 0 }));
  assertThrowsCode('CONFIG_INVALID', () => resolveConfig({ root: '/kb', ingestMaxTokens: 1.5 }));
});

test('resolveConfig：layout 只允许 incremental / full', () => {
  assert.equal(resolveConfig({ root: '/kb', layout: 'full' }).layout, 'full');
  assert.equal(resolveConfig({ root: '/kb', layout: 'incremental' }).layout, 'incremental');
  assertThrowsCode('CONFIG_INVALID', () => resolveConfig({ root: '/kb', layout: 'random' }));
  // null / undefined 视为未设置 → 用默认值
  assert.equal(resolveConfig({ root: '/kb', layout: null }).layout, 'incremental');
});

test('resolveConfig：git 必须是布尔值，kb 规范化', () => {
  assert.equal(resolveConfig({ root: '/kb', git: true }).git, true);
  assertThrowsCode('CONFIG_INVALID', () => resolveConfig({ root: '/kb', git: 'yes' }));
  assert.equal(resolveConfig({ root: '/kb', kb: '  示例库 ' }).kb, '示例库');
  assert.equal(resolveConfig({ root: '/kb', kb: '  ' }).kb, null);
  assertThrowsCode('CONFIG_INVALID', () => resolveConfig({ root: '/kb', kb: 7 }));
});

test('listKnowledgeBasesSync：只认含 index.md 的子目录，title 取 frontmatter', async () => {
  const root = await makeTmpDir();
  await fs.cp(FIXTURE, path.join(root, 'kb-mini'), { recursive: true });
  await fs.mkdir(path.join(root, 'no-index'));
  await fs.writeFile(path.join(root, 'no-index', 'README.md'), '# x\n');
  await fs.writeFile(path.join(root, 'loose.md'), '# y\n');
  await fs.mkdir(path.join(root, '.hidden-kb'));
  await fs.writeFile(path.join(root, '.hidden-kb', 'index.md'), '---\ntitle: 隐藏\n---\n');
  // frontmatter 没有 title → 用目录名
  await fs.mkdir(path.join(root, 'untitled'));
  await fs.writeFile(path.join(root, 'untitled', 'index.md'), '---\nokf_version: "0.3"\n---\n');

  const list = listKnowledgeBasesSync(root);
  assert.deepEqual(list.map((item) => item.name), ['kb-mini', 'untitled']);
  const mini = list.find((item) => item.name === 'kb-mini');
  assert.equal(mini.title, 'kb-mini 测试知识库');
  assert.equal(mini.path, path.join(root, 'kb-mini'));
  assert.equal(mini.hasIndex, true);
  assert.equal(list.find((item) => item.name === 'untitled').title, 'untitled');

  const asyncList = await listKnowledgeBases(root);
  assert.deepEqual(asyncList, list);
});

test('listKnowledgeBases(Sync)：root 不存在 / 空串 → 空数组', async () => {
  assert.deepEqual(listKnowledgeBasesSync(path.join(TMP_ROOT, 'definitely-missing-root')), []);
  assert.deepEqual(listKnowledgeBasesSync(''), []);
  assert.deepEqual(await listKnowledgeBases(path.join(TMP_ROOT, 'definitely-missing-root')), []);
  assert.deepEqual(await listKnowledgeBases(''), []);
});

test('resolveKb：省略 name / 找不到 → 第一个；空列表 → KB_NOT_FOUND', () => {
  const list = [{ name: 'a' }, { name: 'b' }];
  assert.equal(resolveKb(list, undefined).name, 'a');
  assert.equal(resolveKb(list, '').name, 'a');
  assert.equal(resolveKb(list, 'b').name, 'b');
  assert.equal(resolveKb(list, 'missing').name, 'a');
  assertThrowsCode('KB_NOT_FOUND', () => resolveKb([], 'a'));
  assertThrowsCode('KB_NOT_FOUND', () => resolveKb(null));
});

test('bundle patch 不把 ingestMaxTokens 固定成 6000（null/缺省 = 跟随 DSH 模型）', async () => {
  const text = await fs.readFile(path.join(REPO, 'cordis.patch.yml'), 'utf8');
  // 文件里的 root 用了 !!js 表达式；测试只关心 config 的普通标量。
  const jsTag = { tag: 'tag:yaml.org,2002:js', resolve: (source) => source };
  const doc = YAML.parse(text, { customTags: [jsTag] });
  const row = doc
    .flatMap((item) => (Array.isArray(item?.insert) ? item.insert : []))
    .find((item) => item?.id === 'wiki-brain');
  assert.ok(row, 'bundle patch 应包含 wiki-brain 插入项');
  const value = row.config?.ingestMaxTokens;
  assert.ok(
    value === null || value === undefined,
    `bundle patch 仍给 ingestMaxTokens 固定了 ${value}，会覆盖插件默认值并卡死大页输出`,
  );
});

test('示例库播种配置：可关闭、可改库名与资产目录、非法值拒绝', () => {
  const off = resolveConfig({ root: '/kb', seedExample: false });
  assert.equal(off.seedExample, false);
  // 不写 = 默认开
  assert.equal(resolveConfig({ root: '/kb' }).seedExample, true);

  const custom = resolveConfig({ root: '/kb', seedKb: '示例库', seedDir: './assets/x' });
  assert.equal(custom.seedKb, '示例库');
  assert.equal(custom.seedDir, path.resolve('./assets/x'));

  assertThrowsCode('CONFIG_INVALID', () => resolveConfig({ root: '/kb', seedExample: 'yes' }));
  assertThrowsCode('CONFIG_INVALID', () => resolveConfig({ root: '/kb', seedKb: 123 }));
  assertThrowsCode('CONFIG_INVALID', () => resolveConfig({ root: '/kb', seedDir: 123 }));
});
