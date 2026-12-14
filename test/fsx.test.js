// fsx.js 单元测试：路径安全、原子写、递归列举。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile, symlink, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ensureDir,
  listFilesRecursive,
  pathExists,
  readTextFile,
  removeFileIfExists,
  resolveInRoot,
  toPosix,
  writeFileAtomic
} from '../lib/host/fsx.js';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** @param {import('node:test').TestContext} t @param {string} label */
async function makeTmpDir(t, label) {
  const base = join(repo, '.tmp-test');
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, `${label}-`));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

/** @param {unknown} fn @param {string} code */
function assertCode(fn, code) {
  assert.throws(fn, (err) => err instanceof Error && err.code === code);
}

test('toPosix：反斜杠 → 正斜杠，非字符串安全', () => {
  assert.equal(toPosix('a\\b\\c'), 'a/b/c');
  assert.equal(toPosix('a/b'), 'a/b');
  assert.equal(toPosix(undefined), '');
});

test('resolveInRoot：相对路径解析为绝对路径', async (t) => {
  const root = await makeTmpDir(t, 'A1-fsx');
  assert.equal(resolveInRoot(root, 'concept/kv-cache-full.md'), join(root, 'concept/kv-cache-full.md'));
  assert.equal(resolveInRoot(root, './concept/x.md'), join(root, 'concept/x.md'));
  assert.equal(resolveInRoot(root, 'a\\b.md'), join(root, 'a/b.md'));
  assert.equal(resolveInRoot(root, 'raw/推理说明.md'), join(root, 'raw/推理说明.md'));
});

test('resolveInRoot：拒绝绝对路径、越界、空路径', () => {
  const root = '/tmp/kb';
  for (const bad of ['/etc/passwd', 'C:/windows/x', '../x', 'a/../b', '..', '', '   ', '.']) {
    assertCode(() => resolveInRoot(root, bad), 'WIKI_BAD_PATH');
  }
  assertCode(() => resolveInRoot('', 'a'), 'WIKI_BAD_PATH');
});

test('resolveInRoot：符号链接逃逸被拒绝', async (t) => {
  const root = await makeTmpDir(t, 'A1-fsx');
  const outside = await makeTmpDir(t, 'A1-fsx-outside');
  await writeFile(join(outside, 'secret.md'), 'secret\n', 'utf8');
  await symlink(outside, join(root, 'link'), 'dir');
  await symlink(join(outside, 'secret.md'), join(root, 'secret-link.md'), 'file');

  assertCode(() => resolveInRoot(root, 'link/secret.md'), 'WIKI_BAD_PATH');
  assertCode(() => resolveInRoot(root, 'secret-link.md'), 'WIKI_BAD_PATH');
  // 正常路径仍然可用
  assert.equal(resolveInRoot(root, 'ok/x.md'), join(root, 'ok/x.md'));
});

test('ensureDir：递归创建且幂等', async (t) => {
  const root = await makeTmpDir(t, 'A1-fsx');
  await ensureDir(join(root, 'a/b/c'));
  assert.equal((await stat(join(root, 'a/b/c'))).isDirectory(), true);
  await ensureDir(join(root, 'a/b/c')); // 不抛错
});

test('writeFileAtomic：写入、覆盖、自动建目录、不留下临时文件', async (t) => {
  const root = await makeTmpDir(t, 'A1-fsx');
  const target = join(root, 'nested/dir/page.md');
  await writeFileAtomic(target, '第一版\n');
  assert.equal(await readFile(target, 'utf8'), '第一版\n');
  await writeFileAtomic(target, '第二版\n末尾无额外换行');
  assert.equal(await readFile(target, 'utf8'), '第二版\n末尾无额外换行');
  assert.deepEqual(await readdir(join(root, 'nested/dir')), ['page.md']);
});

test('writeFileAtomic：失败时清理临时文件', async (t) => {
  const root = await makeTmpDir(t, 'A1-fsx');
  const dirAsTarget = join(root, 'd');
  await mkdir(dirAsTarget);
  await assert.rejects(() => writeFileAtomic(dirAsTarget, 'x'));
  const leftovers = (await readdir(root)).filter((name) => name.endsWith('.tmp'));
  assert.deepEqual(leftovers, []);
});

test('readTextFile / pathExists / removeFileIfExists', async (t) => {
  const root = await makeTmpDir(t, 'A1-fsx');
  const file = join(root, 'a.md');
  assert.equal(await pathExists(file), false);
  await writeFileAtomic(file, '内容\n');
  assert.equal(await readTextFile(file), '内容\n');
  assert.equal(await pathExists(file), true);
  await removeFileIfExists(file);
  assert.equal(await pathExists(file), false);
  await removeFileIfExists(file); // 不抛错
  await assert.rejects(() => readTextFile(file), (err) => err.code === 'ENOENT');
});

test('listFilesRecursive：嵌套、POSIX 路径、按字典序、忽略目录', async (t) => {
  const root = await makeTmpDir(t, 'A1-fsx');
  await ensureDir(join(root, 'concept'));
  await ensureDir(join(root, 'raw/deep'));
  await ensureDir(join(root, '.wiki-brain/history'));
  await ensureDir(join(root, 'node_modules/x'));
  await writeFile(join(root, 'index.md'), '');
  await writeFile(join(root, 'concept/b.md'), '');
  await writeFile(join(root, 'concept/a.md'), '');
  await writeFile(join(root, 'raw/deep/c.txt'), '');
  await writeFile(join(root, '.wiki-brain/history/h.md'), '');
  await writeFile(join(root, 'node_modules/x/p.js'), '');

  const files = await listFilesRecursive(root, { ignore: ['.wiki-brain', 'node_modules'] });
  assert.deepEqual(files, ['concept/a.md', 'concept/b.md', 'index.md', 'raw/deep/c.txt']);
  assert.deepEqual(await listFilesRecursive(root, { ignore: ['.wiki-brain', 'node_modules'] }), files);
  assert.ok(files.every((p) => !p.includes('\\')));
  // 不忽略时也能列到点开头目录
  assert.ok((await listFilesRecursive(root)).some((p) => p.startsWith('.wiki-brain/')));
  // 不存在的目录 → 空数组
  assert.deepEqual(await listFilesRecursive(join(root, 'nope')), []);
});
