/**
 * ingest-plan.eval.mjs — 规划阶段（dry-run）的提示词评测。
 *
 * 3 份夹具：① 与 SOP 结论矛盾的新案例、② 说明章节摘录、③ 含表格的检查记录。
 * 每份跑真实的 `ingest.run(path, { dryRun: true })`，检查计划质量：
 *  - 计划 ID 合法、目录与类型一致；
 *  - 矛盾资料被识别成冲突，且指向预期页面；
 *  - 计划里出现的数字都能在资料原文里找到；
 *  - links 只指向已存在或本批新建的页面；
 *  - 矛盾案例至少 create 一页 case/…。
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import { PAGE_TYPES, TYPE_DIRS, isValidPageId } from '../../lib/host/wiki.js';
import { INGEST_FIXTURES, createRecorder, installIngestFixtures, withTempKb } from '../harness.mjs';
import { assert, missingNumbers, short, splitIngestErrors } from './_util.mjs';

const CONFLICT_PAGE = 'procedure/sop-batch';
const CONFLICT_TOPIC = /自检|复位/;

/**
 * 计划里所有会落成"用户可见文字"的字段（数字核对范围）。
 * 不含 id / links：ID 由合法性单独检查，且 ID 里的日期不是"编造的数值"。
 * @param {any} page
 */
function planTexts(page) {
  const texts = [page.title, page.description];
  for (const conflict of Array.isArray(page.conflicts) ? page.conflicts : []) {
    texts.push(conflict.topic, conflict.claim, conflict.theirs);
  }
  return texts.filter(Boolean).join('\n');
}

/**
 * @param {{ llm: any, log?: (line: string) => void }} context
 */
export async function run({ llm, log = () => {} }) {
  return withTempKb(
    async (ctx) => {
      await installIngestFixtures(ctx.root);
      const rec = createRecorder(llm);
      const catalogIds = new Set(ctx.kb.bundle().pages.map((page) => page.id));

      for (const fixture of INGEST_FIXTURES) {
        const sourceText = await fs.readFile(path.join(ctx.root, 'raw', fixture.file), 'utf8');
        /** @type {any} */
        let result = null;
        /** @type {any} */
        let failure = null;
        try {
          result = await ctx.ingest.run(`raw/${fixture.file}`, { dryRun: true });
        } catch (err) {
          failure = err;
        }
        const pages = result ? [...result.plan.create, ...result.plan.update] : [];
        const planIds = new Set(pages.map((page) => page.id));

        await rec.check(`${fixture.file} / dry-run 成功且产出计划`, async () => {
          assert(
            !failure,
            `ingest.run 抛错：${failure?.code ?? ''} ${failure?.message ?? ''}` +
              (failure?.details ? `；校验详情：${short(JSON.stringify(failure.details), 600)}` : '')
          );
          assert(!result.skipped, '资料被跳过（manifest 里 hash 未变）');
          assert(pages.length > 0, 'plan.create + plan.update 为空');
          // 非致命修复（工具自己兜住了）只打印；页面被拒 / 未知问题才算失败。
          const { fatal, benign } = splitIngestErrors(result);
          assert(fatal.length === 0, `plan.errors 里有页面被拒或未知问题：${short(JSON.stringify(fatal))}`);
          if (benign.length) {
            log(`  ${fixture.file}: 非致命修复 ${benign.length} 条（${benign.map((error) => error.code).join('、')}）`);
          }
          log(`  ${fixture.file}: create=${result.plan.create.length} update=${result.plan.update.length}`);
          return (
            `create=${result.plan.create.length} update=${result.plan.update.length} conflicts=${result.plan.conflicts.length}` +
            (benign.length ? `；非致命修复 ${benign.length} 条` : '')
          );
        });

        await rec.check(`${fixture.file} / 计划 ID 合法且目录与类型一致`, async () => {
          assert(pages.length > 0, '没有计划页可检查');
          const bad = [];
          for (const page of pages) {
            if (!isValidPageId(page.id)) bad.push(`${page.id}（ID 非法）`);
            else if (!PAGE_TYPES.includes(page.type)) bad.push(`${page.id}（type=${page.type}）`);
            else if (page.id.split('/')[0] !== TYPE_DIRS[page.type]) {
              bad.push(`${page.id}（目录与 ${page.type} 不一致）`);
            }
          }
          assert(bad.length === 0, `非法计划页：${short(bad.join('；'))}`);
          return `${pages.length} 页全部合法`;
        });

        await rec.check(`${fixture.file} / links 只指向已存在或本批新建的页面`, async () => {
          const allowed = new Set([...catalogIds, ...planIds]);
          const bad = [];
          for (const page of pages) {
            for (const link of Array.isArray(page.links) ? page.links : []) {
              if (!allowed.has(link)) bad.push(`${page.id} → ${link}`);
            }
          }
          assert(bad.length === 0, `悬空链接：${short(bad.join('；'))}`);
          return `链接 ${pages.reduce((n, page) => n + (page.links?.length ?? 0), 0)} 条全部可解析`;
        });

        await rec.check(`${fixture.file} / 计划里的数字都能在原文找到`, async () => {
          const problems = [];
          for (const page of pages) {
            const missing = missingNumbers(planTexts(page), sourceText);
            if (missing.length > 0) problems.push(`${page.id}: ${missing.join('、')}`);
          }
          assert(problems.length === 0, `疑似编造的数字：${short(problems.join('；'))}`);
          return '未发现原文之外的数字';
        });

        if (fixture.expectConflict) {
          await rec.check(`${fixture.file} / 识别出与 SOP 的冲突并指向预期页面`, async () => {
            const conflicts = Array.isArray(result.plan.conflicts) ? result.plan.conflicts : [];
            assert(conflicts.length > 0, 'plan.conflicts 为空');
            const hit = conflicts.find((conflict) => {
              const pair = [conflict.a, conflict.b];
              return pair.includes(CONFLICT_PAGE) && CONFLICT_TOPIC.test(String(conflict.topic ?? ''));
            });
            assert(
              hit,
              `没有命中「${CONFLICT_PAGE} + topic≈自检」的冲突：${short(JSON.stringify(conflicts))}`
            );
            return `${hit.a} ↔ ${hit.b}：${hit.topic}`;
          });

          await rec.check(`${fixture.file} / 至少 create 一页 case/…`, async () => {
            const casePages = result.plan.create.filter((page) => page.id.startsWith('case/'));
            assert(casePages.length > 0, `create 里没有 case/ 页：${short(result.plan.create.map((p) => p.id).join('、'))}`);
            return casePages.map((page) => page.id).join('、');
          });
        }
      }

      return { cases: rec.cases, tokens: Math.max(0, llm.usage().input + llm.usage().output) };
    },
    { suite: 'ingest-plan', llm }
  );
}

export default { run };
