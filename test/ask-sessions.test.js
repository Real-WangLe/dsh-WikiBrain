/**
 * `lib/host/ask-sessions.js` 的单元测试（AI 会话记录：历史会话 / 新建会话）。
 *
 * 覆盖：新建 / 更新 / 列举 / 读取 / 删除、消息与会话超限裁剪、坏文件与坏形状自愈、
 * 消息校验（非数组 / 非对象 / 单条超 64KB）、id 非法、原子写出的文件形状。
 * 全部在 `.tmp-test/` 下的临时知识库里跑，不碰仓库夹具。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ASK_SESSIONS_PATH,
  MAX_MESSAGE_BYTES,
  MAX_SESSION_MESSAGES,
  MAX_SESSIONS,
  deleteAskSession,
  getAskSession,
  listAskSessions,
  readAskSessions,
  sessionsFile,
  upsertAskSession,
} from '../lib/host/ask-sessions.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP_ROOT = path.join(REPO, '.tmp-test');

let workDir = '';
/** 每个用例一个干净的知识库根，避免相互影响。 */
let seq = 0;

test.before(async () => {
  await fs.mkdir(TMP_ROOT, { recursive: true });
  workDir = await fs.mkdtemp(path.join(TMP_ROOT, 'I1c-ask-sessions-'));
});

test.after(async () => {
  if (workDir) await fs.rm(workDir, { recursive: true, force: true });
});

/** 造一个空知识库根。 */
async function makeKb() {
  seq += 1;
  const root = path.join(workDir, `kb-${seq}`);
  await fs.mkdir(root, { recursive: true });
  return root;
}

/** 两个时间戳之间隔开 1ms 以上，保证 updatedAt 排序可断言。 */
function sleep(ms = 6) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 一个像客户端会发来的消息。 */
function userMsg(text) {
  return { role: 'user', text };
}

/** 一条 AI 消息（消息体对后端不透明，这里只保证是 JSON 对象）。 */
function aiMsg(verdict = 'ok') {
  return {
    role: 'ai',
    answer: {
      verdict,
      steps: [{ text: '先核对现象。', cite: ['concept/kv-cache-full'] }],
      note: '',
      tokens: { input: 12, output: 5 },
    },
  };
}

test('新建会话：无 id 时生成 id、标题取首条用户消息、count 正确', async () => {
  const root = await makeKb();
  const created = await upsertAskSession(root, {
    messages: [userMsg('显存打满怎么处理？'), aiMsg()],
  });
  assert.equal(created.created, true);
  assert.match(created.id, /^[A-Za-z0-9_-]{1,64}$/);
  assert.equal(created.title, '显存打满怎么处理？');
  assert.equal(created.count, 2);
  assert.match(created.createdAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(created.createdAt, created.updatedAt);

  const list = await listAskSessions(root);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0], {
    id: created.id,
    title: created.title,
    createdAt: created.createdAt,
    updatedAt: created.updatedAt,
    count: 2,
  });

  // 文件落在 <kb>/.wiki-brain/ask-sessions.json，且是合法 JSON（原子写的最终形态）
  const raw = await fs.readFile(path.join(root, ASK_SESSIONS_PATH), 'utf8');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.sessions.length, 1);
  assert.equal(parsed.sessions[0].messages.length, 2);
  assert.ok(raw.endsWith('\n'));
});

test('新建会话：客户端给了 title 就用它；没给用户消息则标题兜底', async () => {
  const root = await makeKb();
  const titled = await upsertAskSession(root, { title: '我自己起的标题', messages: [aiMsg()] });
  assert.equal(titled.title, '我自己起的标题');

  const fallback = await upsertAskSession(root, { messages: [aiMsg()] });
  assert.equal(fallback.title, '未命名会话');
});

test('更新会话：同 id 覆盖消息、保留 createdAt、刷新 updatedAt；标题可更新', async () => {
  const root = await makeKb();
  const first = await upsertAskSession(root, { messages: [userMsg('第一个问题')] });
  await sleep();
  const updated = await upsertAskSession(root, {
    id: first.id,
    title: '更新后的标题',
    messages: [userMsg('第一个问题'), aiMsg(), userMsg('追问')],
  });
  assert.equal(updated.created, false);
  assert.equal(updated.id, first.id);
  assert.equal(updated.createdAt, first.createdAt);
  assert.notEqual(updated.updatedAt, first.updatedAt);
  assert.ok(updated.updatedAt > first.updatedAt);
  assert.equal(updated.title, '更新后的标题');
  assert.equal(updated.count, 3);

  const loaded = await getAskSession(root, first.id);
  assert.equal(loaded.messages.length, 3);
  assert.equal(loaded.messages[0].text, '第一个问题');
});

test('更新会话：没传 title 时保留原标题（新建会话不会被清空标题）', async () => {
  const root = await makeKb();
  const first = await upsertAskSession(root, { title: '原标题', messages: [userMsg('问题')] });
  const updated = await upsertAskSession(root, { id: first.id, messages: [userMsg('问题')] });
  assert.equal(updated.title, '原标题');
});

test('列表按 updatedAt 倒序；getId 不存在返回 null', async () => {
  const root = await makeKb();
  const a = await upsertAskSession(root, { messages: [userMsg('会话 A')] });
  await sleep();
  const b = await upsertAskSession(root, { messages: [userMsg('会话 B')] });
  await sleep();
  const c = await upsertAskSession(root, { messages: [userMsg('会话 C')] });

  const list = await listAskSessions(root);
  assert.deepEqual(
    list.map((item) => item.id),
    [c.id, b.id, a.id],
  );

  // 更新 A 后它应该排到最前
  await sleep();
  await upsertAskSession(root, { id: a.id, messages: [userMsg('会话 A'), aiMsg()] });
  const reordered = await listAskSessions(root);
  assert.equal(reordered[0].id, a.id);

  assert.equal(await getAskSession(root, 'not-exists'), null);
});

test('删除会话：删掉后列表少一条，重复删除幂等', async () => {
  const root = await makeKb();
  const a = await upsertAskSession(root, { messages: [userMsg('要删的')] });
  const b = await upsertAskSession(root, { messages: [userMsg('留着的')] });

  assert.equal(await deleteAskSession(root, a.id), true);
  const list = await listAskSessions(root);
  assert.deepEqual(
    list.map((item) => item.id),
    [b.id],
  );
  assert.equal(await getAskSession(root, a.id), null);
  assert.equal(await deleteAskSession(root, a.id), false);
});

test('单会话消息超 200 条：裁掉最旧的，保留最后 200 条', async () => {
  const root = await makeKb();
  const messages = Array.from({ length: 205 }, (_, index) => userMsg(`第 ${index + 1} 条`));
  const saved = await upsertAskSession(root, { id: 'long-session', messages });
  assert.equal(saved.count, MAX_SESSION_MESSAGES);

  const loaded = await getAskSession(root, 'long-session');
  assert.equal(loaded.messages.length, MAX_SESSION_MESSAGES);
  assert.equal(loaded.messages[0].text, '第 6 条');
  assert.equal(loaded.messages.at(-1).text, '第 205 条');
});

test(`会话数超 ${MAX_SESSIONS} 个：裁掉最久没更新的`, async () => {
  const root = await makeKb();
  /** @type {string[]} */
  const ids = [];
  for (let index = 0; index < MAX_SESSIONS + 5; index += 1) {
    const saved = await upsertAskSession(root, { messages: [userMsg(`会话 ${index}`)] });
    ids.push(saved.id);
    await sleep(2);
  }
  const list = await listAskSessions(root);
  assert.equal(list.length, MAX_SESSIONS);
  // 最早的 5 个被裁掉，最新的还在
  for (const dropped of ids.slice(0, 5)) {
    assert.equal(
      list.some((item) => item.id === dropped),
      false,
    );
  }
  assert.equal(list[0].id, ids.at(-1));
});

test('坏 JSON 文件：读成空表不抛错，下次写入自愈', async () => {
  const root = await makeKb();
  const file = sessionsFile(root);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, '{ 这不是 JSON ', 'utf8');

  const broken = await readAskSessions(root);
  assert.deepEqual(broken.sessions, []);
  assert.equal(broken.corrupt, true);
  assert.deepEqual(await listAskSessions(root), []);
  assert.equal(await getAskSession(root, 'whatever'), null);

  const saved = await upsertAskSession(root, { messages: [userMsg('自愈后新建')] });
  const healed = await readAskSessions(root);
  assert.equal(healed.corrupt, false);
  assert.equal(healed.sessions.length, 1);
  assert.equal(healed.sessions[0].id, saved.id);
});

test('坏形状文件：数组 / null / sessions 非数组 一律读成空表', async () => {
  for (const content of ['[]', 'null', '"text"', '{"sessions":"nope"}', '{"sessions":[1,2,3]}']) {
    const root = await makeKb();
    const file = sessionsFile(root);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content, 'utf8');
    const result = await readAskSessions(root);
    assert.deepEqual(result.sessions, [], `content=${content}`);
    assert.equal(result.corrupt, true);
  }
});

test('坏会话 / 坏消息：读时丢掉，好数据照常读出', async () => {
  const root = await makeKb();
  const file = sessionsFile(root);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(
    file,
    JSON.stringify({
      version: 1,
      sessions: [
        { id: 'good', title: '好会话', createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:01:00.000Z', messages: [{ role: 'user', text: '你好' }] },
        { id: 'bad id!', messages: [] },
        { title: '没有 id', messages: [] },
        'not-a-session',
        { id: 'mixed', messages: [{ role: 'user', text: '留下' }, null, 'bad', [1], { role: 'ai', ok: true }] },
      ],
    }),
    'utf8',
  );

  const result = await readAskSessions(root);
  assert.equal(result.corrupt, false);
  assert.deepEqual(
    result.sessions.map((session) => session.id).sort(),
    ['good', 'mixed'],
  );
  const mixed = result.sessions.find((session) => session.id === 'mixed');
  assert.equal(mixed.messages.length, 2);
  assert.equal(mixed.messages[0].text, '留下');

  // 消息体原样存取（嵌套结构 + 非 ASCII + 布尔）
  const loaded = await getAskSession(root, 'mixed');
  assert.deepEqual(loaded.messages[1], { role: 'ai', ok: true });
});

test('消息校验：非数组 / 非对象 / 单条超过 64KB → BAD_REQUEST', async () => {
  const root = await makeKb();
  await assert.rejects(() => upsertAskSession(root, { messages: 'nope' }), /messages 必须是数组/);
  await assert.rejects(() => upsertAskSession(root, { messages: [null] }), /必须是 JSON 对象/);
  await assert.rejects(() => upsertAskSession(root, { messages: ['text'] }), /必须是 JSON 对象/);
  await assert.rejects(() => upsertAskSession(root, { messages: [[1, 2]] }), /必须是 JSON 对象/);

  const huge = { role: 'user', text: 'x'.repeat(MAX_MESSAGE_BYTES) };
  await assert.rejects(() => upsertAskSession(root, { messages: [huge] }), /超过 64KB 上限/);

  // 报错必须带 code，api.js 靠它映射 HTTP 400
  await assert.rejects(
    async () => {
      try {
        await upsertAskSession(root, { messages: 'nope' });
      } catch (err) {
        assert.equal(err.code, 'BAD_REQUEST');
        throw err;
      }
    },
    /messages 必须是数组/,
  );
});

test('id 非法（带空格 / 斜杠 / 超长）→ BAD_REQUEST；没写文件', async () => {
  const root = await makeKb();
  for (const id of ['has space', '../escape', 'a/b', 'x'.repeat(65)]) {
    await assert.rejects(
      () => upsertAskSession(root, { id, messages: [userMsg('问题')] }),
      (err) => err.code === 'BAD_REQUEST',
    );
  }
  await assert.rejects(() => fs.stat(sessionsFile(root)), (err) => err.code === 'ENOENT');
});

test('单条消息恰好等于 64KB 上限可以存；超过 1 字节就拒', async () => {
  const root = await makeKb();
  // 构造一个 JSON 序列化长度正好 ≤ 64KB 的消息：先量出壳子长度再补文本。
  const shell = JSON.stringify({ role: 'user', text: '' });
  const pad = MAX_MESSAGE_BYTES - Buffer.byteLength(shell, 'utf8');
  const saved = await upsertAskSession(root, { messages: [{ role: 'user', text: 'x'.repeat(pad) }] });
  assert.equal(saved.count, 1);

  const tooBig = { role: 'user', text: 'x'.repeat(pad + 1) };
  await assert.rejects(() => upsertAskSession(root, { messages: [tooBig] }), /64KB/);
});
