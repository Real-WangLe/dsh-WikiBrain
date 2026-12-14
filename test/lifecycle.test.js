/**
 * `lib/host/lifecycle.js` 的单元测试（约定 §5.15；设计文档 §5.5、§5.6）。
 *
 * 每个用例在仓库内 `.tmp-test/` 下复制一份 `test/fixtures/kb-mini`（约定 §2），
 * 配一个实现约定 §5.10 `kb` 接口的最小桩（page / writePage / reindex）+ 真实的
 * `createWriteQueue` / `createHistory` / `appendLog`；git 用桩记录提交消息。
 * 时间通过 `now` 固定，保证 `at` 可预测。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, sep } from 'node:path';

import { renderIndex, scanBundle } from '../lib/host/bundle.js';
import { pathExists, readTextFile, writeFileAtomic } from '../lib/host/fsx.js';
import { createHistory } from '../lib/host/history.js';
import { createLifecycle } from '../lib/host/lifecycle.js';
import { dateHeading, readLog } from '../lib/host/logbook.js';
import { createWriteQueue } from '../lib/host/queue.js';
import { computeContentHash, parsePage, serializePage } from '../lib/host/wiki.js';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const TMP_BASE = join(REPO_ROOT, '.tmp-test');
const FIXTURE = join(REPO_ROOT, 'test', 'fixtures', 'kb-mini');
const NOW = '2026-12-09T00:00:00+08:00';
const AT_RE = /^\d{8}T\d{6}\d{3}Z(?:-\d+)?$/;
const RFC3339_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;

const NOOP = { info() {}, warn() {}, error() {} };

/** @type {string[]} 本文件创建的临时目录 */
const sandboxes = [];

test.before(async () => {
  await mkdir(TMP_BASE, { recursive: true });
});

test.after(async () => {
  for (const dir of sandboxes) {
    if (dir.startsWith(TMP_BASE + sep) && dir !== TMP_BASE) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

/** 约定 §5.10 的最小 kb 桩：reindex = 扫描 + 重算 index.md + 再扫描。 */
function createKbStub(root, now) {
  /** @type {any} */
  let snapshot = null;

  async function scan() {
    snapshot = await scanBundle(root, { now: now() });
    return snapshot;
  }

  async function load() {
    await scan();
  }

  async function reindex({ layout = 'incremental' } = {}) {
    await scan();
    const indexPath = join(root, 'index.md');
    const current = (await pathExists(indexPath)) ? await readTextFile(indexPath) : null;
    const text = renderIndex(snapshot);
    if (current !== text) {
      await writeFileAtomic(indexPath, text);
      await scan();
    }
    return { pages: snapshot.pages.length, edges: snapshot.edges.length, layout };
  }

  return {
    root,
    load,
    reindex,
    bundle: () => snapshot,
    page: (id) => snapshot?.byId.get(id) ?? null,
    async writePage(page) {
      await writeFileAtomic(join(root, ...page.id.split('/')) + '.md', serializePage(page));
      if (snapshot) {
        const pages = snapshot.pages
          .filter((item) => item.id !== page.id)
          .concat([page])
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        snapshot = { ...snapshot, pages, byId: new Map(pages.map((item) => [item.id, item])) };
      }
    }
  };
}

async function makeWorld({ withGit = true } = {}) {
  const sandbox = await mkdtemp(join(TMP_BASE, 'l1-lifecycle-'));
  sandboxes.push(sandbox);
  const root = join(sandbox, 'kb');
  await cp(FIXTURE, root, { recursive: true });

  const clock = () => new Date(NOW);
  const kb = createKbStub(root, clock);
  await kb.load();

  const commits = [];
  const git = withGit
    ? {
        async commit(message) {
          commits.push(message);
          return { committed: true };
        }
      }
    : undefined;

  const queue = createWriteQueue({ logger: NOOP });
  const history = createHistory({ root, now: clock, logger: NOOP });
  const lifecycle = createLifecycle({ kb, queue, history, git, logger: NOOP, now: clock });
  return { root, kb, queue, history, git, commits, lifecycle, clock };
}

/** @param {string} root @param {string} id */
function pagePath(root, id) {
  return join(root, ...id.split('/')) + '.md';
}

/** @param {string} root @param {string} id */
async function readPage(root, id) {
  return parsePage(await readFile(pagePath(root, id), 'utf8'), { path: `${id}.md` });
}

/** @param {string} root */
async function indexText(root) {
  return readFile(join(root, 'index.md'), 'utf8');
}

/** 索引与页面清单一致。 */
async function assertIndexConsistent(world) {
  assert.equal(await indexText(world.root), renderIndex(world.kb.bundle()));
}

/** @param {string} log */
function logEntries(log) {
  return log.split('\n').filter((line) => line.startsWith('* '));
}

// ---------------------------------------------------------------------------
// verify
// ---------------------------------------------------------------------------

test('verify：追加人工复核、更新内容哈希、信号灯变绿，写日志并提交 git', async () => {
  const world = await makeWorld();
  const id = 'concept/batch-backlog';
  const before = world.kb.page(id);
  assert.equal(before.trust.label, '正文被手工修改');
  assert.equal(before.hashMatches, false);

  const result = await world.lifecycle.verify(id, 'demo');

  assert.equal(result.ok, true);
  assert.equal(result.id, id);
  assert.equal(result.verified.by, 'human:demo');
  assert.match(result.verified.at, RFC3339_RE);
  assert.equal(new Date(result.verified.at).getTime(), new Date(NOW).getTime());
  assert.equal(result.trust.lamp, 'green');
  assert.equal(result.trust.tier, 'human-reviewed');
  assert.equal(result.trust.label, '已复核');

  // 磁盘：哈希已更新、复核记录已追加
  const page = await readPage(world.root, id);
  assert.equal(page.hashMatches, true);
  assert.equal(page.contentHash, computeContentHash(page.body));
  assert.equal(page.verified.at(-1).by, 'human:demo');
  assert.equal(page.verified.at(-1).at, result.verified.at);
  assert.equal(page.verified.length, 2);

  // 内存快照也已重建
  assert.equal(world.kb.page(id).trust.lamp, 'green');

  // log.md：当天标题 + 一条 Verify
  const log = await readLog(world.root);
  assert.ok(log.includes(`## ${dateHeading(new Date(NOW))}`));
  assert.ok(log.includes(`* **Verify** ${id} 由 human:demo 复核。`));

  // git：一次提交
  assert.deepEqual(world.commits, [`Verify: ${id}`]);

  // index.md 与文件一致
  await assertIndexConsistent(world);

  const status = world.queue.status();
  assert.equal(status.completed, 1);
  assert.equal(status.failed, 0);
  assert.equal(status.busy, false);
});

test('verify：by 必须是合法人名（非空、不含冒号），非法时不进队列也不写盘', async () => {
  const world = await makeWorld();
  const id = 'concept/kv-cache-full';
  const before = await readFile(pagePath(world.root, id), 'utf8');

  for (const by of ['', '   ', 'human:demo', 'agent:wiki-brain', 42, null, undefined]) {
    await assert.rejects(world.lifecycle.verify(id, by), (err) => {
      assert.equal(err.code, 'WIKI_INVALID_PAGE', `by=${JSON.stringify(by)} 应抛 WIKI_INVALID_PAGE`);
      return true;
    });
  }

  const status = world.queue.status();
  assert.equal(status.completed, 0);
  assert.equal(status.failed, 0);
  assert.equal(status.busy, false);
  assert.equal(await readFile(pagePath(world.root, id), 'utf8'), before);
  assert.equal(world.commits.length, 0);
  assert.equal(logEntries(await readLog(world.root)).some((line) => line.includes('**Verify**')), false);
});

test('verify：页面不存在抛 WIKI_NOT_FOUND', async () => {
  const world = await makeWorld();
  await assert.rejects(world.lifecycle.verify('concept/does-not-exist', 'demo'), (err) => {
    assert.equal(err.code, 'WIKI_NOT_FOUND');
    return true;
  });
  assert.equal(world.commits.length, 0);
});

// ---------------------------------------------------------------------------
// retire
// ---------------------------------------------------------------------------

test('retire：带 supersededBy → status: deprecated + superseded_by，写日志并提交 git', async () => {
  const world = await makeWorld();
  const id = 'procedure/sop-backlog';
  const result = await world.lifecycle.retire(id, { supersededBy: 'procedure/sop-oom' });

  assert.deepEqual(result, { ok: true, id, status: 'deprecated' });
  const page = await readPage(world.root, id);
  assert.equal(page.status, 'deprecated');
  assert.equal(page.frontmatter.status, 'deprecated');
  assert.equal(page.frontmatter.superseded_by, 'procedure/sop-oom');

  const log = await readLog(world.root);
  assert.ok(log.includes(`* **Retire** ${id} 退役（由 procedure/sop-oom 取代）。`));
  assert.deepEqual(world.commits, [`Retire: ${id}`]);
  await assertIndexConsistent(world);
});

test('retire：不带 supersededBy → 只写 status: deprecated', async () => {
  const world = await makeWorld();
  const id = 'overview/batch-start';
  const result = await world.lifecycle.retire(id);

  assert.deepEqual(result, { ok: true, id, status: 'deprecated' });
  const page = await readPage(world.root, id);
  assert.equal(page.status, 'deprecated');
  assert.equal(Object.prototype.hasOwnProperty.call(page.frontmatter, 'superseded_by'), false);
  assert.ok((await readLog(world.root)).includes(`* **Retire** ${id} 退役。`));
  assert.deepEqual(world.commits, [`Retire: ${id}`]);
});

test('retire：supersededBy 指向不存在的页面 → WIKI_NOT_FOUND，页面不变', async () => {
  const world = await makeWorld();
  const id = 'overview/batch-start';
  const before = await readFile(pagePath(world.root, id), 'utf8');

  await assert.rejects(world.lifecycle.retire(id, { supersededBy: 'concept/ghost' }), (err) => {
    assert.equal(err.code, 'WIKI_NOT_FOUND');
    return true;
  });

  assert.equal(await readFile(pagePath(world.root, id), 'utf8'), before);
  assert.equal(world.commits.length, 0);
  assert.equal(world.queue.status().failed, 1);
});

test('retire：页面不存在抛 WIKI_NOT_FOUND', async () => {
  const world = await makeWorld();
  await assert.rejects(world.lifecycle.retire('concept/ghost'), (err) => {
    assert.equal(err.code, 'WIKI_NOT_FOUND');
    return true;
  });
});

// ---------------------------------------------------------------------------
// remove / restore
// ---------------------------------------------------------------------------

test('remove：页面移入回收站，bundle 里消失，写日志并提交 git', async () => {
  const world = await makeWorld();
  const id = 'concept/kv-cache-full';

  const result = await world.lifecycle.remove(id);

  assert.equal(result.ok, true);
  assert.equal(result.id, id);
  assert.match(result.trashAt, AT_RE);
  assert.equal(await pathExists(pagePath(world.root, id)), false);
  assert.equal(world.kb.page(id), null);
  assert.equal(world.kb.bundle().byId.has(id), false);
  assert.equal(world.kb.bundle().pages.length, 8);

  const trash = await world.history.listTrash();
  assert.deepEqual(trash, [{ id, at: result.trashAt }]);

  assert.ok((await readLog(world.root)).includes(`* **Delete** ${id} 移入回收站。`));
  assert.deepEqual(world.commits, [`Delete: ${id}`]);
  await assertIndexConsistent(world);
});

test('restore：从回收站恢复，bundle 里重新出现', async () => {
  const world = await makeWorld();
  const id = 'concept/kv-cache-full';
  const removed = await world.lifecycle.remove(id);

  const result = await world.lifecycle.restore(id, removed.trashAt);

  assert.deepEqual(result, { ok: true, id });
  assert.equal(await pathExists(pagePath(world.root, id)), true);
  assert.equal(world.kb.bundle().byId.has(id), true);
  assert.equal(world.kb.bundle().pages.length, 9);
  assert.deepEqual(await world.history.listTrash(), []);

  const entries = logEntries(await readLog(world.root));
  assert.ok(entries.some((line) => line === `* **Delete** ${id} 移入回收站。`));
  assert.ok(entries.some((line) => line === `* **Restore** ${id} 从回收站恢复。`));
  assert.deepEqual(world.commits, [`Delete: ${id}`, `Restore: ${id}`]);
  await assertIndexConsistent(world);
});

test('restore：目标页面已存在 → WIKI_EXISTS 原样抛出，日志只有 Delete', async () => {
  const world = await makeWorld();
  const id = 'entity/paged-kv';
  const original = await readFile(pagePath(world.root, id), 'utf8');
  const removed = await world.lifecycle.remove(id);
  // 手工把目标页面重建出来
  await writeFileAtomic(pagePath(world.root, id), original);

  await assert.rejects(world.lifecycle.restore(id, removed.trashAt), (err) => {
    assert.equal(err.code, 'WIKI_EXISTS');
    return true;
  });

  const entries = logEntries(await readLog(world.root)).filter((line) =>
    /\*\*(Verify|Retire|Delete|Restore|Rollback)\*\*/.test(line)
  );
  assert.equal(entries.length, 1);
  assert.ok(entries[0].startsWith(`* **Delete** ${id}`));
  assert.deepEqual(world.commits, [`Delete: ${id}`]);
  assert.equal(world.queue.status().failed, 1);
});

// ---------------------------------------------------------------------------
// rollback
// ---------------------------------------------------------------------------

test('rollback：恢复旧内容与当时的复核记录，回滚前再次快照，写日志并提交 git', async () => {
  const world = await makeWorld();
  const id = 'concept/batch-backlog';
  const oldText = await readFile(pagePath(world.root, id), 'utf8');
  const { at } = await world.history.snapshot(id);

  await world.lifecycle.verify(id, 'demo');
  const verifiedText = await readFile(pagePath(world.root, id), 'utf8');
  assert.notEqual(verifiedText, oldText);
  assert.equal((await world.history.list(id)).length, 1);

  const result = await world.lifecycle.rollback(id, at);

  assert.deepEqual(result, { ok: true, id, at });
  const restoredText = await readFile(pagePath(world.root, id), 'utf8');
  assert.equal(restoredText, oldText, '回滚应整份写回旧版本（frontmatter 一起恢复）');

  const page = await readPage(world.root, id);
  assert.equal(page.verified.length, 1);
  assert.equal(page.verified[0].by, 'human:demo');
  assert.equal(page.verified[0].at, '2026-12-06T09:00:00+08:00');
  assert.equal(page.verified.some((entry) => entry.at === result.at), false);

  // 回滚本身也是一次写入：历史多一条（回滚前的版本）
  const versions = await world.history.list(id);
  assert.equal(versions.length, 2);
  assert.equal(versions[0].at, at);

  assert.ok((await readLog(world.root)).includes(`* **Rollback** ${id} 回滚到 ${at}。`));
  assert.ok(world.commits.includes(`Verify: ${id}`));
  assert.ok(world.commits.includes(`Rollback: ${id}`));
  await assertIndexConsistent(world);
});

test('rollback：版本号不存在时抛 WIKI_NOT_FOUND，页面不变', async () => {
  const world = await makeWorld();
  const id = 'concept/batch-backlog';
  const before = await readFile(pagePath(world.root, id), 'utf8');
  await assert.rejects(world.lifecycle.rollback(id, '20260101T000000000Z'), (err) => {
    assert.equal(err.code, 'WIKI_NOT_FOUND');
    return true;
  });
  assert.equal(await readFile(pagePath(world.root, id), 'utf8'), before);
});

// ---------------------------------------------------------------------------
// 组合：每个操作都写日志、索引一致、git 提交
// ---------------------------------------------------------------------------

test('五个操作都追加 log、保持 index.md 与文件一致、各自提交一次 git', async () => {
  const world = await makeWorld();
  const id = 'concept/batch-backlog';

  await world.lifecycle.verify(id, 'demo');
  await assertIndexConsistent(world);

  await world.lifecycle.retire('overview/batch-start');
  await assertIndexConsistent(world);

  const removed = await world.lifecycle.remove('entity/paged-kv');
  await assertIndexConsistent(world);

  await world.lifecycle.restore('entity/paged-kv', removed.trashAt);
  await assertIndexConsistent(world);

  const { at } = await world.history.snapshot('procedure/sop-backlog');
  await world.lifecycle.rollback('procedure/sop-backlog', at);
  await assertIndexConsistent(world);

  const entries = logEntries(await readLog(world.root)).filter((line) =>
    /\*\*(Verify|Retire|Delete|Restore|Rollback)\*\*/.test(line)
  );
  assert.deepEqual(entries, [
    `* **Verify** concept/batch-backlog 由 human:demo 复核。`,
    '* **Retire** overview/batch-start 退役。',
    '* **Delete** entity/paged-kv 移入回收站。',
    '* **Restore** entity/paged-kv 从回收站恢复。',
    `* **Rollback** procedure/sop-backlog 回滚到 ${at}。`
  ]);

  assert.deepEqual(world.commits, [
    'Verify: concept/batch-backlog',
    'Retire: overview/batch-start',
    'Delete: entity/paged-kv',
    'Restore: entity/paged-kv',
    'Rollback: procedure/sop-backlog'
  ]);

  const status = world.queue.status();
  assert.equal(status.completed, 5);
  assert.equal(status.failed, 0);
});

test('git 提交失败不影响已完成的写操作（只记 warn）', async () => {
  const sandbox = await mkdtemp(join(TMP_BASE, 'l1-lifecycle-'));
  sandboxes.push(sandbox);
  const root = join(sandbox, 'kb');
  await cp(FIXTURE, root, { recursive: true });
  const clock = () => new Date(NOW);
  const kb = createKbStub(root, clock);
  await kb.load();
  const warnings = [];
  const git = {
    async commit(message) {
      const err = new Error(`git 失败：${message}`);
      err.code = 'GIT_ERROR';
      throw err;
    }
  };
  const queue = createWriteQueue({ logger: NOOP });
  const history = createHistory({ root, now: clock, logger: NOOP });
  const logger = { info() {}, warn: (entry) => warnings.push(entry), error() {} };
  const lifecycle = createLifecycle({ kb, queue, history, git, logger, now: clock });

  const result = await lifecycle.verify('concept/batch-backlog', 'demo');
  assert.equal(result.ok, true);
  assert.equal((await readPage(root, 'concept/batch-backlog')).verified.at(-1).by, 'human:demo');
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].event, 'lifecycle.git-failed');
  assert.equal(warnings[0].kind, 'Verify');
});

test('未注入 git 时各操作照常工作', async () => {
  const world = await makeWorld({ withGit: false });
  const result = await world.lifecycle.verify('concept/batch-backlog', 'demo');
  assert.equal(result.ok, true);
  assert.equal((await readPage(world.root, 'concept/batch-backlog')).verified.at(-1).by, 'human:demo');
  assert.equal(world.commits.length, 0);
});

test('createLifecycle：缺 kb / queue / history 抛 CONFIG_INVALID', () => {
  const queue = createWriteQueue();
  assert.throws(() => createLifecycle({}), (err) => err.code === 'CONFIG_INVALID');
  assert.throws(() => createLifecycle({ kb: { writePage() {}, reindex() {} } }), (err) => err.code === 'CONFIG_INVALID');
  assert.throws(
    () => createLifecycle({ kb: { writePage() {}, reindex() {} }, queue }),
    (err) => err.code === 'CONFIG_INVALID'
  );
});

// ---------------------------------------------------------------------------
// 写队列串行
// ---------------------------------------------------------------------------

/** 包一层 writePage，统计同时在写的最多任务数。 */
function instrumentWrites(kb, holdMs = 5) {
  const state = { active: 0, max: 0 };
  const original = kb.writePage.bind(kb);
  kb.writePage = async (page) => {
    state.active += 1;
    state.max = Math.max(state.max, state.active);
    try {
      await new Promise((resolve) => setTimeout(resolve, holdMs));
      await original(page);
    } finally {
      state.active -= 1;
    }
  };
  return state;
}

test('写队列串行：并发 verify 同一页两次，两次复核都保留', async () => {
  const world = await makeWorld();
  const id = 'concept/kv-cache-full';
  const state = instrumentWrites(world.kb);

  const [first, second] = await Promise.all([
    world.lifecycle.verify(id, 'demo'),
    world.lifecycle.verify(id, 'wanger')
  ]);

  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(state.max, 1, '两次写入不应并发');

  const page = await readPage(world.root, id);
  const bys = page.verified.map((entry) => entry.by);
  assert.deepEqual(bys, ['agent:wiki-brain/deepseek-v4.1-flash', 'human:demo', 'human:wanger']);

  const entries = logEntries(await readLog(world.root));
  assert.equal(entries.filter((line) => line.includes('**Verify**')).length, 2);
  assert.deepEqual(world.commits, [`Verify: ${id}`, `Verify: ${id}`]);
  assert.equal(world.queue.status().completed, 2);
});

test('写队列串行：并发 verify + retire，写入不并发、日志按提交顺序', async () => {
  const world = await makeWorld();
  const state = instrumentWrites(world.kb);

  const [verified, retired] = await Promise.all([
    world.lifecycle.verify('source/batch-notes', 'demo'),
    world.lifecycle.retire('procedure/sop-backlog')
  ]);

  assert.equal(verified.ok, true);
  assert.equal(retired.ok, true);
  assert.equal(state.max, 1);

  const log = await readLog(world.root);
  const verifyAt = log.indexOf('* **Verify** source/batch-notes');
  const retireAt = log.indexOf('* **Retire** procedure/sop-backlog');
  assert.ok(verifyAt >= 0 && retireAt > verifyAt, '日志顺序应等于入队顺序');
  assert.equal(world.queue.status().failed, 0);
  await assertIndexConsistent(world);
});
