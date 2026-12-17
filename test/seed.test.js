// `lib/host/seed.js` 的单元测试：首次安装播种示例知识库。
//
// 覆盖：装完即用（空 root 复制出完整库）、绝不覆盖同名库、只播一次（用户删掉后不再塞回）、
// 配置可关、资产缺失不报错、资产里的派生数据不会被带进来。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readSeedState, seedExampleKb, SEED_ASSET_DIR } from '../lib/host/seed.js';
import { computeContentHash, parsePage } from '../lib/host/wiki.js';

/** 造一个最小示例库资产目录：index.md + 一页 + 一份 raw + manifest + 一份派生数据（不应被复制）。 */
function makeAssets(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-seed-assets-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'concept'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'raw'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.wiki-brain'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.md'), '---\nokf_version: "0.3"\ntitle: LLM通用知识库\n---\n\n# LLM通用知识库\n');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# 约定\n');
  fs.writeFileSync(path.join(dir, 'log.md'), '# 日志\n');
  fs.writeFileSync(
    path.join(dir, 'concept', 'kv-cache.md'),
    '---\ntype: Concept\ntitle: KV 缓存\n---\n\n## 是什么\n显存里保存历史键值。\n',
  );
  fs.writeFileSync(path.join(dir, 'raw', 'note.md'), '# 资料\n');
  fs.writeFileSync(
    path.join(dir, '.wiki-brain', 'manifest.json'),
    JSON.stringify({ files: { 'raw/note.md': { pages: ['concept/kv-cache'] } } }),
  );
  // 派生数据：不应该被复制（否则会把旧机器路径/旧布局带进安装包）
  fs.writeFileSync(path.join(dir, '.wiki-brain', 'graph.json'), '{"nodes":[]}');
  fs.writeFileSync(path.join(dir, '.wiki-brain', 'lint.json'), '{}');
  fs.mkdirSync(path.join(dir, '.wiki-brain', 'history'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.wiki-brain', 'history', 'x.json'), '{}');
  return dir;
}

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-seed-root-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('首次安装：空 root 播种出完整示例库（页面 + raw + manifest），派生数据不复制', (t) => {
  const root = makeRoot(t);
  const assetsDir = makeAssets(t);

  const result = seedExampleKb({ root, assetsDir });
  assert.equal(result.seeded, true);
  assert.equal(result.name, 'LLM通用知识库');

  const kbDir = path.join(root, 'LLM通用知识库');
  assert.equal(fs.existsSync(path.join(kbDir, 'index.md')), true);
  assert.equal(fs.existsSync(path.join(kbDir, 'concept', 'kv-cache.md')), true);
  assert.equal(fs.existsSync(path.join(kbDir, 'raw', 'note.md')), true);
  assert.equal(fs.existsSync(path.join(kbDir, '.wiki-brain', 'manifest.json')), true);
  // 派生数据必须不带
  assert.equal(fs.existsSync(path.join(kbDir, '.wiki-brain', 'graph.json')), false);
  assert.equal(fs.existsSync(path.join(kbDir, '.wiki-brain', 'lint.json')), false);
  assert.equal(fs.existsSync(path.join(kbDir, '.wiki-brain', 'history')), false);

  // 记录写过：下次启动不重复播种
  const state = readSeedState(root);
  assert.equal(state.seeded.some((item) => item.name === 'LLM通用知识库'), true);
});

test('幂等：第二次调用不再复制、也不改用户内容', (t) => {
  const root = makeRoot(t);
  const assetsDir = makeAssets(t);
  assert.equal(seedExampleKb({ root, assetsDir }).seeded, true);

  const page = path.join(root, 'LLM通用知识库', 'concept', 'kv-cache.md');
  fs.writeFileSync(page, '用户改过的内容\n');

  const again = seedExampleKb({ root, assetsDir });
  assert.equal(again.seeded, false);
  assert.equal(again.reason, 'already-seeded');
  assert.equal(fs.readFileSync(page, 'utf8'), '用户改过的内容\n');
});

test('绝不覆盖：同名库已存在（用户自己建的）→ 跳过并记下', (t) => {
  const root = makeRoot(t);
  const assetsDir = makeAssets(t);
  const existing = path.join(root, 'LLM通用知识库');
  fs.mkdirSync(existing, { recursive: true });
  fs.writeFileSync(path.join(existing, 'index.md'), '---\ntitle: 我的库\n---\n');

  const result = seedExampleKb({ root, assetsDir });
  assert.equal(result.seeded, false);
  assert.equal(result.reason, 'exists');
  assert.equal(fs.readFileSync(path.join(existing, 'index.md'), 'utf8'), '---\ntitle: 我的库\n---\n');
  assert.equal(fs.existsSync(path.join(existing, 'concept')), false, '没有往用户的库里塞内容');
});

test('只播一次：用户删掉示例库后，重启不再塞回（seed.json 记录）', (t) => {
  const root = makeRoot(t);
  const assetsDir = makeAssets(t);
  assert.equal(seedExampleKb({ root, assetsDir }).seeded, true);

  fs.rmSync(path.join(root, 'LLM通用知识库'), { recursive: true, force: true });

  const again = seedExampleKb({ root, assetsDir });
  assert.equal(again.seeded, false);
  assert.equal(again.reason, 'already-seeded');
  assert.equal(fs.existsSync(path.join(root, 'LLM通用知识库')), false, '用户删掉的库不应被重新播种');
});

test('配置关闭 / 资产缺失 / 非法库名：都不播种也不抛错', (t) => {
  const root = makeRoot(t);
  const assetsDir = makeAssets(t);

  assert.equal(seedExampleKb({ root, assetsDir, enabled: false }).reason, 'disabled');
  assert.equal(seedExampleKb({ root, assetsDir: path.join(root, 'nope') }).reason, 'no-assets');
  assert.equal(seedExampleKb({ root, assetsDir, name: '../escape' }).reason, 'bad-name');
  assert.equal(seedExampleKb({ root: '', assetsDir }).reason, 'no-root');
  assert.equal(fs.existsSync(path.join(root, 'LLM通用知识库')), false);
});

test('默认资产目录名与包内 assets 布局一致', () => {
  assert.equal(SEED_ASSET_DIR, 'llm-kb');
});

test('内置示例库：页面正文哈希与随包发布的哈希一致', () => {
  const assetRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', SEED_ASSET_DIR);
  const dirs = ['source', 'entity', 'concept', 'procedure', 'case', 'overview'];
  const stale = [];
  let checked = 0;
  for (const dir of dirs) {
    const abs = path.join(assetRoot, dir);
    if (!fs.existsSync(abs)) continue;
    for (const name of fs.readdirSync(abs)) {
      if (!name.endsWith('.md')) continue;
      const rel = `${dir}/${name}`;
      const page = parsePage(fs.readFileSync(path.join(abs, name), 'utf8'), { path: rel });
      checked += 1;
      if (!page.contentHash || page.contentHash !== computeContentHash(page.body)) stale.push(rel);
    }
  }
  assert.ok(checked > 0, '没有扫描到内置示例库页面');
  assert.deepEqual(stale, [], '示例库页面正文已变但 contentHash 未重算：' + stale.join(', '));
});
