/**
 * mock-llm.test.mjs — 桩 LLM 的问答意图 / verdict 优先级回归。
 *
 *   node --test --no-warnings evals/mock-llm.test.mjs
 *
 * 覆盖优先级：资料不足（问句要库内没有的数值） > 解释/概括的 explanation 形态 >
 * 事实/追问的 conflict > ok steps。重点证明：
 *  - fact / followup 在冲突双方都在依据里时仍输出 conflict（真实冲突不被改坏）；
 *  - explain / summarize 即使撞上同一组冲突依据，也只输出 explanation、steps 为空；
 *  - 问句本身要库里没有的数值时，explain / summarize 也必须先判 insufficient；
 *  - 解释/概括没有依据时同样判 insufficient，不能回 ok 空答案。
 *
 * 这些是桩的分支回归，不验证模型能力；真实跑分仍用 `createEvalClient`。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createMockLlm } from './mock-llm.mjs';

const CONFLICT_PAGES = ['procedure/sop-batch', 'case/incident-2026-0412'];
const CONFLICT_TOPIC = 'Runner 复位后是否需要重新自检';

/** 与 `ask.js` 的 intentInstruction 原文一致（桩靠这些句子识别意图形态）。 */
const INSTRUCTIONS = {
  fact: '当前任务是普通事实查询：优先给出简短、直接的 steps。',
  explain: '当前任务是通俗解释或改述：优先使用 explanation 段落，逐段引用本轮资料；可以单列清楚标为 analogy 的类比。',
  summarize: '当前任务是概括知识库：只总结下方机器目录和代表页面中实际可见的主题，不声称领域完整覆盖；目录数字以给定 JSON 为准。请用 explanation 段落引用代表页面。',
  followup: '当前任务是追问：当前问题及本轮页面是事实依据，历史问答只帮助理解指代，不可引用历史答案。'
};

/**
 * 复刻 `ask.js` 作答消息的最小形状：意图指令 + 用户的问题 + 依据页标题。
 * @param {{ intent?: keyof typeof INSTRUCTIONS, question?: string, pages?: string[] }} [options]
 */
function askUser({ intent = 'fact', question = 'Runner 复位后是否必须重新自检？', pages = CONFLICT_PAGES } = {}) {
  const blocks = pages.map((id) => `## ${id}｜示例页｜Procedure｜可信`).join('\n\n');
  return [
    INSTRUCTIONS[intent],
    `用户的问题：${question}`,
    `以下是本轮可引用的知识页摘录：\n\n${blocks}`
  ].join('\n\n');
}

/** @param {string} user @returns {Promise<any>} */
async function askJson(user) {
  const llm = createMockLlm();
  const result = await llm.call({
    system: '你是本地知识库的问答助手。',
    messages: [{ role: 'user', content: user }]
  });
  assert.ok(result?.json, 'mock 应返回 JSON 对象');
  return result.json;
}

/** 解释/概括形态：explanation 非空、steps 为空、不返回 conflict 结构。 @param {any} json */
function assertExplanationOnly(json) {
  assert.equal(json.verdict, 'ok');
  assert.ok(Array.isArray(json.explanation) && json.explanation.length > 0, 'explanation 为空');
  assert.equal(json.steps.length, 0, '解释/概括不应退回 steps');
  assert.equal(json.conflicts, undefined, '解释/概括不应返回 conflicts');
  for (const item of json.explanation) {
    if (item.kind !== 'analogy') assert.ok(item.cite.length > 0, 'grounded 段落必须带 cite');
  }
}

test('fact：冲突双方都在依据里时输出 conflict', async () => {
  const json = await askJson(askUser({ intent: 'fact' }));
  assert.equal(json.verdict, 'conflict');
  assert.equal(json.conflicts.length, 1);
  assert.equal(json.conflicts[0].topic, CONFLICT_TOPIC);
  assert.deepEqual(
    [json.conflicts[0].a.id, json.conflicts[0].b.id].sort(),
    [...CONFLICT_PAGES].sort()
  );
  assert.ok(json.steps.length > 0, '事实冲突仍应给出两边页面的事实步骤');
});

test('followup：真实冲突仍输出 conflict', async () => {
  const json = await askJson(askUser({ intent: 'followup', question: '那 SOP 和案例为什么说法相反？' }));
  assert.equal(json.verdict, 'conflict');
  assert.ok(Array.isArray(json.conflicts) && json.conflicts.length > 0);
});

test('explain：冲突依据上仍输出 explanation，不退回 conflict', async () => {
  const json = await askJson(
    askUser({ intent: 'explain', question: '讲得通俗一些，为什么两页说法相反？' })
  );
  assertExplanationOnly(json);
});

test('summarize：冲突依据上仍输出 explanation，不退回 conflict', async () => {
  const json = await askJson(askUser({ intent: 'summarize', question: '这个知识库是什么内容的？' }));
  assertExplanationOnly(json);
});

test('insufficient：解释/概括问句要库内没有的数值时仍先判 insufficient', async () => {
  for (const intent of ['explain', 'summarize']) {
    const json = await askJson(
      askUser({ intent, question: '解释一下接入网关接入探针到寿后的更换力矩是多少？' })
    );
    assert.equal(json.verdict, 'insufficient', `${intent} 应判 insufficient`);
    assert.equal(json.steps.length, 0);
    assert.ok(json.missing.length > 0, 'missing 不能为空');
    assert.equal(json.explanation, undefined, '资料不足时不应再给解释段落');
    assert.equal(json.conflicts, undefined, '资料不足时不应报冲突');
  }
});

test('insufficient：事实/追问问句同样保持 insufficient（不被冲突依据带偏）', async () => {
  for (const intent of ['fact', 'followup']) {
    const json = await askJson(askUser({ intent, question: '缓存节点补脂用哪种缓存配额、加注量是多少？' }));
    assert.equal(json.verdict, 'insufficient', `${intent} 应判 insufficient`);
    assert.equal(json.steps.length, 0);
    assert.ok(json.missing.length > 0);
  }
});

test('explain：没有冲突依据时仍是 explanation 形态', async () => {
  const json = await askJson(
    askUser({
      intent: 'explain',
      question: '讲得通俗一些',
      pages: ['procedure/sop-latency']
    })
  );
  assertExplanationOnly(json);
});

test('insufficient：解释/概括在空依据时不回 ok，且不编造 explanation/conflicts', async () => {
  for (const intent of ['explain', 'summarize']) {
    const json = await askJson(askUser({ intent, question: '讲得通俗一些', pages: [] }));
    assert.equal(json.verdict, 'insufficient', `${intent} 空依据应判 insufficient`);
    assert.equal(json.steps.length, 0, '空依据不应给出步骤');
    assert.ok(Array.isArray(json.missing) && json.missing.length > 0, 'missing 不能为空');
    assert.equal(json.explanation, undefined, '空依据不应编造解释段落');
    assert.equal(json.conflicts, undefined, '空依据不应报冲突');
  }
});
