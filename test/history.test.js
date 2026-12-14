/**
 * `lib/host/history.js` 的单元测试（约定 §5.5）。
 *
 * 临时知识库建在仓库内 `.tmp-test/`（约定 §2），只清理本文件创建的 mkdtemp 子目录。
 * 时间通过 `now` 注入，保证 `at` 可预测、同毫秒冲突可复现。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, sep } from 'node:path';

import { createHistory } from '../lib/host/history.js';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const TMP_BASE = join(REPO_ROOT, '.tmp-test');

/** @type {string} */
let sandbox;
/** @type {string} */
let kbRoot;

const AT_RE = /^\d{8}T\d{6}\d{3}Z(?:-\d+)?$/;

test.before(async () => {
  await mkdir(TMP_BASE, { recursive: true });
  sandbox = await mkdtemp(join(TMP_BASE, 'a1b-history-'));
  kbRoot = join(sandbox, 'kb');
  await mkdir(kbRoot, { recursive: true });
});

test.after(async () => {
  // 只删自己 mkdtemp 出来的子目录
  if (sandbox && sandbox.startsWith(TMP_BASE + sep) && sandbox !== TMP_BASE) {
    await rm(sandbox, { recursive: true, force: true });
  }
});

/**
 * 造一个可控时钟 + 历史管理器。
 * @param {number} startMs
 */
function makeHistory(startMs) {
  const clock = { ms: startMs };
  const history = createHistory({
    root: kbRoot,
    now: () => new Date(clock.ms),
    logger: { info() {}, warn() {}, error() {} },
  });
  return { history, clock };
}

/**
 * @param {string} id
 * @param {string} text
 */
async function writePage(id, text) {
  const abs = join(kbRoot, ...id.split('/')) + '.md';
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, text);
  return abs;
}

/**
 * @param {string} id
 */
async function pageAbs(id) {
  return join(kbRoot, ...id.split('/')) + '.md';
}

/**
 * @param {() => Promise<unknown>} fn
 * @param {string} code
 */
async function rejectsWithCode(fn, code) {
  let caught = null;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, `期望抛 ${code}，但没有抛错`);
  assert.equal(caught.code, code, `期望 ${code}，实际 ${caught.code}：${caught.message}`);
}

test('snapshot → 修改 → snapshot → list/read/writeBack 全链路', async () => {
  const id = 'concept/link-a';
  const { history, clock } = makeHistory(Date.UTC(2026, 11, 9, 4, 0, 0, 123));

  await writePage(id, 'v1 正文\n');
  const first = await history.snapshot(id);
  assert.match(first.at, AT_RE);
  assert.equal(first.path, `.wiki-brain/history/concept/link-a/${first.at}.md`);
  assert.equal((await stat(join(kbRoot, ...first.path.split('/')))).isFile(), true);

  clock.ms += 60_000;
  await writePage(id, 'v2 正文\n');
  const second = await history.snapshot(id);
  assert.equal(second.path, `.wiki-brain/history/concept/link-a/${second.at}.md`);
  assert.ok(second.at > first.at, 'at 应按字典序递增');

  const versions = await history.list(id);
  assert.equal(versions.length, 2);
  assert.deepEqual(
    versions.map((v) => v.at),
    [first.at, second.at],
  );
  assert.equal(versions[0].current, false);
  assert.equal(versions[1].current, true);
  assert.equal(versions[0].size, Buffer.byteLength('v1 正文\n'));
  assert.equal(versions[1].size, Buffer.byteLength('v2 正文\n'));

  assert.equal(await history.read(id, first.at), 'v1 正文\n');
  assert.equal(await history.read(id, second.at), 'v2 正文\n');

  const written = await history.writeBack(id, first.at);
  assert.equal(written.path, 'concept/link-a.md');
  assert.equal(await readFile(await pageAbs(id), 'utf8'), 'v1 正文\n');

  // 写回后 current 标记跟着变
  const afterRollback = await history.list(id);
  assert.equal(afterRollback[0].current, true);
  assert.equal(afterRollback[1].current, false);
});

test('trash / listTrash / restore 全链路（省略 at 取最近一次）', async () => {
  const id = 'case/incident-2026-0001';
  const { history, clock } = makeHistory(Date.UTC(2026, 11, 9, 5, 0, 0, 0));

  await writePage(id, '案例正文 v1\n');
  const trashed = await history.trash(id);
  assert.match(trashed.at, AT_RE);
  assert.equal(trashed.path, `.wiki-brain/trash/${trashed.at}/case/incident-2026-0001.md`);
  await assert.rejects(stat(await pageAbs(id)), (err) => err.code === 'ENOENT');

  let trashList = await history.listTrash();
  assert.deepEqual(trashList, [{ id, at: trashed.at }]);

  const restored = await history.restore(id);
  assert.equal(restored.path, 'case/incident-2026-0001.md');
  assert.equal(await readFile(await pageAbs(id), 'utf8'), '案例正文 v1\n');
  // 回收站目录已清空
  assert.deepEqual(await history.listTrash(), []);

  // 再来一次：内容不同，验证“最近一次”语义
  clock.ms += 1000;
  await writePage(id, '案例正文 v2\n');
  const second = await history.trash(id);

  clock.ms += 1000;
  await writePage(id, '案例正文 v3\n');
  const third = await history.trash(id);

  trashList = await history.listTrash();
  assert.deepEqual(
    trashList.map((entry) => entry.at),
    [second.at, third.at],
  );

  // 显式 at 恢复旧的那份
  assert.equal((await history.restore(id, second.at)).path, 'case/incident-2026-0001.md');
  assert.equal(await readFile(await pageAbs(id), 'utf8'), '案例正文 v2\n');

  // 省略 at 恢复最近一次
  await assert.rejects(
    history.restore(id),
    (err) => err.code === 'WIKI_EXISTS',
    '目标已存在时应先报 WIKI_EXISTS',
  );
  await rm(await pageAbs(id));
  assert.equal((await history.restore(id)).path, 'case/incident-2026-0001.md');
  assert.equal(await readFile(await pageAbs(id), 'utf8'), '案例正文 v3\n');
  assert.deepEqual(await history.listTrash(), []);
});

test('同一毫秒多次 snapshot：at 唯一、可排序（12 次也不乱）', async () => {
  const id = 'concept/same-ms';
  const startMs = Date.UTC(2026, 11, 9, 6, 7, 8, 901);
  const { history } = makeHistory(startMs);

  await writePage(id, '同一毫秒\n');
  /** @type {string[]} */
  const ats = [];
  for (let i = 0; i < 12; i += 1) {
    ats.push((await history.snapshot(id)).at);
  }

  assert.equal(new Set(ats).size, 12, 'at 必须唯一');
  assert.match(ats[0], /^\d{8}T\d{6}\d{3}Z$/);
  assert.equal(ats[1], `${ats[0]}-1`);
  assert.equal(ats[2], `${ats[0]}-2`);

  // 字典序排序 = 分配顺序（超过 9 次后基础毫秒 +1，仍保持字典序）
  assert.deepEqual([...ats].sort(), ats);
  // list 返回的也是同一顺序
  assert.deepEqual(
    (await history.list(id)).map((v) => v.at),
    ats,
  );
});

test('list 按时间升序：跨秒边界、毫秒非零也正确（不按字符串前缀猜）', async () => {
  const id = 'concept/ordering';
  const { history, clock } = makeHistory(Date.UTC(2026, 11, 9, 6, 7, 8, 950));
  await writePage(id, '早\n');
  const earlier = await history.snapshot(id);

  clock.ms = Date.UTC(2026, 11, 9, 6, 7, 9, 50); // 晚 100ms，但毫秒数字更小
  await writePage(id, '晚\n');
  const later = await history.snapshot(id);

  assert.equal(earlier.at, '20261209T060708950Z');
  assert.equal(later.at, '20261209T060709050Z');
  assert.deepEqual(
    (await history.list(id)).map((v) => v.at),
    [earlier.at, later.at],
  );
});

test('snapshot 整份复制字节（BOM / CRLF / 行尾空白都不改）', async () => {
  const id = 'source/raw-manual';
  const { history } = makeHistory(Date.UTC(2026, 11, 9, 7, 0, 0, 0));
  const content = '\uFEFF# 说明\r\n\r\n第一行  \r\n最后一行';
  await writePage(id, content);

  const { at } = await history.snapshot(id);
  const raw = await readFile(join(kbRoot, '.wiki-brain', 'history', 'source', 'raw-manual', `${at}.md`));
  assert.deepEqual(raw, Buffer.from(content, 'utf8'));
  assert.equal(await history.read(id, at), content);

  // writeBack 也按字节还原
  await writePage(id, '别的\n');
  await history.writeBack(id, at);
  assert.deepEqual(await readFile(await pageAbs(id)), Buffer.from(content, 'utf8'));
});

test('id 里的 / 变成历史子目录；list 对未知 id 返回空数组', async () => {
  const { history } = makeHistory(Date.UTC(2026, 11, 9, 8, 0, 0, 0));
  await writePage('procedure/sop-latency', '步骤\n');
  const { at, path } = await history.snapshot('procedure/sop-latency');
  assert.equal(path, `.wiki-brain/history/procedure/sop-latency/${at}.md`);
  assert.equal((await stat(join(kbRoot, '.wiki-brain', 'history', 'procedure', 'sop-latency', `${at}.md`))).isFile(), true);
  assert.deepEqual(await history.list('concept/never-existed'), []);
});

test('错误码：非法 ID 一律 WIKI_BAD_PATH', async () => {
  const { history } = makeHistory(Date.UTC(2026, 11, 9, 9, 0, 0, 0));
  const badIds = [
    '/etc/passwd',
    '../escape',
    'concept/../escape',
    'concept//double',
    '',
    'Concept/Upper',
    'concept/with space',
    'concept/a_b',
    'concept/a\\b',
    './concept/a',
    'concept/a/',
    '.wiki-brain/history/x',
    `concept/${'a'.repeat(600)}`,
  ];
  for (const bad of badIds) {
    await rejectsWithCode(() => history.snapshot(bad), 'WIKI_BAD_PATH');
    await rejectsWithCode(() => history.list(bad), 'WIKI_BAD_PATH');
    await rejectsWithCode(() => history.read(bad, '20261209T040000000Z'), 'WIKI_BAD_PATH');
    await rejectsWithCode(() => history.trash(bad), 'WIKI_BAD_PATH');
    await rejectsWithCode(() => history.restore(bad), 'WIKI_BAD_PATH');
    await rejectsWithCode(() => history.writeBack(bad, '20261209T040000000Z'), 'WIKI_BAD_PATH');
  }
  await rejectsWithCode(() => history.snapshot(/** @type {any} */ (null)), 'WIKI_BAD_PATH');
  await rejectsWithCode(() => history.snapshot(/** @type {any} */ (42)), 'WIKI_BAD_PATH');
});

test('错误码：缺文件 WIKI_NOT_FOUND、目标已存在 WIKI_EXISTS、非法 at WIKI_BAD_PATH', async () => {
  const { history } = makeHistory(Date.UTC(2026, 11, 9, 10, 0, 0, 0));
  const missing = 'concept/not-here';

  await rejectsWithCode(() => history.snapshot(missing), 'WIKI_NOT_FOUND');
  await rejectsWithCode(() => history.trash(missing), 'WIKI_NOT_FOUND');
  await rejectsWithCode(() => history.read(missing, '20261209T100000000Z'), 'WIKI_NOT_FOUND');
  await rejectsWithCode(() => history.writeBack(missing, '20261209T100000000Z'), 'WIKI_NOT_FOUND');
  await rejectsWithCode(() => history.restore(missing), 'WIKI_NOT_FOUND');
  await rejectsWithCode(() => history.restore(missing, '20261209T100000000Z'), 'WIKI_NOT_FOUND');

  // at 非法（含目录穿越尝试）
  await rejectsWithCode(() => history.read('concept/a', '../../etc/passwd'), 'WIKI_BAD_PATH');
  await rejectsWithCode(() => history.read('concept/a', '2026-12-09'), 'WIKI_BAD_PATH');
  await rejectsWithCode(() => history.writeBack('concept/a', '../x'), 'WIKI_BAD_PATH');
  await rejectsWithCode(() => history.restore('concept/a', 'nope'), 'WIKI_BAD_PATH');

  // 目标已存在
  await writePage('concept/existing', '现在的正文\n');
  await history.snapshot('concept/existing');
  const trashed = await history.trash('concept/existing');
  await writePage('concept/existing', '新的正文\n');
  await rejectsWithCode(() => history.restore('concept/existing', trashed.at), 'WIKI_EXISTS');
  assert.equal(await readFile(await pageAbs('concept/existing'), 'utf8'), '新的正文\n');
});

test('同一 id 的多个历史版本互不干扰；list 只认 at 形状的文件', async () => {
  const id = 'concept/multi';
  const { history, clock } = makeHistory(Date.UTC(2026, 11, 9, 11, 0, 0, 0));
  await writePage(id, 'a\n');
  const a = await history.snapshot(id);
  clock.ms += 10;
  await writePage(id, 'b\n');
  const b = await history.snapshot(id);

  // 放一个不符合 at 格式的文件进去，list 应忽略
  await writeFile(join(kbRoot, '.wiki-brain', 'history', 'concept', 'multi', 'README.md'), 'x');

  const versions = await history.list(id);
  assert.deepEqual(
    versions.map((v) => v.at),
    [a.at, b.at],
  );
  assert.equal(await history.read(id, a.at), 'a\n');
  assert.equal(await history.read(id, b.at), 'b\n');
});

test('createHistory 缺 root 抛 CONFIG_INVALID；默认 now 可用', async () => {
  assert.throws(
    () => createHistory({}),
    (err) => err.code === 'CONFIG_INVALID',
  );
  const history = createHistory({ root: kbRoot });
  await writePage('concept/default-clock', 'x\n');
  const { at } = await history.snapshot('concept/default-clock');
  assert.match(at, AT_RE);
});

test('trash 后 list 仍能读历史（页面当前文件不存在时 current=false）', async () => {
  const id = 'concept/trashed-page';
  const { history } = makeHistory(Date.UTC(2026, 11, 9, 12, 0, 0, 0));
  await writePage(id, '将被删除\n');
  const snap = await history.snapshot(id);
  await history.trash(id);

  const versions = await history.list(id);
  assert.equal(versions.length, 1);
  assert.equal(versions[0].at, snap.at);
  assert.equal(versions[0].current, false);
  assert.equal(await history.read(id, snap.at), '将被删除\n');
});
