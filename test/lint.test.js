/**
 * `lib/host/lint.js` 的单元测试（约定 §3.7、§5.14；设计文档 §5.4）。
 *
 * 共享夹具 `test/fixtures/kb-mini` 覆盖绿/黄/红、过期、错哈希、死链、孤页；
 * 临时 bundle 覆盖 `missing-*`、`missing-source-file`、`deprecated-linked`、`index-drift`。
 * 临时目录建在仓库内 `.tmp-test/`（约定 §2），只清理本文件创建的 mkdtemp 子目录。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, unlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, sep } from 'node:path';

import { renderIndex, scanBundle } from '../lib/host/bundle.js';
import { readTextFile, writeFileAtomic } from '../lib/host/fsx.js';
import { DEEP_LINT_PROMPT, deepLint, lintBundle } from '../lib/host/lint.js';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const TMP_BASE = join(REPO_ROOT, '.tmp-test');
const FIXTURE = join(REPO_ROOT, 'test', 'fixtures', 'kb-mini');
const NOW = '2026-12-09T00:00:00+08:00';
const RFC3339_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;

/** @type {string[]} 本文件创建的临时目录 */
const sandboxes = [];

test.before(async () => {
  await mkdir(TMP_BASE, { recursive: true });
});

test.after(async () => {
  // 只删自己 mkdtemp 出来的子目录
  for (const dir of sandboxes) {
    if (dir.startsWith(TMP_BASE + sep) && dir !== TMP_BASE) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

/** @param {string} prefix */
async function makeSandbox(prefix) {
  const dir = await mkdtemp(join(TMP_BASE, prefix));
  sandboxes.push(dir);
  return dir;
}

/** 一个小小的 Markdown 页面工厂（不写内容哈希，避免和 lint 的检查互相干扰）。 */
function pageText({
  type = 'Concept',
  title = '示例页',
  description = '示例描述',
  status = null,
  body = '# 正文\n\n示例内容。\n',
  sources = [],
  verified = null,
  conflicts = []
} = {}) {
  const lines = ['---'];
  if (type !== null) lines.push(`type: ${type}`);
  if (title !== null) lines.push(`title: ${title}`);
  if (description !== null) lines.push(`description: ${description}`);
  if (status) lines.push(`status: ${status}`);
  lines.push('generated:', '  by: agent:wiki-brain/test', '  at: 2026-12-01T10:00:00+08:00');
  if (verified) {
    lines.push('verified:', `  by: ${verified.by}`, `  at: ${verified.at}`);
  }
  if (sources.length > 0) {
    lines.push('sources:');
    for (const source of sources) {
      lines.push(`  - id: ${source.id}`, `    resource: ${source.resource}`);
    }
  }
  if (conflicts.length > 0) {
    lines.push('x-wiki-brain-conflicts:');
    for (const conflict of conflicts) {
      lines.push(`  - with: ${conflict.with}`, `    topic: ${conflict.topic}`);
      if (conflict.claim) lines.push(`    claim: ${conflict.claim}`);
      if (conflict.theirs) lines.push(`    theirs: ${conflict.theirs}`);
    }
  }
  lines.push('---', '', body.replace(/\n+$/, ''), '');
  return lines.join('\n');
}

const INDEX_HEAD = `---
okf_version: "0.3"
title: 临时知识库
description: lint 测试用（自建示例数据）
---

# 临时知识库

lint 测试用（自建示例数据）
`;

/**
 * 写一个最小 bundle，并让 index.md 与页面清单一致（先扫描、再重算、再扫描）。
 * @param {Record<string, string>} files 相对路径 → 文件内容（以 / 分隔）
 * @returns {Promise<{ root: string }>}
 */
async function writeBundle(files) {
  const root = await makeSandbox('l1-lint-');
  await writeFileAtomic(join(root, 'index.md'), INDEX_HEAD);
  for (const [rel, text] of Object.entries(files)) {
    const abs = join(root, ...rel.split('/'));
    await mkdir(dirname(abs), { recursive: true });
    await writeFileAtomic(abs, text);
  }
  const first = await scanBundle(root, { now: NOW });
  await writeFileAtomic(join(root, 'index.md'), renderIndex(first));
  return { root };
}

/** @param {string} root @param {string} [now] */
async function lintFixture(root = FIXTURE, now = NOW) {
  const bundle = await scanBundle(root, { now });
  return { bundle, result: await lintBundle(bundle, { now: () => new Date(now) }) };
}

// ---------------------------------------------------------------------------
// 夹具上的确定性检查
// ---------------------------------------------------------------------------

test('lintBundle：夹具 9 页 → 0 错 8 待办 2 提示，at 是 RFC3339', async () => {
  const { result } = await lintFixture();
  assert.match(result.at, RFC3339_RE);
  assert.equal(new Date(result.at).getTime(), new Date(NOW).getTime());
  assert.deepEqual(result.summary, { errors: 0, todos: 8, hints: 2 });
  assert.equal(result.findings.length, 10);
  assert.equal(result.findings.filter((f) => f.level === 'error').length, 0);
});

test('lintBundle：每页最多一条信任类 todo，且按 conflict > hash-mismatch > stale > unverified 取最具体的一条', async () => {
  const { result } = await lintFixture();
  const TRUST = new Set(['conflict', 'hash-mismatch', 'stale', 'unverified']);
  const trustFindings = result.findings.filter((f) => TRUST.has(f.check));
  const ids = trustFindings.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length, '同一页出现了多条信任 todo');

  const got = trustFindings.map((f) => `${f.id}:${f.check}`);
  assert.deepEqual(got, [
    'case/incident-2026-0101:conflict',
    'concept/batch-backlog:hash-mismatch',
    'concept/kv-cache-full:unverified',
    'entity/paged-kv:unverified',
    'overview/batch-start:unverified',
    'procedure/sop-backlog:stale',
    'procedure/sop-oom:conflict',
    'source/batch-notes:unverified'
  ]);
  // 绿灯页（人工复核有效）没有信任 todo
  assert.equal(result.findings.some((f) => f.id === 'source/serving-notes'), false);
  // 每条 todo 都带中文说明；可用的 reason 进 detail
  for (const finding of trustFindings) {
    assert.equal(finding.level, 'todo');
    assert.match(finding.message, /[\u4e00-\u9fa5]/);
  }
  const stale = trustFindings.find((f) => f.check === 'stale');
  assert.match(stale.message, /2026-06-01/);
  assert.equal(stale.detail, 'stale_after = 2026-06-01');
});

test('lintBundle：死链与孤页是 hint，没有 deprecated 页面', async () => {
  const { result } = await lintFixture();
  const hints = result.findings.filter((f) => f.level === 'hint');
  assert.deepEqual(
    hints.map((f) => `${f.check}:${f.id}`),
    ['dead-link:entity/paged-kv', 'orphan:overview/batch-start']
  );
  const dead = hints[0];
  assert.equal(dead.message, '链接指向尚不存在的页面 procedure/infer-missing');
  assert.equal(dead.detail, '../procedure/infer-missing.md');
  assert.equal(result.findings.some((f) => f.check === 'deprecated-linked'), false);
});

test('lintBundle：排序 error → todo → hint，同级按 id 再按 check，且两次结果一致', async () => {
  const { bundle, result } = await lintFixture();
  const LEVEL = { error: 0, todo: 1, hint: 2 };
  for (let i = 1; i < result.findings.length; i += 1) {
    const prev = result.findings[i - 1];
    const next = result.findings[i];
    const byLevel = LEVEL[prev.level] - LEVEL[next.level];
    assert.ok(byLevel <= 0, `级别顺序错误：${prev.level} 在 ${next.level} 之前`);
    if (byLevel === 0) {
      assert.ok(prev.id <= next.id, `同级 id 顺序错误：${prev.id} 在 ${next.id} 之前`);
      if (prev.id === next.id) assert.ok(prev.check <= next.check);
    }
  }
  const again = await lintBundle(bundle, { now: () => new Date(NOW) });
  assert.deepEqual(again, result);
});

test('lintBundle：不传 now 或 now 非法时回落当前时间（at 仍可解析）', async () => {
  const bundle = await scanBundle(FIXTURE, { now: NOW });
  for (const result of [await lintBundle(bundle), await lintBundle(bundle, { now: 'not-a-date' })]) {
    assert.match(result.at, RFC3339_RE);
    assert.ok(!Number.isNaN(new Date(result.at).getTime()));
    assert.deepEqual(result.summary, { errors: 0, todos: 8, hints: 2 });
  }
});

// ---------------------------------------------------------------------------
// 临时 bundle：error 级检查
// ---------------------------------------------------------------------------

test('lintBundle：缺 title / type / description 与 raw 文件不存在都是 error', async () => {
  const { root } = await writeBundle({
    'raw/keep.md': '原始资料\n',
    'raw/tmp.md': '稍后删除的原始资料\n',
    'concept/ok.md': pageText({
      title: '正常页',
      description: '链接到一个不存在的页面',
      sources: [{ id: 'keep', resource: '/raw/keep.md' }, { id: 'tmp', resource: '/raw/tmp.md' }],
      body: '# 正文\n\n参见[幽灵页面](../concept/ghost.md)与[正常页](../concept/ok.md)。\n'
    }),
    'concept/no-title.md': pageText({ title: '' }),
    'concept/no-type.md': pageText({ type: '' }),
    'concept/no-desc.md': pageText({ description: '' }),
    'procedure/old.md': pageText({ type: 'Procedure', title: '旧流程', status: 'deprecated' })
  });

  // raw 文件都在时不应报 missing-source-file
  const before = await lintFixture(root);
  assert.equal(before.result.findings.some((f) => f.check === 'missing-source-file'), false);

  await unlink(join(root, 'raw', 'tmp.md'));
  const { bundle, result } = await lintFixture(root);
  assert.equal(bundle.problems.some((p) => p.code === 'index-drift'), false, 'index 应仍然一致');

  const errors = result.findings.filter((f) => f.level === 'error');
  assert.deepEqual(
    errors.map((f) => `${f.id}:${f.check}`),
    [
      'concept/no-desc:missing-description',
      'concept/no-title:missing-title',
      'concept/no-type:missing-type',
      'concept/ok:missing-source-file'
    ]
  );
  const missing = errors.find((f) => f.check === 'missing-source-file');
  assert.match(missing.message, /raw\/tmp\.md/);

  // 死链只报一次（同一目标被链接两次）
  const dead = result.findings.filter((f) => f.check === 'dead-link' && f.id === 'concept/ok');
  assert.equal(dead.length, 1);
  assert.equal(dead[0].message, '链接指向尚不存在的页面 concept/ghost');
  assert.equal(dead[0].level, 'hint');
});

test('lintBundle：已废弃页面仍被链接报 deprecated-linked，且不再算孤页', async () => {
  const { root } = await writeBundle({
    'concept/linker.md': pageText({
      body: '# 正文\n\n旧流程见[旧流程](../procedure/old.md)。\n'
    }),
    'procedure/old.md': pageText({ type: 'Procedure', title: '旧流程', status: 'deprecated' })
  });
  const { result } = await lintFixture(root);
  const deprecated = result.findings.filter((f) => f.check === 'deprecated-linked');
  assert.equal(deprecated.length, 1);
  assert.equal(deprecated[0].id, 'procedure/old');
  assert.equal(deprecated[0].level, 'hint');
  assert.equal(deprecated[0].detail, 'concept/linker');
  assert.match(deprecated[0].message, /concept\/linker/);
  assert.equal(result.findings.some((f) => f.check === 'orphan' && f.id === 'procedure/old'), false);
});

test('lintBundle：index.md 与文件不一致报一条 index-drift（error）', async () => {
  const { root } = await writeBundle({
    'concept/a.md': pageText({ title: '页面 A' })
  });
  const indexPath = join(root, 'index.md');
  const original = await readTextFile(indexPath);
  await writeFile(indexPath, `${original}\n- [手工加的假链接](concept/ghost.md)\n`, 'utf8');

  const { result } = await lintFixture(root);
  const drift = result.findings.filter((f) => f.check === 'index-drift');
  assert.equal(drift.length, 1);
  assert.equal(drift[0].level, 'error');
  assert.equal(drift[0].id, 'index.md');
  assert.equal(result.summary.errors, result.findings.filter((f) => f.level === 'error').length);
  assert.equal(result.summary.todos, result.findings.filter((f) => f.level === 'todo').length);
  assert.equal(result.summary.hints, result.findings.filter((f) => f.level === 'hint').length);
});

// ---------------------------------------------------------------------------
// deepLint
// ---------------------------------------------------------------------------

/** 收集 LLM 请求的桩。 */
function stubLlm(response) {
  const calls = [];
  return {
    calls,
    async call(request) {
      calls.push(request);
      if (typeof response === 'function') return await response(request);
      return response;
    }
  };
}

/** @param {string} content */
function pageHeaders(content) {
  return content
    .split('\n')
    .filter((line) => line.startsWith('### '))
    .map((line) => line.slice(4).split('｜')[0]);
}

test('deepLint：正常返回合法建议，调用参数符合契约', async () => {
  const { bundle } = await lintFixture();
  const suggestions = [
    { kind: 'conflict', pages: ['procedure/sop-oom', 'case/incident-2026-0101'], topic: '复位后自检', detail: '两页结论相反' },
    { kind: 'missing', pages: ['concept/kv-cache-full'], topic: '缓存命中率偏差阈值', detail: '多页提到但无页面承载' }
  ];
  const llm = stubLlm({ json: { suggestions } });
  const result = await deepLint({ bundle, llm, sample: 6 });

  assert.deepEqual(result, { suggestions });
  assert.equal(llm.calls.length, 1);
  const request = llm.calls[0];
  assert.equal(request.system, DEEP_LINT_PROMPT);
  assert.equal(request.maxTokens, 8000);
  assert.equal(request.json, true);
  assert.equal(request.messages.length, 1);
  assert.equal(request.messages[0].role, 'user');
  assert.match(DEEP_LINT_PROMPT, /conflict/);
  assert.match(DEEP_LINT_PROMPT, /missing/);
  assert.match(DEEP_LINT_PROMPT, /不得编造/);
});

test('deepLint：非法 ID / 非法 kind / 空 pages 的条目被丢弃，合法条目保留', async () => {
  const { bundle } = await lintFixture();
  const llm = stubLlm({
    json: {
      suggestions: [
        { kind: 'conflict', pages: ['concept/kv-cache-full', 'procedure/sop-oom'], topic: '有效条目', detail: 'A' },
        { kind: 'conflict', pages: ['concept/kv-cache-full', 'concept/does-not-exist'], topic: '编造 ID', detail: 'B' },
        { kind: 'rumor', pages: ['concept/kv-cache-full'], topic: '非法 kind', detail: 'C' },
        { kind: 'missing', pages: [], topic: '空 pages', detail: 'D' },
        { kind: 'missing', pages: ['entity/paged-kv'], topic: '有效缺失', detail: 'E' },
        { kind: 'missing', pages: ['entity/paged-kv'], topic: '', detail: 'F' },
        null
      ]
    }
  });
  const result = await deepLint({ bundle, llm, sample: 9 });
  assert.deepEqual(result.suggestions, [
    { kind: 'conflict', pages: ['concept/kv-cache-full', 'procedure/sop-oom'], topic: '有效条目', detail: 'A' },
    { kind: 'missing', pages: ['entity/paged-kv'], topic: '有效缺失', detail: 'E' }
  ]);
});

test('deepLint：LLM 抛出的错误原样抛出', async () => {
  const { bundle } = await lintFixture();
  const boom = Object.assign(new Error('模型调用失败'), { code: 'LLM_FATAL' });
  const llm = stubLlm(async () => {
    throw boom;
  });
  await assert.rejects(deepLint({ bundle, llm, sample: 3 }), (err) => {
    assert.equal(err, boom);
    assert.equal(err.code, 'LLM_FATAL');
    return true;
  });
});

test('deepLint：抽样数 ≤ sample、覆盖多个页面类型、结果确定', async () => {
  const { bundle } = await lintFixture();
  const makeStub = () => stubLlm({ json: { suggestions: [] } });

  for (const sample of [1, 2, 3, 4, 5]) {
    const llm = makeStub();
    await deepLint({ bundle, llm, sample });
    const ids = pageHeaders(llm.calls[0].messages[0].content);
    assert.equal(ids.length, Math.min(sample, bundle.pages.length), `sample=${sample} 的抽样数不对`);
    if (sample >= 2) {
      const types = new Set(ids.map((id) => bundle.byId.get(id).type));
      assert.ok(types.size >= 2, `sample=${sample} 只覆盖了 ${types.size} 个页面类型`);
    }
  }

  // 超过总页数时取全部
  const allLlm = makeStub();
  await deepLint({ bundle, llm: allLlm, sample: 100 });
  assert.equal(pageHeaders(allLlm.calls[0].messages[0].content).length, bundle.pages.length);

  // 同样的输入两次抽样相同
  const a = makeStub();
  const b = makeStub();
  await deepLint({ bundle, llm: a, sample: 4 });
  await deepLint({ bundle, llm: b, sample: 4 });
  assert.deepEqual(pageHeaders(a.calls[0].messages[0].content), pageHeaders(b.calls[0].messages[0].content));

  // sample = 0：不调模型
  const zero = makeStub();
  assert.deepEqual(await deepLint({ bundle, llm: zero, sample: 0 }), { suggestions: [] });
  assert.equal(zero.calls.length, 0);
});

test('deepLint：摘录带 ID/标题/描述与已有冲突，正文只取前 600 字符', async () => {
  const longBody = `${'甲'.repeat(1000)}\n`;
  const { root } = await writeBundle({
    'concept/long.md': pageText({
      title: '长页面',
      description: '用来测试正文截断',
      body: longBody
    }),
    'procedure/other.md': pageText({
      type: 'Procedure',
      title: '另一页',
      body: '# 正文\n\n[长页面](../concept/long.md)\n'
    })
  });
  const bundle = await scanBundle(root, { now: NOW });
  const llm = stubLlm({ json: { suggestions: [] }, text: '' });
  await deepLint({ bundle, llm, sample: 1 });

  const content = llm.calls[0].messages[0].content;
  assert.match(content, /### concept\/long｜长页面｜用来测试正文截断/);
  assert.ok(content.includes('甲'.repeat(600)), '应包含正文前 600 字符');
  assert.equal(content.includes('甲'.repeat(601)), false, '正文摘录超过 600 字符');
  assert.ok(content.includes('…'), '截断应有省略号');
  assert.match(content, /请按系统提示的格式只输出 JSON/);
});

test('deepLint：模型返回纯文本 JSON 时也能解析；缺 suggestions 时返回空数组', async () => {
  const { bundle } = await lintFixture();
  const textLlm = stubLlm({
    text: '```json\n{"suggestions":[{"kind":"missing","pages":["concept/kv-cache-full"],"topic":"缺失概念","detail":"说明"}]}\n```'
  });
  const parsed = await deepLint({ bundle, llm: textLlm, sample: 2 });
  assert.deepEqual(parsed.suggestions, [
    { kind: 'missing', pages: ['concept/kv-cache-full'], topic: '缺失概念', detail: '说明' }
  ]);

  const emptyLlm = stubLlm({ json: {} });
  assert.deepEqual(await deepLint({ bundle, llm: emptyLlm, sample: 2 }), { suggestions: [] });
});

test('deepLint：缺 llm 时同步抛 TypeError', async () => {
  const { bundle } = await lintFixture();
  await assert.rejects(deepLint({ bundle }), TypeError);
  await assert.rejects(deepLint({ bundle, llm: {} }), TypeError);
});

// ---------------------------------------------------------------------------
// deepLint 抽样：必选冲突端点页与红灯页
// ---------------------------------------------------------------------------

test('deepLint：抽样必选已登记冲突的端点页与红灯页（临时 bundle，sample=12）', async () => {
  // 自建夹具（不依赖 examples/，发布仓库里也能跑）：两页互相登记冲突 → 都是红灯，
  // 再加 10 页普通页凑够类型轮转的量。
  const { root } = await writeBundle({
    'concept/batch-backlog.md': pageText({
      type: 'Concept',
      title: '批处理队列水位',
      body: '# 批处理队列水位\n\n复位后必须重新自检。\n',
      conflicts: [{ with: '/procedure/sop-batch.md', topic: 'Runner 复位后是否需要重新自检' }],
    }),
    'procedure/sop-batch.md': pageText({
      type: 'Procedure',
      title: '批处理控制单元复位',
      body: '# 复位步骤\n\n复位后不需要重新自检。\n',
    }),
    ...Object.fromEntries(
      Array.from({ length: 10 }, (_, index) => [
        `concept/page-${String(index + 1).padStart(2, '0')}.md`,
        pageText({ title: `普通页 ${index + 1}`, body: `# 普通页 ${index + 1}\n\n内容。\n` }),
      ]),
    ),
  });
  const bundle = await scanBundle(root, { now: NOW });

  const reds = bundle.pages.filter((page) => page?.trust?.lamp === 'red').map((page) => page.id).sort();
  assert.deepEqual(reds, ['concept/batch-backlog']);

  const llm = stubLlm({ json: { suggestions: [] } });
  await deepLint({ bundle, llm, sample: 12 });
  const ids = pageHeaders(llm.calls[0].messages[0].content);
  assert.equal(ids.length, 12, '总数仍 ≤ sample');
  assert.ok(ids.includes('concept/batch-backlog'), '红灯页必须入样');
  // 其余仍是按页面类型轮转抽出来的（结果确定：同一输入两次一致）
  const again = stubLlm({ json: { suggestions: [] } });
  await deepLint({ bundle, llm: again, sample: 12 });
  assert.deepEqual(pageHeaders(again.calls[0].messages[0].content), ids);
});

test('deepLint：sample 小于必选页数时按 id 截断', async () => {
  const { root } = await writeBundle({
    'concept/batch-backlog.md': pageText({
      type: 'Concept',
      title: '批处理队列水位',
      body: '# 批处理队列水位\n\n复位后必须重新自检。\n',
      conflicts: [{ with: '/procedure/sop-batch.md', topic: 'Runner 复位后是否需要重新自检' }],
    }),
    'procedure/sop-batch.md': pageText({
      type: 'Procedure',
      title: '批处理控制单元复位',
      body: '# 复位步骤\n\n复位后不需要重新自检。\n',
    }),
  });
  const bundle = await scanBundle(root, { now: NOW });
  const llm = stubLlm({ json: { suggestions: [] } });
  await deepLint({ bundle, llm, sample: 1 });
  assert.deepEqual(pageHeaders(llm.calls[0].messages[0].content), ['concept/batch-backlog']);
});
