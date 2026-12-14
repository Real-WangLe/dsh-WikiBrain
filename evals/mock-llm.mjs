/**
 * mock-llm.mjs — `--mock` 模式下的桩 LLM。
 *
 * 目的**只是验证跑分器与断言接线**，不验证模型。它按系统提示词的特征识别阶段，
 * 从 user 消息里抄原文数字、从 system 的页面目录里挑合法 ID，产出与真实模型同形状的
 * 结果，让五套用例能跑完。它不是"标准答案"，真实跑分永远用 `createEvalClient`。
 *
 * 注意：`ask.js` 会把意图指令与用户问题原文放进作答消息；本桩按「意图指令 + 问句关键词 +
 * 依据页」选择 verdict（这样能把 ask 套件的接线跑通），不追求复刻模型对问题的理解。
 */

/** @param {unknown} value @returns {string} */
function str(value) {
  return value == null ? '' : String(value);
}

/** @param {unknown} messages */
function userText(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const parts = [];
  for (const message of list) {
    if (typeof message?.content === 'string') parts.push(message.content);
    else if (Array.isArray(message?.content)) {
      for (const part of message.content) if (part?.type === 'text') parts.push(str(part.text));
    }
  }
  return parts.join('\n');
}

/** @param {string} text @param {string} open @param {string} close */
function between(text, open, close) {
  const from = text.indexOf(open);
  if (from < 0) return '';
  const start = from + open.length;
  const to = text.indexOf(close, start);
  return to < 0 ? text.slice(start) : text.slice(start, to);
}

/** 去掉非数字、统一全角，用于"数字是否来自原文"的宽松比对。 @param {string} text */
function digitsOf(text) {
  return str(text)
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\D+/g, '');
}

/**
 * 从原文里挑几个 ≥2 位的数字 token（真实模型可抄的"安全数字"）。
 * @param {string} text
 * @param {number} limit
 */
function pickNumbers(text, limit = 3) {
  const digits = digitsOf(text);
  const out = [];
  for (const match of str(text).matchAll(/\d+(?:\.\d+)?/g)) {
    const token = match[0];
    if (token.replace(/\D+/g, '').length < 2) continue;
    if (!digits.includes(token.replace(/\D+/g, ''))) continue;
    if (!out.includes(token)) out.push(token);
    if (out.length >= limit) break;
  }
  return out;
}

/** @param {string} system 页面目录（id｜type｜title｜description） */
function catalogIds(system) {
  /** @type {string[]} */
  const ids = [];
  for (const match of str(system).matchAll(/^([a-z]+\/[a-z0-9][a-z0-9-]*)｜/gm)) ids.push(match[1]);
  return ids;
}

/** @param {string} system 领域词表（示例代码即可，不再写入页面） */
function domainIds(system) {
  /** @type {string[]} */
  const ids = [];
  for (const match of str(system).matchAll(/(?:^|、|\s)([A-Z][A-Z0-9]{1,7})\(/g)) ids.push(match[1]);
  return ids;
}

/** @param {string[]} candidates @param {string[]} existing @param {number} count */
function existingLinks(candidates, existing, count = 2) {
  const known = new Set(existing);
  const picked = candidates.filter((id) => known.has(id));
  for (const id of existing) {
    if (picked.length >= count) break;
    if (!picked.includes(id)) picked.push(id);
  }
  return picked.slice(0, count);
}

/** 统一的结果形状（与 createLlm 的返回值一致）。 */
function reply(json, promptChars) {
  const text = typeof json === 'string' ? json : JSON.stringify(json);
  return {
    text,
    json: typeof json === 'string' ? undefined : json,
    usage: {
      input: Math.max(0, Math.ceil(promptChars / 2)),
      output: Math.max(1, Math.ceil(text.length / 2))
    },
    finishKind: 'stop',
    truncated: false,
    attempts: 1
  };
}

/**
 * 规划阶段：抄原文数字、挑合法目录，矛盾案例产出 case 页 + 指向 SOP 的 conflict。
 * @param {{ system: string, user: string }} input
 */
function mockPlan({ system, user }) {
  const source = between(user, '原文开始', '原文结束');
  const sourceName = /资料文件名：(.+)/.exec(user)?.[1]?.trim() || 'fixture.md';
  const existing = catalogIds(system);
  const domains = domainIds(system);
  const digits = digitsOf(source);
  const stale = pickNumbers(source, 2);
  const conflicting = /无需重新自检|不必重新自检|不需要重新自检|不重新自检/.test(source);
  const numbersTail = stale.length > 0 ? `（原文示例值 ${stale.join('、')}）` : '';

  /** @type {any} */
  let page;
  if (conflicting) {
    const date = /(\d{4}-\d{4})/.exec(sourceName)?.[1] || '2026-0000';
    page = {
      op: 'create',
      id: `case/incident-${date}`,
      type: 'Case',
      title: `案例-${date} 复位后未自检直接恢复流量`,
      description: `一次复位后未重新自检即恢复流量、当次未复发的处置记录${numbersTail}。`,
      domain: domains.find((id) => id === 'BATCH') ?? domains[0] ?? null,
      links: existingLinks(['procedure/sop-batch', 'concept/batch-rel'], existing, 2),
      conflicts: [
        {
          with: 'procedure/sop-batch.md',
          topic: 'Runner 复位后是否需要重新自检',
          claim: '复位后无需重新自检，上电状态显示正常即可恢复流量。',
          theirs: '复位后必须重新自检，确认批处理队列水位建立后才能恢复流量。'
        }
      ]
    };
  } else if (sourceName.includes('检查记录')) {
    const date = /(\d{4}-\d{4})/.exec(sourceName)?.[1] || '2026-0000';
    page = {
      op: 'create',
      id: `case/insp-${date}`,
      type: 'Case',
      title: '检查记录：缓存节点水位与连接件力矩',
      description: `一次定期检查的逐项记录，含缓存行余量与力矩实测值${numbersTail}。`,
      domain: domains[0] ?? null,
      links: existingLinks(['entity/node', 'procedure/sop-node-08'], existing, 2),
      conflicts: []
    };
  } else {
    const year = /(20\d{2})/.exec(sourceName)?.[1] || '2023';
    page = {
      op: 'create',
      id: `concept/manual-${year}`,
      type: 'Concept',
      title: '说明摘录：日志管道维护要点',
      description: `一份运维说明章节的要点摘录，含过滤规则命中与复核周期${numbersTail}。`,
      domain: domains[0] ?? null,
      links: existingLinks(['entity/log-pipeline', 'concept/kv-cache-full'], existing, 2),
      conflicts: []
    };
  }

  return reply(
    {
      source: { id: `src-${digits.slice(0, 8) || 'fixture'}`, title: sourceName, resource: `/raw/${sourceName}` },
      pages: [page]
    },
    system.length + user.length
  );
}

/**
 * 写页阶段：从 user 里的「页面计划」抄 id/type/title，正文抄原文片段里的数字。
 * @param {{ system: string, user: string }} input
 */
function mockWrite({ system, user }) {
  /** @type {any} */
  let plan = null;
  const planMatch = /页面计划：\n(\{[\s\S]*?\n\})/.exec(user);
  if (planMatch) {
    try {
      plan = JSON.parse(planMatch[1]);
    } catch {
      plan = null;
    }
  }
  plan = plan && typeof plan === 'object' ? plan : {};
  const title = str(plan.title) || '未命名页面';
  const description = str(plan.description) || '示例页面';
  const excerpts = between(user, '原文相关片段：', '\n\n');
  const numbers = pickNumbers(excerpts, 2);
  const links = Array.isArray(plan.links) ? plan.links.map((id) => str(id)).filter(Boolean) : [];

  const lines = [`# ${title}`, '', description, ''];
  if (numbers.length > 0) {
    lines.push(`## 要点`, '');
    lines.push(`- 现场按示例值 ${numbers.join('、')} 执行，记录留存备查。`);
    lines.push('');
  }
  if (links.length > 0) {
    lines.push('## 相关页面', '');
    for (const id of links) lines.push(`- [${id}](../${id}.md)`);
    lines.push('');
  }
  lines.push('## 说明', '');
  lines.push('（--mock 模式生成的占位正文，只用于验证跑分器。）');

  return reply(
    {
      frontmatter: {
        description,
        tags: ['示例', '评测'],
        status: 'stable',
        sources: []
      },
      body: lines.join('\n')
    },
    system.length + user.length
  );
}

/**
 * 问答阶段：按优先级选 verdict（问题原文在 user 里，本桩只做关键词识别，不追求理解）：
 *   资料不足（问句要库内没有的数值） > 解释/概括的 explanation 形态 > 事实/追问的 conflict > ok steps。
 * `ask.js` 会把本轮意图指令写进 user 消息，桩按它选择答案形态；explain / summarize 即使
 * 撞上冲突依据也只给 explanation，fact / followup 才把「冲突双方都在依据里」判成 conflict。
 * @param {{ user: string }} input
 */
function mockAsk({ user }) {
  /** @type {string[]} */
  const ids = [];
  for (const match of str(user).matchAll(/^## (\S+?)｜/gm)) ids.push(match[1]);
  // 优先级 1：资料不足只看「用户的问题」，不要被检索上下文里顺带出现的词触发。
  // 桩只认这几类缺资料问句；但一旦命中，解释/概括也必须先判 insufficient，不能因为
  // 命中了几页（甚至同时命中冲突双方）就改口成 ok / conflict。
  const question = between(user, '用户的问题：', '\n') || user;
  if (/接入探针|预热|缓存配额/.test(question)) {
    return reply(
      {
        verdict: 'insufficient',
        steps: [],
        missing: ['检索到的页面没有给出该项的具体数值或作业要求'],
        note: '资料不足，无法给出可引用的结论。'
      },
      user.length
    );
  }

  // 优先级 2：解释/概括按意图出 explanation 段落 —— 即使本轮依据里恰好同时出现冲突双方，
  // 也不能退化成 conflict（那样会把「解释两个说法为什么不同」答成「两边冲突、无法回答」）。
  const wantsExplanation = /当前任务是通俗解释或改述|当前任务是概括知识库/.test(user);
  if (wantsExplanation && ids.length === 0) {
    // 空依据：不能因为意图是解释/概括就回 ok；真实 ask.js 在无条目时也不会调用模型，
    // 这里显式给出 insufficient，避免桩把「没有依据」洗成 ok。
    return reply(
      {
        verdict: 'insufficient',
        steps: [],
        missing: ['本轮没有可引用的依据页，无法解释或概括'],
        note: '没有依据，无法作答。'
      },
      user.length
    );
  }
  if (wantsExplanation) {
    const explanation = ids.slice(0, 3).map((id, index) => ({
      text: `用更直白的话说：第 ${index + 1} 处结论来自 ${id} 的记载。`,
      cite: [id],
      kind: 'grounded'
    }));
    explanation.push({ text: '可以把它想成照着说明逐项核对。', cite: [], kind: 'analogy' });
    return reply(
      {
        verdict: 'ok',
        steps: [],
        explanation,
        note: '依据本轮资料改写为通俗说法。'
      },
      user.length
    );
  }

  // 优先级 3：只有事实/追问才把「冲突双方都在依据里」判成 conflict。
  const both =
    ids.includes('procedure/sop-batch') && ids.includes('case/incident-2026-0412');

  if (both) {
    return reply(
      {
        verdict: 'conflict',
        steps: [
          { text: '规范要求复位后必须重新自检并确认水位建立。', cite: ['procedure/sop-batch'] },
          { text: '该案例记录复位后未自检直接恢复流量、当次未复发。', cite: ['case/incident-2026-0412'] }
        ],
        note: '两页对同一争点给出互斥做法，需专业组裁决。',
        conflicts: [
          {
            topic: 'Runner 复位后是否需要重新自检',
            a: { id: 'procedure/sop-batch', quote: '复位后必须重新自检，确认批处理队列水位建立后才能恢复流量。' },
            b: { id: 'case/incident-2026-0412', quote: '复位后未自检直接恢复流量，当次未复发。' }
          }
        ]
      },
      user.length
    );
  }

  const cited = ids.slice(0, 5);
  return reply(
    {
      verdict: 'ok',
      steps: cited.map((id, index) => ({ text: `按第 ${index + 1} 步参考 ${id} 的记载执行。`, cite: [id] })),
      note: '按检索到的页面组织答案。'
    },
    user.length
  );
}

/**
 * 显式通用模式：独立提示词，只回一段不带知识库引用的说明。
 * @param {{ user: string }} input
 */
function mockGeneral({ user }) {
  return reply(
    {
      text: '（mock 通用解释）专家并行把参数与 token 分散到不同设备，通信开销主要来自 token 路由的 all-to-all 交换，规模越大越明显。'
    },
    user.length
  );
}

/**
 * 深度 lint：只有上下文里**没有**「已有冲突」标注时，才对已知那组矛盾报冲突
 * （对应 DEEP_LINT_PROMPT 的"已标注的不要重复报告"）。快照 (a) 无标注 → 报；
 * 快照 (b) 有标注 → 不报，验证不重复报告那一侧。
 * @param {{ user: string }} input
 */
function mockLint({ user }) {
  const ids = [...str(user).matchAll(/^### (\S+?)｜/gm)].map((match) => match[1]);
  const knowsPair = ids.includes('procedure/sop-batch') && ids.includes('case/incident-2026-0412');
  if (!str(user).includes('已有冲突') && knowsPair) {
    return reply(
      {
        suggestions: [
          {
            kind: 'conflict',
            pages: ['procedure/sop-batch', 'case/incident-2026-0412'],
            topic: 'Runner 复位后是否需要重新自检',
            detail: '规范要求复位后重新自检，案例记录未自检即上线，两者做法互斥。'
          }
        ]
      },
      user.length
    );
  }
  return reply({ suggestions: [] }, user.length);
}

/** @param {unknown} bytes */
function pngSize(bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : bytes instanceof Uint8Array ? Buffer.from(bytes) : null;
  if (!buffer || buffer.length < 24) return null;
  if (buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

const VISION_ANSWERS = new Map([
  ['900x620', '控制台诊断画面：错误码 E0101，提示“显存打满”，请按推理专业流程处置。'],
  ['820x520', '设备铭牌：型号 DEMO-GPU-200，显存 80 GB，额定功耗 700 W。'],
  ['1000x680', '接线图：端子 X1-1、X1-2、X2-7，线号 101、102、103。'],
  ['900x600', '图片模糊，看不清具体内容，无法辨认型号与数值。'],
  ['780x560', '一张风景照片，有天空、建筑与树木，没有设备、错误码或铭牌信息。']
]);

/** @param {{ messages: unknown }} input */
function mockVision({ messages }) {
  const list = Array.isArray(messages) ? messages : [];
  for (const message of list) {
    if (!Array.isArray(message?.content)) continue;
    for (const part of message.content) {
      if (part?.type !== 'image') continue;
      const size = pngSize(part.attachment?.bytes);
      if (!size) continue;
      const answer = VISION_ANSWERS.get(`${size.width}x${size.height}`);
      if (answer) return reply(answer, 1200);
    }
  }
  return reply('看不清图片内容。', 1200);
}

/**
 * 创建 mock LLM。形状与 `createLlm()` 的返回值一致。
 * @returns {{ call: Function, selection: () => { provider: string, model: string }, mode: string }}
 */
export function createMockLlm() {
  const selection = () => ({ provider: 'mock', model: 'mock-llm' });

  async function call({ system = '', messages = [] } = {}) {
    const user = userText(messages);
    const promptChars = str(system).length + user.length;
    if (str(system).includes('资料编译器')) return mockPlan({ system: str(system), user });
    if (str(system).includes('页面写作者')) return mockWrite({ system: str(system), user });
    if (str(system).includes('通用知识解释')) return mockGeneral({ user });
    if (str(system).includes('问答助手')) return mockAsk({ user });
    if (str(system).includes('审稿人')) return mockLint({ user });
    if (str(system).includes('把图片转写')) return mockVision({ messages });
    return reply('（mock 没有匹配到已知提示词）', promptChars);
  }

  return { call, selection, mode: 'mock' };
}

export default createMockLlm;
