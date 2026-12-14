/**
 * ingest-write.eval.mjs — 完整写入（非 dry-run）的提示词评测。
 *
 * 对夹具 ①（矛盾案例）与 ③（含表格的检查记录）各跑一次真实 `ingest.run(path)`：
 *  - 写入页通过 validatePage；
 *  - 用到的脚注都有定义、且脚注 ID 在 sources 里；
 *  - 正文数字都能在资料原文（更新页另含原页面正文）里找到；
 *  - 正文链接都能解析到现有页面；
 *  - 冲突两边页面都写了 x-wiki-brain-conflicts；
 *  - index.md 与文件一致（scanBundle 无 index-drift）、log.md 有 Ingest 条目、manifest 有记录。
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import { scanBundle } from '../../lib/host/bundle.js';
import { validatePage } from '../../lib/host/wiki.js';
import { createRecorder, installIngestFixtures, withTempKb } from '../harness.mjs';
import { assert, missingNumbers, short, splitIngestErrors, stripLinks } from './_util.mjs';

const RUNS = [
  { file: '案例-2026-0703.md', label: '①矛盾案例', expectConflict: true },
  { file: '检查记录-2026-1128.md', label: '③检查记录', expectConflict: false }
];

/** `x-wiki-brain-conflicts[].with` → 页面 ID。 @param {unknown} value */
function conflictTarget(value) {
  return String(value ?? '')
    .trim()
    .replace(/^\.?\//, '')
    .replace(/\.md$/i, '');
}

/** @param {any} page */
function pageBody(page) {
  return page.body ?? '';
}

/**
 * @param {{ llm: any, log?: (line: string) => void }} context
 */
export async function run({ llm, log = () => {} }) {
  return withTempKb(
    async (ctx) => {
      await installIngestFixtures(ctx.root, RUNS.map((item) => item.file));
      const rec = createRecorder(llm);
      /** 写入前的页面正文：更新页允许保留原有数字。 @type {Map<string, string>} */
      const before = new Map(ctx.kb.bundle().pages.map((page) => [page.id, pageBody(page)]));

      /** @type {{ file: string, label: string, expectConflict: boolean, result: any, sourceText: string }[]} */
      const done = [];

      for (const spec of RUNS) {
        const sourceText = await fs.readFile(path.join(ctx.root, 'raw', spec.file), 'utf8');
        let result = null;
        let failure = null;
        try {
          result = await ctx.ingest.run(`raw/${spec.file}`);
        } catch (err) {
          failure = err;
        }
        done.push({ ...spec, result, sourceText });

        const planPages = result ? [...result.plan.create, ...result.plan.update] : [];
        const planIds = planPages.map((page) => page.id);
        const written = result?.written ?? [];

        await rec.check(`${spec.label} / 完整写入完成`, async () => {
          assert(!failure, `ingest.run 抛错：${failure?.code ?? ''} ${failure?.message ?? ''}`);
          assert(!result.skipped, '资料被跳过（hash 未变）');
          assert(planIds.length > 0, 'plan 为空');
          assert(written.length > 0, 'written 为空');
          // 非致命修复（工具自己兜住了）只打印；页面被拒 / 未知问题才算失败。
          const { fatal, benign } = splitIngestErrors(result);
          assert(fatal.length === 0, `errors 里有页面被拒或未知问题：${short(JSON.stringify(fatal))}`);
          if (benign.length) {
            log(`  ${spec.file}: 非致命修复 ${benign.length} 条（${benign.map((error) => error.code).join('、')}）`);
          }
          log(`  ${spec.file}: written=${written.length} tokens=${result.tokens?.input ?? 0}/${result.tokens?.output ?? 0}`);
          return (
            written.map((item) => `${item.id}(${item.op})`).join('、') +
            (benign.length ? `；非致命修复 ${benign.length} 条` : '')
          );
        });

        await rec.check(`${spec.label} / 写入页通过 validatePage`, async () => {
          const problems = [];
          for (const entry of written) {
            const page = ctx.kb.page(entry.id);
            if (!page) {
              problems.push(`${entry.id}（索引里找不到）`);
              continue;
            }
            const validation = validatePage(page);
            if (!validation.ok) {
              problems.push(`${entry.id}: ${validation.errors.map((error) => error.code).join(',')}`);
            }
          }
          assert(problems.length === 0, short(problems.join('；')));
          return `${written.length} 页全部通过`;
        });

        await rec.check(`${spec.label} / 脚注都有定义且 ID 在 sources 里`, async () => {
          const problems = [];
          let usedTotal = 0;
          for (const entry of written) {
            const page = ctx.kb.page(entry.id);
            if (!page) continue;
            const sourceIds = new Set((page.sources ?? []).map((source) => String(source.id)));
            const used = [...String(page.body).matchAll(/\[\^([^\]\n]+)\](?!:)/g)].map((match) => match[1]);
            usedTotal += used.length;
            for (const id of new Set(used)) {
              if (!sourceIds.has(id)) problems.push(`${entry.id} 的 [^${id}] 不在 sources`);
              else if (!Object.prototype.hasOwnProperty.call(page.footnotes ?? {}, id)) {
                problems.push(`${entry.id} 的 [^${id}] 没有文末定义`);
              }
            }
          }
          assert(problems.length === 0, short(problems.join('；')));
          return `共 ${usedTotal} 处脚注引用，全部有定义`;
        });

        await rec.check(`${spec.label} / 正文数字都能在资料原文找到`, async () => {
          const problems = [];
          for (const id of planIds) {
            const page = ctx.kb.page(id);
            if (!page) continue;
            const allowed = sourceText + '\n' + (before.get(id) ?? '');
            const missing = missingNumbers(stripLinks(pageBody(page)), allowed);
            if (missing.length > 0) problems.push(`${id}: ${missing.join('、')}`);
          }
          assert(problems.length === 0, short(problems.join('；')));
          return '未发现原文之外的数字';
        });

        await rec.check(`${spec.label} / 正文链接都能解析`, async () => {
          const bundle = ctx.kb.bundle();
          const problems = [];
          for (const id of planIds) {
            const page = ctx.kb.page(id);
            if (!page) continue;
            for (const link of page.links ?? []) {
              if (!link.target) continue;
              if (!bundle.byId.has(link.target)) problems.push(`${id} → ${link.target}`);
            }
          }
          assert(problems.length === 0, short(problems.join('；')));
          return '链接目标都存在';
        });

        if (spec.expectConflict) {
          await rec.check(`${spec.label} / 冲突两边页面都写了 x-wiki-brain-conflicts`, async () => {
            const bundle = ctx.kb.bundle();
            const withConflicts = planIds
              .map((id) => ctx.kb.page(id))
              .filter((page) => page && Array.isArray(page.conflicts) && page.conflicts.length > 0);
            assert(withConflicts.length > 0, '本批写入页里没有任何 x-wiki-brain-conflicts');

            const problems = [];
            for (const page of withConflicts) {
              for (const conflict of page.conflicts) {
                const targetId = conflictTarget(conflict.with);
                const target = bundle.byId.get(targetId);
                if (!target) {
                  problems.push(`${page.id} → ${targetId}（页面不存在）`);
                  continue;
                }
                const back = (target.conflicts ?? []).some(
                  (item) => conflictTarget(item.with) === page.id
                );
                if (!back) problems.push(`${page.id} ↔ ${targetId}（对方没有反向记录）`);
              }
            }
            assert(problems.length === 0, short(problems.join('；')));
            return withConflicts.map((page) => page.id).join('、');
          });
        }
      }

      await rec.check('index.md 与文件一致（无 index-drift）', async () => {
        const bundle = await scanBundle(ctx.root);
        const drift = (bundle.problems ?? []).filter((problem) => problem.code === 'index-drift');
        assert(drift.length === 0, `index-drift：${short(JSON.stringify(drift))}`);
        const indexText = await fs.readFile(path.join(ctx.root, 'index.md'), 'utf8');
        assert(indexText.trim() !== '', 'index.md 为空');
        return `${bundle.pages.length} 页，index 一致`;
      });

      await rec.check('log.md 有 Ingest 条目', async () => {
        const text = await fs.readFile(path.join(ctx.root, 'log.md'), 'utf8');
        const count = [...text.matchAll(/^\* \*\*Ingest\*\*/gm)].length;
        assert(count >= RUNS.length, `Ingest 条目只有 ${count} 条（期望 ≥ ${RUNS.length}）`);
        return `${count} 条 Ingest`;
      });

      await rec.check('manifest 记录了两次导入', async () => {
        const text = await fs.readFile(path.join(ctx.root, '.wiki-brain', 'manifest.json'), 'utf8');
        const manifest = JSON.parse(text);
        const problems = [];
        for (const spec of RUNS) {
          const record = manifest?.files?.[`raw/${spec.file}`];
          if (!record) problems.push(`${spec.file} 无记录`);
          else if (!/^sha256:[0-9a-f]{64}$/.test(String(record.hash))) problems.push(`${spec.file} 的 hash 非法`);
        }
        assert(problems.length === 0, short(problems.join('；')));
        return Object.keys(manifest.files).length + ' 条记录';
      });

      return { cases: rec.cases, tokens: Math.max(0, llm.usage().input + llm.usage().output) };
    },
    { suite: 'ingest-write', llm }
  );
}

export default { run };
