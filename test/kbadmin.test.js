// kbadmin.js 单测：新建知识库、删除知识库（严格确认 + 只动 root 一级目录）、
// 把本机文件导入 raw/（路径安全 / 同名跳过 / 类型白名单）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MAX_IMPORT_BYTES,
  createKnowledgeBase,
  deleteKnowledgeBase,
  importRawFiles,
  isValidKbName,
  normalizeImportPath,
} from '../lib/host/kbadmin.js';
import { listKnowledgeBases } from '../lib/host/config.js';
import { pathExists } from '../lib/host/fsx.js';
import { renderIndex, scanBundle } from '../lib/host/bundle.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const TMP_ROOT = path.join(REPO, '.tmp-test');
await fs.mkdir(TMP_ROOT, { recursive: true });

/** 每个用例一个临时 root；结束删掉自己建的目录。 @param {any} t */
async function makeRoot(t) {
  const dir = await fs.mkdtemp(path.join(TMP_ROOT, 'kbadmin-'));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  return dir;
}

/** @param {string} text */
function b64(text) {
  return Buffer.from(text, 'utf8').toString('base64');
}

// ───────────────────────── 名称 ─────────────────────────

test('知识库名称校验：允许中文与空格，拒绝路径分隔符 / 点开头 / 空 / 过长', () => {
  for (const name of ['示例库', '我的库', 'KB 2026', 'a'.repeat(60)]) {
    assert.equal(isValidKbName(name), true, `应允许：${name}`);
  }
  for (const name of ['', '   ', '.', '..', '.hidden', '../逃逸', 'a/b', 'a\\b', 'x'.repeat(61), 'a\u0000b']) {
    assert.equal(isValidKbName(name), false, `应拒绝：${JSON.stringify(name)}`);
  }
});

// ───────────────────────── 新建知识库 ─────────────────────────

test('新建知识库：生成 index.md + raw/ + AGENTS.md，且能被发现、能扫描、index 已规范化', async (t) => {
  const root = await makeRoot(t);
  const created = await createKnowledgeBase(root, { name: '我的库', title: '我的库' });

  assert.equal(created.name, '我的库');
  assert.equal(created.title, '我的库');
  assert.equal(created.path, path.join(root, '我的库'));
  assert.equal('domains' in created, false, '建库结果不再有主题词表');

  const indexText = await fs.readFile(path.join(created.path, 'index.md'), 'utf8');
  assert.match(indexText, /okf_version: "0.3"/);
  // 主题（领域）退役：新库不写 x-wiki-brain-domains
  assert.doesNotMatch(indexText, /x-wiki-brain-domain/);

  const rawStat = await fs.stat(path.join(created.path, 'raw'));
  assert.equal(rawStat.isDirectory(), true);
  const agents = await fs.stat(path.join(created.path, 'AGENTS.md'));
  assert.equal(agents.isFile(), true);

  const listed = await listKnowledgeBases(root);
  assert.deepEqual(listed.map((item) => item.name), ['我的库']);
  assert.equal(listed[0].hasIndex, true);

  // 刚建好的库：没有页面，但 index.md 与页面清单一致（不会一上来就 index-drift）。
  const bundle = await scanBundle(created.path);
  assert.equal(bundle.pages.length, 0);
  assert.deepEqual(bundle.problems, []);
  assert.equal(await fs.readFile(path.join(created.path, 'index.md'), 'utf8'), renderIndex(bundle));
});

test('新建知识库：名字非法 / 重名 都明确报错且不落盘', async (t) => {
  const root = await makeRoot(t);
  await assert.rejects(() => createKnowledgeBase(root, { name: '../逃逸' }), /名称不合法/);

  await createKnowledgeBase(root, { name: '库' });
  await assert.rejects(
    () => createKnowledgeBase(root, { name: '库' }),
    (err) => /** @type {any} */ (err).code === 'WIKI_EXISTS' && /已存在/.test(err.message),
  );
  // 重名时不能把已存在的库改坏
  const listed = await listKnowledgeBases(root);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].title, '库');
});

test('新建知识库：只需要名称（不再接收主题词表，传了也忽略）', async (t) => {
  const root = await makeRoot(t);
  const created = await createKnowledgeBase(root, { name: '通用知识库' });
  assert.equal(created.name, '通用知识库');

  const indexText = await fs.readFile(path.join(created.path, 'index.md'), 'utf8');
  assert.doesNotMatch(indexText, /x-wiki-brain-domain/);
  assert.match(indexText, /title: 通用知识库/);

  // renderIndex 不崩：刚建好的库正文与渲染结果一致（不会一上来就 index-drift）。
  const bundle = await scanBundle(created.path);
  assert.equal('domains' in bundle.index, false);
  assert.deepEqual(bundle.pages, []);
  assert.equal(await fs.readFile(path.join(created.path, 'index.md'), 'utf8'), renderIndex(bundle));

  // 旧前端若还在传 domains，也只是被忽略，不会写进 index.md。
  const legacy = await createKnowledgeBase(root, { name: '旧参数库', domains: '通用、批处理' });
  assert.equal('domains' in legacy, false);
  assert.doesNotMatch(await fs.readFile(path.join(legacy.path, 'index.md'), 'utf8'), /x-wiki-brain-domain/);
  assert.deepEqual(
    (await listKnowledgeBases(root)).map((item) => item.name).sort(),
    ['通用知识库', '旧参数库'].sort(),
  );
});

test('新建知识库：标题缺省用名称，description 非空（bundle 必填）', async (t) => {
  const root = await makeRoot(t);
  const created = await createKnowledgeBase(root, { name: 'KB2' });
  assert.equal(created.title, 'KB2');
  const bundle = await scanBundle(created.path);
  assert.ok(bundle.index.description.length > 0);
});

// ───────────────────────── 删除知识库（物理删除） ─────────────────────────

test('删除知识库：confirm 必须与库名严格相等（多空格 / 大小写不同 / 空都拒绝，目录不动）', async (t) => {
  const root = await makeRoot(t);
  const kb = await createKnowledgeBase(root, { name: '库A' });

  for (const confirm of ['库a', '库A ', ' 库A', '', '库']) {
    await assert.rejects(
      () => deleteKnowledgeBase(root, '库A', confirm),
      (err) => /** @type {any} */ (err).code === 'BAD_REQUEST' && /不一致/.test(err.message),
      `confirm=${JSON.stringify(confirm)} 应被拒绝`,
    );
  }
  assert.equal(await pathExists(kb.path), true, '拒绝时不能删目录');
  assert.equal((await listKnowledgeBases(root)).length, 1);
});

test('删除知识库：只允许 root 的一级目录；不存在 → NOT_FOUND；root 本身永远删不掉', async (t) => {
  const root = await makeRoot(t);
  await createKnowledgeBase(root, { name: '库A' });

  // 名字层面就越界 / 不合法：isValidKbName 先挡下。
  for (const bad of ['', '.', '..', '../库A', '/tmp', 'a/b', 'a\\b', 'x'.repeat(61)]) {
    await assert.rejects(
      () => deleteKnowledgeBase(root, bad, bad),
      (err) => /** @type {any} */ (err).code === 'BAD_REQUEST',
      `名字 ${JSON.stringify(bad)} 应被拒绝`,
    );
  }

  // 名字合法但只是 root 下不存在的子目录 → NOT_FOUND（不会把 root 当成目标）。
  for (const missing of ['不存在', path.basename(root)]) {
    await assert.rejects(
      () => deleteKnowledgeBase(root, missing, missing),
      (err) => /** @type {any} */ (err).code === 'NOT_FOUND',
      `目标 ${missing} 应报 NOT_FOUND`,
    );
  }
  // root 为空 → 直接拒绝（绝不把进程工作目录当成知识库根）。
  await assert.rejects(
    () => deleteKnowledgeBase('', '库A', '库A'),
    (err) => /** @type {any} */ (err).code === 'BAD_REQUEST' && /根目录/.test(err.message),
  );
  assert.equal(await pathExists(root), true, 'root 本身必须还在');
  assert.equal((await listKnowledgeBases(root)).length, 1);
});

test('删除知识库：符号链接只摘掉链接本身，不顺着删到 root 之外', async (t) => {
  const root = await makeRoot(t);
  const outside = await makeRoot(t);
  await fs.writeFile(path.join(outside, '说点什么.md'), '# 外面');

  const link = path.join(root, '外链库');
  await fs.symlink(outside, link);
  await deleteKnowledgeBase(root, '外链库', '外链库');

  assert.equal(await pathExists(link), false, '链接应被移除');
  assert.equal(await pathExists(path.join(outside, '说点什么.md')), true, '链接目标不能被删');
});

test('删除知识库：物理删除整个目录（raw/ 与页面一起没了），返回 name/path，其它库不受影响', async (t) => {
  const root = await makeRoot(t);
  const doomed = await createKnowledgeBase(root, { name: '待删库' });
  const kept = await createKnowledgeBase(root, { name: '保留库' });
  await fs.writeFile(path.join(doomed.path, 'raw', 'a.md'), '# A');
  await fs.mkdir(path.join(doomed.path, 'concept'), { recursive: true });
  await fs.writeFile(path.join(doomed.path, 'concept', 'p.md'), '---\ntitle: 页\n---\n# 页\n');

  const result = await deleteKnowledgeBase(root, '待删库', '待删库');
  assert.deepEqual(result, { name: '待删库', path: path.join(root, '待删库') });
  assert.equal(await pathExists(doomed.path), false);
  assert.equal(await pathExists(path.join(doomed.path, 'raw', 'a.md')), false);
  assert.equal(await pathExists(kept.path), true);
  assert.equal(await pathExists(path.join(kept.path, 'index.md')), true);
  assert.deepEqual((await listKnowledgeBases(root)).map((item) => item.name), ['保留库']);

  // 再删一次：目录已经不在了 → NOT_FOUND（不静默成功）。
  await assert.rejects(
    () => deleteKnowledgeBase(root, '待删库', '待删库'),
    (err) => /** @type {any} */ (err).code === 'NOT_FOUND',
  );
  assert.equal(await pathExists(root), true);
});

// ───────────────────────── 导入 raw ─────────────────────────

test('导入路径规整：保留子目录，拒绝 . / .. / 控制字符 / 过深', () => {
  assert.equal(normalizeImportPath('', 'a.md'), 'a.md');
  assert.equal(normalizeImportPath('2026/07', 'a.md'), '2026/07/a.md');
  assert.equal(normalizeImportPath('2026\\07', 'a.md'), '2026/07/a.md');
  assert.throws(() => normalizeImportPath('../x', 'a.md'), /不能包含 \. 或 \.\./);
  assert.throws(() => normalizeImportPath('a', '../../b.md'), /不能包含 \. 或 \.\./);
  assert.throws(() => normalizeImportPath('', 'a\u0000b.md'), /控制字符/);
  assert.throws(() => normalizeImportPath('a/b/c/d/e/f', 'g.md'), /层级太深/);
});

test('导入 raw：复制成功、同名跳过、不支持类型与越界被拒', async (t) => {
  const root = await makeRoot(t);
  const kb = await createKnowledgeBase(root, { name: '库' });
  const report = await importRawFiles(kb.path, [
    { name: 'a.md', content: b64('# A\n\n内容') },
    { name: 'a.md', content: b64('重复') },
    { dir: '2026/07', name: 'b.txt', content: b64('子目录') },
    { name: 'c.exe', content: b64('不支持') },
    { name: 'd.png', content: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64') },
    { dir: '../逃逸', name: 'e.md', content: b64('越界') },
    { name: 'empty.md', content: '' },
  ]);

  assert.deepEqual(report.copied.map((item) => item.path), ['a.md', '2026/07/b.txt', 'd.png']);
  assert.deepEqual(report.skipped.map((item) => item.path), ['a.md']);
  assert.equal(report.rejected.length, 3, JSON.stringify(report.rejected));
  assert.match(report.rejected[0].reason, /不支持/);
  assert.match(report.rejected[1].reason, /路径/);
  assert.match(report.rejected[2].reason, /空/);

  assert.equal(await fs.readFile(path.join(kb.path, 'raw', 'a.md'), 'utf8'), '# A\n\n内容');
  assert.equal(await fs.readFile(path.join(kb.path, 'raw', '2026', '07', 'b.txt'), 'utf8'), '子目录');
  // 同名不覆盖：内容仍是第一份
  assert.equal(await fs.readFile(path.join(kb.path, 'raw', 'a.md'), 'utf8'), '# A\n\n内容');
});

test('导入 raw：raw/ 不存在时自动建；超过单文件上限被拒', async (t) => {
  const root = await makeRoot(t);
  const kb = await createKnowledgeBase(root, { name: '库' });
  await fs.rm(path.join(kb.path, 'raw'), { recursive: true, force: true });

  const tiny = await importRawFiles(kb.path, [{ name: 'x.md', content: b64('内容') }]);
  assert.deepEqual(tiny.copied.map((item) => item.path), ['x.md']);

  const huge = Buffer.alloc(MAX_IMPORT_BYTES + 1, 0x41).toString('base64');
  const report = await importRawFiles(kb.path, [{ name: 'huge.txt', content: huge }]);
  assert.equal(report.copied.length, 0);
  assert.match(report.rejected[0].reason, /超过/);
});

test('导入 raw：base64 内容可以是 data URL 前缀，也可以直接给 Buffer', async (t) => {
  const root = await makeRoot(t);
  const kb = await createKnowledgeBase(root, { name: '库' });
  const report = await importRawFiles(kb.path, [
    { name: 'dataurl.md', content: `data:text/markdown;base64,${b64('# D')}` },
    { name: 'buffer.md', content: Buffer.from('# B', 'utf8') },
  ]);
  assert.deepEqual(report.copied.map((item) => item.path), ['dataurl.md', 'buffer.md']);
  assert.equal(await fs.readFile(path.join(kb.path, 'raw', 'dataurl.md'), 'utf8'), '# D');
  assert.equal(await fs.readFile(path.join(kb.path, 'raw', 'buffer.md'), 'utf8'), '# B');
});
