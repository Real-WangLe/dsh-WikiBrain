// model-pref.js 单测：知识库级模型偏好的读写（不存在 / 坏 JSON / 字段缺失 / 清除）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { MODEL_PREF_PATH, readModelPref, readModelPrefSync, writeModelPref } from '../lib/host/model-pref.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const TMP = path.join(REPO, '.tmp-test');

async function makeKb(t) {
  const root = await fs.mkdtemp(path.join(TMP, 'model-pref-'));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}

test('没写过偏好 → null（两个读函数一致）', async (t) => {
  const root = await makeKb(t);
  assert.equal(await readModelPref(root), null);
  assert.equal(readModelPrefSync(root), null);
});

test('写入后能读回；文件在 .wiki-brain/model.json', async (t) => {
  const root = await makeKb(t);
  const saved = await writeModelPref(root, { provider: '  gw  ', model: ' v4.1-flash ' });
  assert.deepEqual(saved, { provider: 'gw', model: 'v4.1-flash' });
  assert.deepEqual(await readModelPref(root), { provider: 'gw', model: 'v4.1-flash' });
  assert.deepEqual(readModelPrefSync(root), { provider: 'gw', model: 'v4.1-flash' });

  const file = path.join(root, MODEL_PREF_PATH);
  const raw = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(raw.provider, 'gw');
  assert.equal(raw.model, 'v4.1-flash');
  assert.match(raw.at, /^\d{4}-\d{2}-\d{2}T/);
});

test('传 null = 清除偏好（回到跟随 DSH 默认）', async (t) => {
  const root = await makeKb(t);
  await writeModelPref(root, { provider: 'gw', model: 'x' });
  assert.equal(await writeModelPref(root, null), null);
  assert.equal(await readModelPref(root), null);
  assert.equal(readModelPrefSync(root), null);
});

test('空 provider / model 拒绝写入', async (t) => {
  const root = await makeKb(t);
  await assert.rejects(() => writeModelPref(root, { provider: '', model: 'x' }), /不能为空/);
  await assert.rejects(() => writeModelPref(root, { provider: 'gw', model: '   ' }), /不能为空/);
});

test('坏 JSON / 缺字段 / 空串 → 当作没有偏好', async (t) => {
  const root = await makeKb(t);
  const file = path.join(root, MODEL_PREF_PATH);
  await fs.mkdir(path.dirname(file), { recursive: true });

  await fs.writeFile(file, '{ 不是 JSON', 'utf8');
  assert.equal(await readModelPref(root), null);
  assert.equal(readModelPrefSync(root), null);

  await fs.writeFile(file, JSON.stringify({ provider: 'gw' }), 'utf8');
  assert.equal(await readModelPref(root), null);

  await fs.writeFile(file, JSON.stringify({ provider: '  ', model: 'x' }), 'utf8');
  assert.equal(await readModelPref(root), null);
});
