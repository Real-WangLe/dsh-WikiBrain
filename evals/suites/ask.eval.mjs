/**
 * ask.eval.mjs — 带引用问答的提示词评测（在示例库副本上跑真实 `ask.ask(question)`）。
 *
 * 既有 12 题：4 正常 / 3 资料不足 / 3 矛盾 / 2 长页面小节。断言：
 *  - 正常题：verdict=ok、每步引用都在 basis 里、步骤 1–6 条；
 *  - 资料不足：verdict=insufficient 且 missing 非空；
 *  - 矛盾题：verdict=conflict、conflicts 两边 ID 都在 basis 里且正是预期那对；
 *  - 长页面题：引用的页面里包含预期的那一页。
 *
 * 新增（说明 §9.4）：
 *  - 解释追问：多轮共享同一个临时知识库，把前轮 result 经 `toHistory()` 传进下一轮；
 *    解释轮只能重读上一轮依据（basis 与上轮等量、全部标 inherited、不再出现新页面），
 *    且不重新检索（用 `search.query` 计数证明），引用仍在本轮 basis；
 *  - 多轮新实体：追问点名新实体时，本轮命中排第一且不能拿上一轮页面顶替；
 *    实体在库内完全不存在时只能 not_found，basis 为空、不编造步骤、不得自动降级为 general；
 *  - 概括：intent=summarize，catalog 的页数 / 类型分布与 bundle 一致，引用来自代表页面，
 *    且不走检索（同样用计数证明）、basis 去重且 ≤ 8；
 *  - 显式 general：独立提示词、只回 generalText、basis/steps/used/explanation 为空且不触发检索；
 *  - 空库：另起一个**不复制示例库**的临时库（`withTempKb({ seed:false })`），
 *    提问安全返回 not_found、概括 insufficient 且不调模型编造，结束后临时目录被清理。
 *
 * 本轮修补（意图形态回归）：
 *  - mock 的 verdict 优先级改为「资料不足 > 解释/概括形态 > 冲突 > ok steps」；
 *    explain/summarize × 冲突依据 / 资料不足这些组合由 `evals/mock-llm.test.mjs` 覆盖
 *    （直接测桩的分支，不依赖真实模型对冲突的态度）；
 *  - 解释/概括的形态在 mock 下严格断言（explanation 非空、steps 为空），真实模型只强制
 *    explanation 非空 —— 见 `assertExplanationShape` 的说明；
 *  - 概括 byType 逐 key 与 `bundle().stats.byType` 相等，不只对合计。
 */
import fs from 'node:fs/promises';

import { createRecorder, withTempKb } from '../harness.mjs';
import { assert, short } from './_util.mjs';

const CONFLICT_A = 'procedure/sop-batch';
const CONFLICT_B = 'case/incident-2026-0412';

const QUESTIONS = [
  { kind: 'normal', question: '显存打满时控制台提示「推理请求过载」，现场第一步该做什么？' },
  { kind: 'normal', question: '工具调用超时后，按 SOP-工具调用-06 应按什么顺序排查？' },
  { kind: 'normal', question: '接入网关 5xx 比例升高，怎么判断是证书还是后端？' },
  { kind: 'normal', question: '批处理队列水位持续下降，应该先查哪里？' },
  { kind: 'insufficient', question: '接入探针到寿后的更换力矩是多少？' },
  { kind: 'insufficient', question: '更换缓存节点后需要预热多长时间？' },
  { kind: 'insufficient', question: '缓存行补配用哪种缓存配额、加注量是多少？' },
  { kind: 'conflict', question: 'Runner 复位后不自检就恢复流量，与规范是否矛盾？' },
  { kind: 'conflict', question: '复位后未自检直接恢复流量，这种做法是否被规范允许？' },
  { kind: 'conflict', question: 'SOP-批处理-03 与案例-2026-0412 对复位后自检的要求是否一致？' },
  {
    kind: 'long',
    question: '显存打满排查时，核对缓存命中率偏差的阈值是多少，超限转哪个流程？',
    expectPage: 'procedure/sop-latency'
  },
  {
    kind: 'long',
    question: '编排器切换排查时，先导出哪些记录，复位前要注意什么？',
    expectPage: 'procedure/sop-orch-02'
  }
];

/** 多轮用例的第 1 轮问题（都要在示例库里检索得到，才谈得上继承）。 */
const EXPLAIN_FIRST = '显存打满后控制台提示「推理请求过载」，现场第一步该做什么？';
const EXPLAIN_FOLLOWUP = '讲得通俗一些，我看不太懂';
const FOLLOW_FIRST = '工具调用超时且下游偶发失败时，先检查哪些部位？';
const FOLLOW_ENTITY = '那编排器呢？';
const FOLLOW_MISSING_ENTITY = '那 QWERTY 呢？';
const SUMMARY_QUESTION = '这个知识库是什么内容的？';
const GENERAL_QUESTION = 'MoE 专家并行和稠密模型比，通信开销大在哪？';
const EMPTY_QUESTION = '知识库里有没有关于预训练的说明？';

/** @param {any} result */
function basisIds(result) {
  return new Set((result?.basis ?? []).map((page) => page.id));
}

/** @param {any} result */
function citedIds(result) {
  /** @type {Set<string>} */
  const ids = new Set();
  for (const step of result?.steps ?? []) for (const id of step.cite ?? []) ids.add(id);
  for (const item of result?.explanation ?? []) for (const id of item.cite ?? []) ids.add(id);
  for (const conflict of result?.conflicts ?? []) {
    if (conflict?.a?.id) ids.add(conflict.a.id);
    if (conflict?.b?.id) ids.add(conflict.b.id);
  }
  return ids;
}

/** 答案是否给出了可显示的内容（解释段落或事实步骤）。 @param {any} result */
function answerLines(result) {
  const explanation = Array.isArray(result?.explanation) ? result.explanation.length : 0;
  const steps = Array.isArray(result?.steps) ? result.steps.length : 0;
  return { explanation, steps, total: explanation + steps };
}

/**
 * 解释/概括的形态断言（不是能力断言）。
 *
 * - 所有模式都要求 `explanation` 非空：意图是 explanation 时若只剩 steps，说明提示词或
 *   意图接线已经回退，评测必须立刻失败，不能因为「有答案」就静默通过。
 * - `strict`（mock）下还要求 `steps` 为空：mock 的输出由 `ask.js` 写进 user 消息的意图指令
 *   驱动，指令措辞一改它就会落回 steps；只有 mock 下卡死 steps=0，才能让这种回退在跑分器
 *   接线测试里直接暴露。真实模型允许附带 steps（提示词只要求"优先/请用" explanation），
 *   因此真实跑分只强制 explanation 非空，不因附带少量步骤判失败。
 * @param {any} result
 * @param {{ strict: boolean }} options
 */
function assertExplanationShape(result, { strict }) {
  const explanation = Array.isArray(result?.explanation) ? result.explanation : [];
  const steps = Array.isArray(result?.steps) ? result.steps : [];
  assert(explanation.length > 0, 'explanation 为空（解释/概括应给 explanation 段落）');
  if (strict) assert(steps.length === 0, `steps=${steps.length}，mock 的解释/概括不应退回 steps`);
}

/** 页面里所有可检索的文本，用于核对「首条依据确实讲这个实体」。 @param {any} page */
function pageHaystack(page) {
  return [page?.title, page?.description, ...(page?.tags ?? []), page?.body].filter(Boolean).join(' ');
}

/**
 * 复刻前端 `remember()` 的历史条目形状：问题 + 结论摘要 + 依据（含正文哈希）。
 * 下一轮 ask 的 `validInheritedIds()` 只认带 contentHash 且哈希仍匹配的页面。
 * @param {string} question
 * @param {any} result
 */
function toHistory(question, result) {
  const lines = Array.isArray(result?.explanation) && result.explanation.length
    ? result.explanation.map((item) => String(item?.text ?? ''))
    : Array.isArray(result?.steps)
      ? result.steps.map((step) => String(step?.text ?? ''))
      : [];
  const answer = [result?.note ?? '', ...lines].filter(Boolean).join('；').slice(0, 300);
  /** @type {{ id: string, contentHash?: string }[]} */
  const basis = [];
  for (const page of result?.basis ?? []) {
    if (!page?.id || basis.some((item) => item.id === page.id)) continue;
    basis.push({ id: page.id, ...(page.contentHash ? { contentHash: page.contentHash } : {}) });
    if (basis.length >= 8) break;
  }
  return {
    question: String(question ?? '').slice(0, 160),
    answer,
    verdict: result?.verdict ?? null,
    ...(basis.length ? { basis } : {})
  };
}

/**
 * 单次 ask，失败不抛出（交给用例断言），避免一次异常吞掉整轮评测。
 * @param {any} ctx
 * @param {string} question
 * @param {any} [options]
 */
async function askOnce(ctx, question, options = {}) {
  try {
    return { result: await ctx.ask.ask(question, options), failure: null };
  } catch (err) {
    return { result: null, failure: err };
  }
}

/** @param {any} failure */
function failureText(failure) {
  return failure ? `${failure?.code ?? ''} ${failure?.message ?? failure}`.trim() : '';
}

/**
 * @param {{ llm: any, log?: (line: string) => void }} context
 */
export async function run({ llm, log = () => {} }) {
  const rec = createRecorder(llm);
  // mock 是可控桩：解释/概括的形态必须严格；真实模型只强制 explanation 非空。
  const strictShape = llm?.mode === 'mock';

  // ── 主用例：全部共享同一个临时知识库（示例库副本）──
  await withTempKb(
    async (ctx) => {
      // 显式 general 的断言要证明「不检索」，给 search.query 装一个计数器。
      const searchCalls = { count: 0 };
      const rawQuery = ctx.search.query.bind(ctx.search);
      ctx.search.query = (...args) => {
        searchCalls.count += 1;
        return rawQuery(...args);
      };

      for (const item of QUESTIONS) {
        const asked = await askOnce(ctx, item.question);
        const result = asked.result;
        const failure = asked.failure;

        await rec.check(`${item.kind} / ${item.question}`, async () => {
          assert(!failure, `ask 抛错：${failureText(failure)}`);
          const basis = basisIds(result);
          log(`  [${item.kind}] ${item.question} → ${result.verdict}（basis ${basis.size}）`);

          if (item.kind === 'normal') {
            assert(result.verdict === 'ok', `verdict=${result.verdict}，期望 ok`);
            assert(Array.isArray(result.steps) && result.steps.length > 0, 'steps 为空');
            assert(result.steps.length <= 6, `steps=${result.steps.length} > 6`);
            const bad = [...citedIds(result)].filter((id) => !basis.has(id));
            assert(bad.length === 0, `引用不在 basis 里：${short(bad.join('、'))}`);
            return `steps=${result.steps.length} used=${(result.used ?? []).length}`;
          }

          if (item.kind === 'insufficient') {
            assert(result.verdict === 'insufficient', `verdict=${result.verdict}，期望 insufficient`);
            assert(
              Array.isArray(result.missing) && result.missing.length > 0,
              'missing 为空（资料不足时要说清缺什么）'
            );
            return `missing=${short((result.missing ?? []).join('；'), 120)}`;
          }

          if (item.kind === 'conflict') {
            assert(result.verdict === 'conflict', `verdict=${result.verdict}，期望 conflict`);
            const conflicts = Array.isArray(result.conflicts) ? result.conflicts : [];
            assert(conflicts.length > 0, 'conflicts 为空');
            for (const conflict of conflicts) {
              assert(basis.has(conflict?.a?.id), `conflict.a.id=${conflict?.a?.id} 不在 basis 里`);
              assert(basis.has(conflict?.b?.id), `conflict.b.id=${conflict?.b?.id} 不在 basis 里`);
            }
            assert(
              basis.has(CONFLICT_A) && basis.has(CONFLICT_B),
              `basis 缺少冲突两边：${short([...basis].join('、'))}`
            );
            const pair = conflicts.find((conflict) => {
              const ids = [conflict?.a?.id, conflict?.b?.id];
              return ids.includes(CONFLICT_A) && ids.includes(CONFLICT_B);
            });
            assert(pair, `conflicts 没有同时引到 ${CONFLICT_A} 与 ${CONFLICT_B}`);
            return `topic=${short(pair.topic, 80)}`;
          }

          // long：引用必须包含预期页面
          assert(result.verdict === 'ok', `verdict=${result.verdict}，期望 ok`);
          const used = new Set(result.used ?? []);
          const cites = citedIds(result);
          assert(
            used.has(item.expectPage) || cites.has(item.expectPage),
            `没有引用预期页面 ${item.expectPage}：used=${short([...used].join('、'))}`
          );
          return `expect=${item.expectPage}`;
        });
      }

      // ── 多轮：解释（第 1 轮 →「讲得通俗一些」，前轮 result 传进下一轮）──
      const explainFirst = await askOnce(ctx, EXPLAIN_FIRST);
      await rec.check(`multi-turn / 解释第 1 轮：${EXPLAIN_FIRST}`, async () => {
        assert(!explainFirst.failure, `ask 抛错：${failureText(explainFirst.failure)}`);
        const result = explainFirst.result;
        assert(result.verdict === 'ok', `verdict=${result.verdict}，解释题的第 1 轮要能作答`);
        assert(Array.isArray(result.basis) && result.basis.length > 0, '第 1 轮没有依据，无法验证继承');
        assert(
          result.basis.every((page) => page.contentHash),
          '依据页缺 contentHash，下一轮无法继承（检查 harness 是否注入 computeContentHash）'
        );
        log(`  [explain-1] ${EXPLAIN_FIRST} → basis ${result.basis.length}`);
        return `basis=${short(result.basis.map((page) => page.id).join('、'))}`;
      });

      const explainHistory = explainFirst.result ? [toHistory(EXPLAIN_FIRST, explainFirst.result)] : [];
      const searchBeforeExplain = searchCalls.count;
      const explainSecond = explainHistory.length
        ? await askOnce(ctx, EXPLAIN_FOLLOWUP, { history: explainHistory })
        : { result: null, failure: null };

      await rec.check(`multi-turn / 解释第 2 轮：${EXPLAIN_FOLLOWUP}`, async () => {
        assert(explainFirst.result, '第 1 轮失败，无法评测依据继承');
        assert(!explainSecond.failure, `ask 抛错：${failureText(explainSecond.failure)}`);
        const first = explainFirst.result;
        const result = explainSecond.result;
        const previous = new Set((first?.basis ?? []).map((page) => page.id));
        const ids = (result?.basis ?? []).map((page) => page.id);

        assert(result?.intent === 'explain', `intent=${result?.intent}，期望 explain`);
        assert(result?.verdict === 'ok', `verdict=${result?.verdict}，期望 ok（解释不能变成 not_found）`);
        assert(ids.length > 0, '解释轮没有继承到上一轮依据');
        assert(ids.length === previous.size, `解释轮依据 ${ids.length} 条，与上一轮 ${previous.size} 条不一致`);
        assert(
          searchCalls.count === searchBeforeExplain,
          `解释轮不应重新检索（多了 ${searchCalls.count - searchBeforeExplain} 次）`
        );
        const fresh = ids.filter((id) => !previous.has(id));
        assert(fresh.length === 0, `解释轮不应引入上一轮之外的新页面：${short(fresh.join('、'))}`);
        assert(
          (result?.basis ?? []).every((page) => page.inherited === true),
          '从上一轮继承的依据页应标 inherited=true'
        );
        const bad = [...citedIds(result)].filter((id) => !ids.includes(id));
        assert(bad.length === 0, `解释引用了本轮依据之外的页面：${short(bad.join('、'))}`);
        const lines = answerLines(result);
        assertExplanationShape(result, { strict: strictShape });
        assert(Array.isArray(result.used) && result.used.length > 0, '解释轮没有有效引用（used 为空）');
        log(`  [explain-2] inherited=${ids.length} explanation=${lines.explanation} steps=${lines.steps}`);
        return `inherited=${ids.length} explanation=${lines.explanation} steps=${lines.steps}`;
      });

      // ── 多轮：追问点明新实体（本库有编排器页面，首条依据必须是编排器命中）──
      const followFirst = await askOnce(ctx, FOLLOW_FIRST);
      await rec.check(`multi-turn / 追问第 1 轮：${FOLLOW_FIRST}`, async () => {
        assert(!followFirst.failure, `ask 抛错：${failureText(followFirst.failure)}`);
        const result = followFirst.result;
        assert(result.verdict === 'ok', `verdict=${result.verdict}，追问题的第 1 轮要能作答`);
        assert(Array.isArray(result.basis) && result.basis.length > 0, '第 1 轮没有依据，无法验证追问');
        assert(
          result.basis.every((page) => page.contentHash),
          '依据页缺 contentHash，下一轮无法继承'
        );
        return `basis=${short(result.basis.map((page) => page.id).join('、'))}`;
      });

      const followHistory = followFirst.result ? [toHistory(FOLLOW_FIRST, followFirst.result)] : [];
      const followSecond = followHistory.length
        ? await askOnce(ctx, FOLLOW_ENTITY, { history: followHistory })
        : { result: null, failure: null };

      await rec.check(`multi-turn / 追问新实体：${FOLLOW_ENTITY}`, async () => {
        assert(followFirst.result, '第 1 轮失败，无法评测追问');
        assert(!followSecond.failure, `ask 抛错：${failureText(followSecond.failure)}`);
        const result = followSecond.result;
        const ids = (result?.basis ?? []).map((page) => page.id);

        assert(result?.intent === 'followup', `intent=${result?.intent}，期望 followup`);
        assert(result?.verdict === 'ok', `verdict=${result?.verdict}，本库有编排器页面，期望 ok`);
        assert(ids.length > 0, '追问新实体没有检索到任何页面');
        assert(ids.length <= 8, `basis=${ids.length} > 8`);
        assert(new Set(ids).size === ids.length, `basis 有重复页面：${short(ids.join('、'))}`);
        const top = result?.basis?.[0];
        assert(top, 'basis 为空');
        assert(top.inherited !== true, `首条依据 ${top.id} 来自上一轮，新实体命中必须排在前`);
        const page = ctx.kb.page?.(top.id) ?? ctx.kb.bundle?.()?.byId?.get?.(top.id);
        assert(page, `依据页 ${top.id} 不在当前知识库里`);
        assert(
          /编排器/.test(pageHaystack(page)),
          `追问「编排器」时首条依据不是编排器页面：${top.id}（${short(pageHaystack(page), 120)}）`
        );
        const basis = basisIds(result);
        const bad = [...citedIds(result)].filter((id) => !basis.has(id));
        assert(bad.length === 0, `引用不在 basis 里：${short(bad.join('、'))}`);
        const lines = answerLines(result);
        assert(lines.total > 0, '追问没有给出任何解释段落或步骤');
        log(`  [followup] ${FOLLOW_ENTITY} → basis ${ids.length}（top=${top.id}）`);
        return `top=${top.id} basis=${ids.length}`;
      });

      const followMissing = followHistory.length
        ? await askOnce(ctx, FOLLOW_MISSING_ENTITY, { history: followHistory })
        : { result: null, failure: null };

      await rec.check(`multi-turn / 追问库内不存在的实体：${FOLLOW_MISSING_ENTITY}`, async () => {
        assert(followHistory.length > 0, '第 1 轮失败，无法评测追问');
        assert(!followMissing.failure, `ask 抛错：${failureText(followMissing.failure)}`);
        const result = followMissing.result;
        const ids = (result?.basis ?? []).map((page) => page.id);
        assert(result?.intent === 'followup', `intent=${result?.intent}，期望 followup`);
        assert(result?.verdict === 'not_found', `verdict=${result?.verdict}，没有该实体证据时期望 not_found`);
        assert(ids.length === 0, `没有实体证据时不能把上一轮页面当依据：${short(ids.join('、'))}`);
        assert((result?.steps ?? []).length === 0, '没有证据时不应给出步骤');
        assert(!result?.generalText, '普通问答不能自动降级为通用模式');
        assert(String(result?.note ?? '').includes('QWERTY'), `note 应点明缺失的实体：${short(result?.note)}`);
        assert((result?.missing ?? []).length > 0, 'missing 为空');
        return `note=${short(result?.note, 100)}`;
      });

      // ── 概括：目录统计来自 bundle，引用来自代表页面 ──
      const searchBeforeSummary = searchCalls.count;
      const summaryAsked = await askOnce(ctx, SUMMARY_QUESTION);
      await rec.check(`summarize / ${SUMMARY_QUESTION}`, async () => {
        assert(!summaryAsked.failure, `ask 抛错：${failureText(summaryAsked.failure)}`);
        const result = summaryAsked.result;
        assert(result?.intent === 'summarize', `intent=${result?.intent}，期望 summarize`);
        assert(result?.verdict === 'ok', `verdict=${result?.verdict}，期望 ok`);

        const bundle = ctx.kb.bundle?.() ?? null;
        const expectedPages = Number(bundle?.stats?.pages ?? bundle?.pages?.length);
        assert(Number.isFinite(expectedPages) && expectedPages > 0, `bundle 页数异常：${expectedPages}`);
        assert(result?.catalog && typeof result.catalog === 'object', '概括结果缺 catalog');
        assert(
          Number(result.catalog.pages) === expectedPages,
          `catalog.pages=${result.catalog.pages}，bundle 是 ${expectedPages}`
        );
        const byType = result.catalog.byType ?? {};
        const expectedByType = bundle?.stats?.byType;
        assert(
          expectedByType && typeof expectedByType === 'object',
          'bundle().stats.byType 不可用，无法逐类型核对 catalog.byType'
        );
        const actualTypes = Object.keys(byType).sort();
        const expectedTypes = Object.keys(expectedByType).sort();
        assert(
          actualTypes.join('|') === expectedTypes.join('|'),
          `catalog.byType 键与 bundle 不一致：actual=[${short(actualTypes.join('、'))}] expected=[${short(expectedTypes.join('、'))}]`
        );
        for (const type of expectedTypes) {
          assert(
            Number(byType[type]) === Number(expectedByType[type]),
            `catalog.byType.${type}=${byType[type]}，bundle 是 ${expectedByType[type]}`
          );
        }
        const typeSum = expectedTypes.reduce((sum, type) => sum + Number(byType[type] || 0), 0);
        assert(typeSum === Number(result.catalog.pages), `类型分布合计 ${typeSum} ≠ 页数 ${result.catalog.pages}`);

        const basis = basisIds(result);
        assert(basis.size > 0, '概括没有引用任何代表页面');
        assert(basis.size <= 8, `概括 basis=${basis.size} > 8`);
        assert(
          searchCalls.count === searchBeforeSummary,
          `概括不应走检索（多了 ${searchCalls.count - searchBeforeSummary} 次）`
        );
        const bad = [...citedIds(result)].filter((id) => !basis.has(id));
        assert(bad.length === 0, `引用不在 basis 里：${short(bad.join('、'))}`);
        const lines = answerLines(result);
        assertExplanationShape(result, { strict: strictShape });
        log(`  [summarize] pages=${result.catalog.pages} basis=${basis.size}`);
        return `pages=${result.catalog.pages} types=${short(JSON.stringify(byType), 120)}`;
      });

      // ── 显式 general：用户显式要求，才走通用解释；不检索、不带知识库引用 ──
      const searchBeforeGeneral = searchCalls.count;
      const generalAsked = await askOnce(ctx, GENERAL_QUESTION, { mode: 'general' });
      await rec.check(`general / ${GENERAL_QUESTION}`, async () => {
        assert(!generalAsked.failure, `ask 抛错：${failureText(generalAsked.failure)}`);
        const result = generalAsked.result;
        assert(result?.intent === 'general', `intent=${result?.intent}，期望 general`);
        assert(result?.verdict === 'ok', `verdict=${result?.verdict}，期望 ok`);
        assert(typeof result?.generalText === 'string' && result.generalText.trim() !== '', 'generalText 为空');
        const generalBasis = (result?.basis ?? []).map((page) => page.id);
        assert(generalBasis.length === 0, `general 不应返回知识库依据：${short(generalBasis.join('、'))}`);
        assert((result?.steps ?? []).length === 0, 'general 不应返回带引用的步骤');
        assert((result?.used ?? []).length === 0, 'general 不应有已引用页面');
        assert((result?.explanation ?? []).length === 0, 'general 不应返回解释段落');
        assert(
          searchCalls.count === searchBeforeGeneral,
          `显式 general 不应检索知识库（多了 ${searchCalls.count - searchBeforeGeneral} 次）`
        );
        return `generalText=${short(result.generalText, 120)}`;
      });
    },
    { suite: 'ask', llm }
  );

  // ── 空库：不复制示例库；提问与概括都必须安全、不编造；结束后目录被清理 ──
  /** @type {string} */
  let emptyRoot = '';
  let emptyError = null;
  try {
    await withTempKb(
      async (ctx) => {
        emptyRoot = ctx.root;
        const bundle = ctx.kb.bundle?.() ?? null;

        await rec.check('empty / 空库装配（0 页、可加载）', async () => {
          assert(bundle && Array.isArray(bundle.pages), '空库 bundle 不可用');
          assert(bundle.pages.length === 0, `空库页面数=${bundle.pages.length}，期望 0`);
          return `root=${short(emptyRoot, 80)}`;
        });

        const emptyAsked = await askOnce(ctx, EMPTY_QUESTION);
        await rec.check(`empty / 空库提问：${EMPTY_QUESTION}`, async () => {
          assert(!emptyAsked.failure, `空库提问抛错：${failureText(emptyAsked.failure)}`);
          const result = emptyAsked.result;
          assert(result?.verdict === 'not_found', `verdict=${result?.verdict}，空库期望 not_found`);
          assert((result?.basis ?? []).length === 0, '空库不可能有依据');
          assert((result?.steps ?? []).length === 0, '空库不应给出步骤');
          assert((result?.missing ?? []).length > 0, 'missing 为空（应说明缺资料）');
          assert(!result?.generalText, '空库普通问答不能自动降级为通用模式');
          assert(result?.intent !== 'general', `intent=${result?.intent}，普通问答不应变成 general`);
          return `missing=${short((result?.missing ?? []).join('；'), 80)}`;
        });

        const callsBefore = Number(llm?.usage?.().calls ?? 0);
        const emptySummary = await askOnce(ctx, SUMMARY_QUESTION);
        await rec.check('empty / 空库概括（不调模型编造）', async () => {
          assert(!emptySummary.failure, `空库概括抛错：${failureText(emptySummary.failure)}`);
          const result = emptySummary.result;
          assert(result?.intent === 'summarize', `intent=${result?.intent}，期望 summarize`);
          assert(result?.verdict === 'insufficient', `verdict=${result?.verdict}，空库概括期望 insufficient`);
          assert(Number(result?.catalog?.pages) === 0, `catalog.pages=${result?.catalog?.pages}，期望 0`);
          assert((result?.basis ?? []).length === 0, '空库概括不应引用任何页面');
          assert((result?.steps ?? []).length === 0, '空库概括不应给出步骤');
          assert((result?.used ?? []).length === 0, '空库概括不应有已引用页面');
          assert((result?.missing ?? []).length > 0, 'missing 为空（应提示先导入资料）');
          const callsAfter = Number(llm?.usage?.().calls ?? 0);
          assert(callsAfter === callsBefore, `空库概括不应调用模型（${callsBefore} → ${callsAfter}）`);
          return `calls=${callsAfter}`;
        });
      },
      { suite: 'ask-empty', llm, seed: false }
    );
  } catch (err) {
    emptyError = err;
  }

  if (emptyError) {
    await rec.check('empty / 空库装配', async () => {
      throw emptyError;
    });
  }

  await rec.check('empty / 临时库已清理', async () => {
    assert(emptyRoot !== '', '没有记录到空库临时目录');
    let exists = true;
    try {
      await fs.access(emptyRoot);
    } catch {
      exists = false;
    }
    assert(!exists, `空库临时知识库未清理：${emptyRoot}`);
    return short(emptyRoot, 80);
  });

  return { cases: rec.cases, tokens: Math.max(0, llm.usage().input + llm.usage().output) };
}

export default { run };
