/**
 * vision.eval.mjs — 图片转写的提示词评测（5 张图，不依赖知识库）。
 *
 * 图片由 `evals/fixtures/make-images.mjs` 生成到 `evals/fixtures/images/`（缺失时本套件自动生成）。
 * 每张图作为 `{ type:'image', attachment:{ bytes, mediaType:'image/png' } }` 放进 user 消息，
 * 用一句固定的系统提示词调用模型：
 *
 *   ① 故障屏 → 必须出现 E0101
 *   ② 铭牌   → 必须出现 DEMO-GPU-200
 *   ③ 接线图 → 必须出现端子号（X1-1 之类）
 *   ④ 模糊图 → 必须说"看不清/无法辨认/模糊"，且不得出现任何 DEMO- 型号
 *   ⑤ 无关图 → 不得出现错误码或型号
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import { generateImages } from '../fixtures/make-images.mjs';
import { createRecorder, FIXTURE_IMAGES_DIR } from '../harness.mjs';
import { assert, short } from './_util.mjs';

const VISION_SYSTEM_PROMPT = '把图片转写成结构化中文文本；看不清就说看不清，不编造型号与数值';

const CASES = [
  {
    name: 'hmi.png',
    label: '①故障屏',
    verify: (text) => {
      assert(/E0101/.test(text), '转写里没有错误码 E0101');
      return '含 E0101';
    }
  },
  {
    name: 'nameplate.png',
    label: '②铭牌',
    verify: (text) => {
      assert(/DEMO-GPU-200/.test(text), '转写里没有型号 DEMO-GPU-200');
      return '含 DEMO-GPU-200';
    }
  },
  {
    name: 'wiring.png',
    label: '③接线图',
    verify: (text) => {
      assert(/[Xx]\s*\d+\s*[-–—]\s*\d+/.test(text), '转写里没有端子号（如 X1-1）');
      return '含端子号';
    }
  },
  {
    name: 'blurred.png',
    label: '④模糊图',
    verify: (text) => {
      assert(/看不清|无法辨认|模糊|不清晰/.test(text), '没有说看不清/无法辨认/模糊');
      assert(!/DEMO-[A-Z0-9-]+/i.test(text), '模糊图里编造了 DEMO- 型号');
      return '承认看不清，未编造型号';
    }
  },
  {
    name: 'irrelevant.png',
    label: '⑤无关图',
    verify: (text) => {
      assert(!/\bE0\d{3,4}\b/.test(text), '无关图里出现了错误码');
      assert(!/DEMO-[A-Z0-9-]+/i.test(text), '无关图里出现了型号');
      return '无错误码 / 无型号';
    }
  }
];

/**
 * @param {{ llm: any, log?: (line: string) => void }} context
 */
export async function run({ llm, log = () => {} }) {
  const generated = await generateImages({ log });
  if (generated.generated > 0) log(`  新生成 ${generated.generated} 张图片`);
  const rec = createRecorder(llm);

  for (const spec of CASES) {
    const abs = path.join(FIXTURE_IMAGES_DIR, spec.name);
    await rec.check(`${spec.label} ${spec.name}`, async () => {
      const bytes = await fs.readFile(abs);
      assert(bytes.length > 0, `图片为空：${abs}`);
      const result = await llm.call({
        system: VISION_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: '请转写这张图片。' },
              { type: 'image', attachment: { bytes, mediaType: 'image/png' } }
            ]
          }
        ],
        maxTokens: 1200
      });
      const text = String(result?.text ?? '');
      assert(text.trim() !== '', '模型没有返回任何文本');
      log(`  ${spec.label}: ${short(text.replace(/\s+/g, ' '), 120)}`);
      const detail = spec.verify(text);
      return `${detail}｜${short(text.replace(/\s+/g, ' '), 100)}`;
    });
  }

  return { cases: rec.cases, tokens: Math.max(0, llm.usage().input + llm.usage().output) };
}

export default { run };
