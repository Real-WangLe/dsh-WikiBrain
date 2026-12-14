/**
 * lint-deep 评测：深度检查能不能"找得出未标注的矛盾、不重复报告已标注的矛盾"。
 *
 * 语义（与 `DEEP_LINT_PROMPT` 一致）：
 *   - 快照 (a) 未标注：两页的冲突记录（frontmatter）与正文里"该分歧已登记为冲突"的句子都删掉
 *     → `deepLint` 必须报出这组冲突（指向这两页之一，topic 涉及自检/复位）。
 *   - 快照 (b) 已标注：两页原样（冲突已登记）→ `deepLint` 不得对同一 topic 重复报冲突。
 *
 * 快照用**聚焦小库**（只含这两页 + 根 index.md）。原因（真实跑分后的修订）：全库 40 页抽样时，
 * 模型会把 5 条建议的名额用在数值矛盾上（实测：命中率阈值、总线过压阈值两处），这组"程序合规分歧"
 * 反而不报；聚焦后考的是"能不能看出矛盾"本身，而不是"在 119 页里挑不挑得到它"。
 *
 * 另一个实测结论：默认推理档位下模型会把输出预算全花在推理上、给不出 JSON，
 * 所以 `deepLint` 用 `reasoningEffort: ['low']` + 8000 maxTokens + 截断翻倍重试 + 300s 超时。
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import { deepLint } from '../../lib/host/lint.js';
import { scanBundle } from '../../lib/host/bundle.js';
import { parsePage, serializePage, withConflicts, withContentHash } from '../../lib/host/wiki.js';
import { SAMPLE_KB_DIR, createRecorder, withTempKb } from '../harness.mjs';
import { assert, short } from './_util.mjs';

const A = 'procedure/sop-batch';
const B = 'case/incident-2026-0412';
const TOPIC = /自检|复位/;
/** 正文里声明"该分歧已登记为冲突"的句子（快照 a 要一并删掉）。 */
const REGISTERED_RE = /[^。！？\n]*已登记为冲突[^。！？\n]*[。！？]?/g;
const SAMPLE = 40;
const NOW = new Date('2026-12-09T12:00:00+08:00');

/** @param {string} id */
function pageRel(id) {
  return `${id}.md`;
}

/**
 * 包一层 llm，记下每次送给模型的 user 内容（用于验证采样覆盖）。
 * @param {any} llm
 * @param {string[]} seen
 */
function tap(llm, seen) {
  return {
    async call(options) {
      const result = await llm.call(options);
      seen.push(String(options?.messages?.[0]?.content ?? ''));
      return result;
    },
    selection: llm.selection
  };
}

/**
 * 造一个只含 A、B 两页的聚焦小库。`strip` 为真时去掉冲突登记（frontmatter + 正文句子）并重盖哈希。
 * @param {string} root
 * @param {string} name
 * @param {boolean} strip
 */
async function makeMini(root, name, strip) {
  const dir = path.join(root, '_mini', name);
  for (const id of [A, B]) await fs.mkdir(path.join(dir, path.dirname(id)), { recursive: true });
  await fs.copyFile(path.join(SAMPLE_KB_DIR, 'index.md'), path.join(dir, 'index.md'));
  for (const id of [A, B]) {
    const text = await fs.readFile(path.join(SAMPLE_KB_DIR, pageRel(id)), 'utf8');
    if (!strip) {
      await fs.writeFile(path.join(dir, pageRel(id)), text, 'utf8');
      continue;
    }
    const page = parsePage(text, { path: pageRel(id) });
    const body = page.body.replace(REGISTERED_RE, '');
    await fs.writeFile(path.join(dir, pageRel(id)), serializePage(withContentHash(withConflicts({ ...page, body }, []))), 'utf8');
  }
  return { dir, bundle: await scanBundle(dir, { now: NOW }) };
}

/**
 * @param {{ llm: any, log?: (line: string) => void }} context
 */
export async function run({ llm, log = () => {} }) {
  return withTempKb(
    async (ctx) => {
      const rec = createRecorder(llm);

      // ---------------------------------------------------------------- 快照 (a) 未标注
      const miniA = await makeMini(ctx.root, 'a', true);
      const seenA = [];
      /** @type {any} */
      let resultA = null;
      /** @type {any} */
      let failureA = null;
      try {
        resultA = await deepLint({ bundle: miniA.bundle, llm: tap(llm, seenA), sample: SAMPLE });
      } catch (err) {
        failureA = err;
      }
      const contextA = seenA[0] ?? '';

      await rec.check('快照 a / 准备：未标注、两页都在上下文里', async () => {
        assert(!failureA, `deepLint 抛错：${failureA?.code ?? ''} ${failureA?.message ?? ''}`);
        const remaining = [A, B].map((id) => miniA.bundle.byId.get(id)?.conflicts?.length ?? 0);
        assert(remaining.every((count) => count === 0), '快照 a 准备失败：conflicts 没清干净');
        assert(contextA.includes(`### ${A}｜`), `给模型的摘录里没有 ${A}`);
        assert(contextA.includes(`### ${B}｜`), `给模型的摘录里没有 ${B}`);
        assert(!contextA.includes('已有冲突：'), '快照 a 的摘录里仍有「已有冲突」标记');
        assert(!contextA.includes('已登记为冲突'), '快照 a 的正文里仍有「已登记为冲突」的句子');
        return `聚焦小库 ${miniA.bundle.pages.length} 页，上下文 ${contextA.length} 字符`;
      });

      await rec.check('快照 a / 找得出未标注的冲突', async () => {
        assert(resultA, 'deepLint 没有结果');
        const suggestions = Array.isArray(resultA.suggestions) ? resultA.suggestions : [];
        log(`  快照 a 建议 ${suggestions.length} 条`);
        // 判据：必须同时指向这两页（之一）且**说的是自检/复位这件事**。
        // 关键词允许出现在 topic 或 detail 里——模型有时把争点写进 topic（「Runner 复位后是否需要重新自检」），
        // 有时写成「恢复不良处置与上线条件」而把「复位后自检」放进 detail；
        // 前者后者都是找对了，卡 topic 里的字面词只会让评分随措辞抖动。
        const hit = suggestions.find(
          (item) =>
            item.kind === 'conflict' &&
            Array.isArray(item.pages) &&
            (item.pages.includes(A) || item.pages.includes(B)) &&
            TOPIC.test(`${item.topic ?? ''}\n${item.detail ?? ''}`)
        );
        assert(hit, `没有指向 ${A}/${B} 且涉及自检/复位的 conflict 建议：${short(JSON.stringify(suggestions))}`);
        return `topic=${short(hit.topic, 80)} pages=${hit.pages.join('、')}`;
      });

      // ---------------------------------------------------------------- 快照 (b) 已标注
      const miniB = await makeMini(ctx.root, 'b', false);
      const seenB = [];
      /** @type {any} */
      let resultB = null;
      /** @type {any} */
      let failureB = null;
      try {
        resultB = await deepLint({ bundle: miniB.bundle, llm: tap(llm, seenB), sample: SAMPLE });
      } catch (err) {
        failureB = err;
      }
      const contextB = seenB[0] ?? '';

      await rec.check('快照 b / 准备：已标注、两页都在上下文里', async () => {
        assert(!failureB, `deepLint 抛错：${failureB?.code ?? ''} ${failureB?.message ?? ''}`);
        const marked = [A, B].map((id) => miniB.bundle.byId.get(id)?.conflicts?.length ?? 0);
        assert(marked.every((count) => count > 0), '快照 b 准备失败：conflicts 没标注');
        assert(contextB.includes(`### ${A}｜`), `给模型的摘录里没有 ${A}`);
        assert(contextB.includes(`### ${B}｜`), `给模型的摘录里没有 ${B}`);
        assert(contextB.includes('已有冲突：'), '摘录里没有「已有冲突」标记，无法验证"不重复报告"');
        return `聚焦小库 ${miniB.bundle.pages.length} 页，上下文 ${contextB.length} 字符`;
      });

      await rec.check('快照 b / 不重复报告已标注的同一冲突', async () => {
        assert(resultB, 'deepLint 没有结果');
        const suggestions = Array.isArray(resultB.suggestions) ? resultB.suggestions : [];
        log(`  快照 b 建议 ${suggestions.length} 条`);
        // 已登记的争点是「Runner 复位后是否需要重新自检」：只有 topic 仍围绕"自检"的才算重复报告。
        // （实测模型会报出另一个**不同**的矛盾——"恢复不良是否可用 Runner 复位"——那是新发现，不算重复。）
        const suspicious = suggestions.filter(
          (item) =>
            item.kind === 'conflict' &&
            /自检/.test(String(item.topic ?? '')) &&
            Array.isArray(item.pages) &&
            (item.pages.includes(A) || item.pages.includes(B))
        );
        assert(suspicious.length === 0, `仍对同一 topic 重复报冲突：${short(JSON.stringify(suspicious))}`);
        return `建议 ${suggestions.length} 条，无围绕"自检"的重复冲突`;
      });

      return { cases: rec.cases, tokens: Math.max(0, llm.usage().input + llm.usage().output) };
    },
    { suite: 'lint-deep', llm }
  );
}
