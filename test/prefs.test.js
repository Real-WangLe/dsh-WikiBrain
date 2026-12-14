// prefs.js 单测：记忆轮数的读写、默认值、范围校验、坏文件兜底。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  HISTORY_ROUNDS_DEFAULT,
  HISTORY_ROUNDS_MAX,
  HISTORY_ROUNDS_MIN,
  SETTINGS_PATH,
  normalizeHistoryRounds,
  readPrefs,
  readPrefsSync,
  writePrefs,
} from '../lib/host/prefs.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const TMP = path.join(REPO, '.tmp-test');

test.before(async () => {
  await fs.mkdir(TMP, { recursive: true });
});

async function makeKb(t) {
  const root = await fs.mkdtemp(path.join(TMP, 'prefs-'));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}

test('默认值：没写过就是 16，同步 / 异步一致', async (t) => {
  const root = await makeKb(t);
  assert.equal(HISTORY_ROUNDS_DEFAULT, 16);
  assert.deepEqual(await readPrefs(root), { historyRounds: 16 });
  assert.deepEqual(readPrefsSync(root), { historyRounds: 16 });
});

test('写入后能读回；文件在 .wiki-brain/settings.json', async (t) => {
  const root = await makeKb(t);
  const saved = await writePrefs(root, { historyRounds: 32 });
  assert.deepEqual(saved, { historyRounds: 32 });
  assert.deepEqual(await readPrefs(root), { historyRounds: 32 });
  assert.deepEqual(readPrefsSync(root), { historyRounds: 32 });
  const raw = JSON.parse(await fs.readFile(path.join(root, SETTINGS_PATH), 'utf8'));
  assert.equal(raw.historyRounds, 32);
});

test('范围校验：8–64 之外的整数 / 非数字都拒绝', async (t) => {
  const root = await makeKb(t);
  for (const bad of [7, 65, 0, -1, 'abc', null]) {
    await assert.rejects(() => writePrefs(root, { historyRounds: bad }), /8–64|8-64/, String(bad));
  }
  assert.deepEqual(await readPrefs(root), { historyRounds: 16 });
});

test('normalizeHistoryRounds：越界 / 非数字回退默认值', () => {
  assert.equal(normalizeHistoryRounds(8), 8);
  assert.equal(normalizeHistoryRounds(64), 64);
  assert.equal(normalizeHistoryRounds('24'), 24);
  assert.equal(normalizeHistoryRounds(7), HISTORY_ROUNDS_DEFAULT);
  assert.equal(normalizeHistoryRounds(65), HISTORY_ROUNDS_DEFAULT);
  assert.equal(normalizeHistoryRounds('x'), HISTORY_ROUNDS_DEFAULT);
  assert.equal(HISTORY_ROUNDS_MIN, 8);
  assert.equal(HISTORY_ROUNDS_MAX, 64);
});

test('坏 JSON / 越界值 → 读回默认值，不抛错', async (t) => {
  const root = await makeKb(t);
  const file = path.join(root, SETTINGS_PATH);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, '{ 坏掉的 JSON', 'utf8');
  assert.deepEqual(await readPrefs(root), { historyRounds: 16 });
  assert.deepEqual(readPrefsSync(root), { historyRounds: 16 });

  await fs.writeFile(file, JSON.stringify({ historyRounds: 999 }), 'utf8');
  assert.deepEqual(await readPrefs(root), { historyRounds: 16 });
});
