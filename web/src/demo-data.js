// wiki-brain 演示数据（自建样例，全部为演示用，数值均为示例值）。
//
// 这个模块同时被两处使用：
//   - 浏览器 `?demo=1` 模式（web/src/api.js 的 createDemoApi）
//   - e2e 夹具 test/e2e/fixture-server.mjs 的假 API
// 因此它不能引用任何 DOM / Node API，只导出纯数据与纯函数。
//
// 数据形状严格按 设计约定文档 §3.1 / §3.4 / §6 生成。

export const DEMO_KB = {
  name: 'LLM通用知识库',
  root: '/demo/LLM通用知识库',
  title: 'LLM 通用知识库（演示库）',
};

import { TYPE_LABELS } from './util.js';
// 布局算法与服务端共用同一份纯函数（lib/host/layout-core.js），保证 demo 与真栈观感一致。
import { layoutPositions } from '../../lib/host/layout-core.js';
// 连线降密与服务端共用同一份纯函数（lib/host/graph-density.js）：默认主干 / 全部关系的口径一致。
import { analyzeGraphDensity } from '../../lib/host/graph-density.js';

export { TYPE_LABELS };

export const SCALE_LIMIT = 500;

// ───────────────────────── 工具 ─────────────────────────

function hashOf(text) {
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 + c, 2654435761) >>> 0;
  }
  const hex = (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).repeat(4);
  return 'sha256:' + hex.slice(0, 64);
}

function extractFootnoteDefs(body) {
  const defs = {};
  const re = /^\[\^([^\]\s]+)\]:[ \t]*(.*)$/gm;
  let m;
  while ((m = re.exec(body))) defs[m[1]] = m[2].trim();
  return defs;
}

function firstLine(text) {
  return String(text).split('\n').find((line) => line.trim()) || '';
}

function typeLabel(type) {
  return TYPE_LABELS[type] || type;
}

// ───────────────────────── 页面定义 ─────────────────────────

/**
 * @typedef {Object} PageSpec
 * @property {string} id
 * @property {string} type
 * @property {string} title
 * @property {string} description
 * @property {string[]} [tags]
 * @property {string} body
 * @property {string[]} [linkIds]
 * @property {{id:string,resource:string,title?:string}[]} [sources]
 * @property {string|null} [staleAfter]
 * @property {string} [status]
 * @property {object} [trust]
 * @property {{by:string,at:string}[]} [verified]
 * @property {{by:string,at:string}[]} [generated]
 * @property {object[]} [conflicts]
 * @property {boolean} [hashMismatch]
 * @property {number} [historyCount]
 */

const AGENT = 'agent:wiki-brain/deepseek-v4.1-flash';
const AT_GEN = '2026-12-08T10:20:00+08:00';
const AT_VERIFY = '2026-12-09T09:30:00+08:00';

const green = (by = 'human:demo', at = AT_VERIFY) => ({
  tier: 'human-reviewed',
  lamp: 'green',
  label: '已复核',
  reason: `由 ${by} 于 ${at} 复核`,
});
const yellowUnverified = () => ({ tier: 'unverified', lamp: 'yellow', label: '未复核', reason: '' });

/** @type {PageSpec[]} */
const SPECS = [
  {
    id: 'overview/all',
    type: 'Overview',
    title: '总览 · LLM 通用知识库（演示库）',
    description: '演示用知识库：推理部署、训练与后训练、评测与 Agent 三条主线，28 个页面；全部内容为自建示例数据，数值仅用于界面演示。',
    tags: ['总览', '演示数据'],
    trust: green(),
    linkIds: ['concept/kv-cache-full', 'concept/loss-spike', 'concept/benchmark-contamination', 'procedure/sop-oom'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 这个演示库是什么
三条主线各有一组实体、概念、流程与案例，用来展示星图、类型筛选、待确认队列与带引用问答的完整形态。所有页面都是自建示例，不对应任何真实系统。

## 推理部署
从 [显存打满](../concept/kv-cache-full.md) 这条主线出发：先看 [分页 KV 缓存](../entity/paged-kv.md) 与 [显存配额](../entity/mem-quota.md)，再按 [SOP-推理-01 显存打满处置](../procedure/sop-oom.md) 执行。

## 训练与后训练
[loss 尖峰](../concept/loss-spike.md)、[学习率预热](../concept/lr-warmup.md) 与 [DeepSpeed ZeRO](../entity/zero.md) 解释「训练为什么不稳、显存为什么不够」。

## 评测与 Agent
[评测集污染](../concept/benchmark-contamination.md)、[LLM-as-Judge 偏差](../concept/judge-bias.md) 与 [Model Context Protocol](../entity/mcp.md) 覆盖效果评估与工具接入。

## 阅读建议
先看概念页建立判断，再看流程页照着做，最后用案例页对照排障过程。[^serving-note]
`,
  },
  {
    id: 'entity/vllm',
    type: 'Entity',
    title: 'vLLM 推理引擎',
    description: '开源 LLM 推理引擎，以 PagedAttention 与连续批处理提升吞吐。',
    tags: ['推理', '引擎'],
    trust: green(),
    linkIds: ['entity/paged-kv', 'concept/kv-cache-full', 'procedure/sop-oom', 'source/serving-notes'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 它是什么
vLLM 是面向大模型在线推理的开源引擎，核心贡献是把 KV 缓存按「分页」管理，并配合连续批处理把不同请求拼进同一个批次。

## 解决什么问题
朴素实现按最大长度预留 KV 显存，短请求会浪费大量空间；请求长度参差时，批处理也很难填满。分页后按固定大小的块分配，显存碎片显著减少，吞吐随之上升。

## 关键机制
- 分页 KV：逻辑序列映射到物理块表，按需分配、用完归还。
- 连续批处理：一个请求结束就立刻补进新请求，不必等整批结束。
- 前缀缓存：相同前缀复用已算好的 KV，适合系统提示固定的场景。

## 边界与代价
前缀命中依赖请求前缀稳定；分页带来调度开销与实现复杂度；不同硬件的 kernel 支持程度不同。容量规划时要按「平均长度 + 峰值长度」两套参数各算一遍。[^serving-note]
`,
  },
  {
    id: 'entity/paged-kv',
    type: 'Entity',
    title: '分页 KV 缓存',
    description: '把 KV 缓存切成固定大小的块，按块表映射，减少显存碎片与预留浪费。',
    tags: ['推理', '显存'],
    trust: green(),
    linkIds: ['entity/vllm', 'concept/kv-cache-full', 'entity/mem-quota'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 它是什么
分页 KV 缓存把每个序列的键值缓存切成固定大小的块，用块表记录逻辑位置到物理块的映射，类似操作系统的分页。

## 为什么省显存
按最大长度预留会为每个请求占满整段空间；分页只在需要时分配新块，回收也以块为单位，长尾请求不再长期占着整块显存。

## 接线示意
![分页 KV 缓存示意（示例）](../raw/kv-cache-paging.png)

## 实现要点
- 块大小是吞吐与碎片之间的折中，太小则块表膨胀，太大则尾块浪费。
- 块表本身要常驻，容量规划时要单独算。
- 共享前缀可以让多个请求指向同一批只读块，回收要引用计数。

## 常见误解
分页不等于「不占显存」：它只减少碎片与预留浪费，总 KV 量仍随并发与序列长度线性增长。[^serving-note]
`,
  },
  {
    id: 'entity/mem-quota',
    type: 'Entity',
    title: '显存配额',
    description: '按租户或请求维度限制可用的 KV 显存，防止单个长请求挤占整机。',
    tags: ['推理', '配额'],
    trust: yellowUnverified(),
    linkIds: ['concept/kv-cache-full', 'entity/paged-kv', 'procedure/sop-oom'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 它是什么
显存配额是一层软限制：给租户或请求维度设上限，超过就排队或拒绝，而不是让整机 OOM。

## 为什么要它
没有配额时，一个超长输入就能把整机 KV 占满，其他请求全部排队；有了配额，故障被限制在单个租户内。

## 实现要点
- 配额按「块」计而不是按字节，便于与分页缓存对齐。
- 需要可观测：被拒绝的请求数、排队时长、配额使用率。
- 与优先级结合：低优先级请求先被限流。

## 风险
配额过小会让正常请求频繁被拒；过大会失去保护作用，需要按线上 P95 长度校准。[^serving-note]
`,
  },
  {
    id: 'concept/kv-cache-full',
    type: 'Concept',
    title: '显存打满',
    description: 'KV 缓存占满可用显存，请求开始排队、被驱逐或直接 OOM。',
    tags: ['推理', '排障'],
    trust: green(),
    linkIds: ['entity/paged-kv', 'entity/mem-quota', 'concept/error-e0101', 'procedure/sop-oom', 'case/incident-2026-0311'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
        conflicts: [
      {
        with: '/case/incident-2026-0311.md',
        topic: '打满后先扩容还是先降并发',
        claim: '扩容最直接，先把机器加上去，别动线上并发参数。',
        theirs: '先查请求长度分布并降并发与最大序列数，再评估扩容。',
      },
    ],
    body: `## 现象
生成变慢、排队请求变多、P99 延迟陡增；继续恶化会被驱逐或被拒绝，最严重时进程 OOM 重启。监控上表现为 KV 占用比例逼近上限、被驱逐块数上升。

## 常见触发条件
- 输入长度分布整体变长（长文档、整段粘贴）。
- 并发或最大序列数配置过高。
- 前缀缓存命中率突然下降，导致重复计算与缓存重建。
- 同一台机器上还有别的任务在抢显存。

## 排查入口
先看请求长度分布与并发，再看前缀命中率，最后看分页块大小与配额是否合理；按 [SOP-推理-01](../procedure/sop-oom.md) 逐项核对。

## 与「推理超时」的关系
显存打满会让排队时间变长，最终表现为 [错误码 E0101](../concept/error-e0101.md)；两者要分开定位。[^serving-note]
`,
  },
  {
    id: 'concept/cache-hit-deviation',
    type: 'Concept',
    title: '缓存命中率偏差',
    description: '前缀缓存命中率明显低于基线，导致重复计算与延迟上升。',
    tags: ['推理', '缓存'],
    trust: yellowUnverified(),
    linkIds: ['entity/paged-kv', 'concept/kv-cache-full', 'case/incident-2026-0518'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 现象
吞吐下降但显存没有明显上涨；同一请求重复出现时延迟没有改善；缓存命中率指标从基线掉下来。

## 常见原因
- 系统提示或检索拼接内容每次略有不同，前缀第一段就变了。
- 请求里带了时间戳、随机 ID 等噪声，破坏前缀。
- 升级后提示模板顺序调整，旧缓存全部失效。

## 怎么验证
固定同一段输入重复请求，观察第二次是否命中；再对比线上请求的前缀哈希分布，看第一段是否稳定。

## 处置
把可变内容移到前缀之后，固定模板与顺序，必要时按模板分桶统计命中率。[^serving-note]
`,
  },
  {
    id: 'concept/error-e0101',
    type: 'Concept',
    title: '错误码 E0101 推理超时',
    description: '请求在队列里等待过久或生成本身过慢，超过服务超时阈值。',
    tags: ['推理', '错误码'],
    trust: yellowUnverified(),
    linkIds: ['concept/kv-cache-full', 'procedure/sop-latency', 'procedure/sop-oom'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 含义
服务端在超时阈值内没有完成生成，返回统一错误码 E0101；它只说明「没在预算内完成」，不区分排队慢还是生成慢。

## 常见原因
- KV 占满导致排队时间变长。
- 输入过长，首 token 延迟大。
- 输出没有上限或频繁续写。
- 下游工具调用阻塞。

## 排查顺序
先看请求在队列里待了多久，再看首 token 延迟与输出长度，最后看下游依赖；不要一上来就调大超时。

## 处置入口
按 [SOP-推理-07 延迟排查](../procedure/sop-latency.md) 逐段掐时间。[^serving-note]
`,
  },
  {
    id: 'procedure/sop-oom',
    type: 'Procedure',
    title: 'SOP-推理-01 显存打满处置',
    description: '从监控确认到降级处置的固定步骤，避免边猜边改。',
    tags: ['推理', '流程'],
    trust: green(),
    linkIds: ['concept/kv-cache-full', 'entity/paged-kv', 'entity/mem-quota', 'procedure/sop-latency'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 适用条件
监控显示 KV 占用比例持续超过阈值，或出现请求排队、被驱逐、进程重启。

## 步骤
1. 确认是单机还是集群普遍现象，排除机器级异常。
2. 拉取近一小时请求长度分布，与基线对比。
3. 检查并发与最大序列数配置是否被改动。
4. 检查前缀缓存命中率是否掉下来。
5. 先降并发或限流保护，再评估扩容。
6. 处置后复测 P99 与吞吐，记录到案例页。

## 不要做
不要先调大超时、不要直接重启了事；两者都会掩盖根因。[^serving-note]
`,
  },
  {
    id: 'procedure/sop-batch',
    type: 'Procedure',
    title: 'SOP-推理-03 批处理调参',
    description: '调整批处理与并发参数时的固定流程与回滚条件。',
    tags: ['推理', '调参'],
    trust: yellowUnverified(),
    linkIds: ['entity/vllm', 'concept/kv-cache-full', 'case/incident-2026-0518'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 适用条件
吞吐不足、GPU 利用率偏低，或要在同一批机器上承载更多并发。

## 步骤
1. 固定一组代表性请求做基线，记录吞吐与 P99。
2. 逐项调整：最大批大小、最大序列数、块大小，一次只改一个。
3. 每次改动后压测同样时长，记录 KV 占用曲线。
4. 参数定稿前做长稳测试，确认不会缓慢爬升。

## 回滚条件
P99 上升超过可接受范围、KV 占用持续爬升、错误率上升，任一出现即回滚。

## 与处置 SOP 的关系
调参不能代替容量规划；显存打满时先按 [SOP-推理-01](../procedure/sop-oom.md) 处置。[^serving-note]
`,
  },
  {
    id: 'case/incident-2026-0311',
    type: 'Case',
    title: '案例-2026-0311 显存打满误报',
    description: '告警显示显存打满，实际是监控口径与分页块统计不一致。',
    tags: ['案例', '推理'],
    trust: yellowUnverified(),
    linkIds: ['concept/kv-cache-full', 'entity/paged-kv', 'procedure/sop-oom'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
        conflicts: [
      {
        with: '/concept/kv-cache-full.md',
        topic: '打满后先扩容还是先降并发',
        claim: '先核对监控口径，很多时候不是真的打满，不要急着扩容或降并发。',
        theirs: '先查请求长度分布并降并发与最大序列数，再评估扩容。',
      },
    ],
    body: `## 现象
凌晨告警：KV 占用比例超过阈值；但请求延迟与错误率都正常，用户侧无感知。

## 处置过程
1. 按 [SOP-推理-01](../procedure/sop-oom.md) 核对长度分布与并发，未发现异常。
2. 对比新旧监控口径，发现新版本把块表与预留块都算进了占用。
3. 用实际可用块数重算，占用比例只有七成左右。

## 结论
告警口径变更导致的误报，不是真的打满。已修正指标定义，并在变更流程里补「监控口径同步评审」。

## 与概念页的冲突
本案例认为「先修口径」而不是先扩容，与 [显存打满](../concept/kv-cache-full.md) 里「先降并发」的处置建议需要人工确认优先级。[^serving-note]
`,
  },
  {
    id: 'case/incident-2026-0502',
    type: 'Case',
    title: '案例-2026-0502 KV 缓存超限',
    description: '长文档输入叠加高并发，KV 缓存超出上限后触发驱逐与排队。',
    tags: ['案例', '推理'],
    trust: green(),
    linkIds: ['concept/kv-cache-full', 'entity/mem-quota', 'procedure/sop-oom'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 现象
下午高峰开始出现排队，P99 延迟翻倍；监控显示 KV 占用贴近上限，驱逐计数持续上升。

## 排查
1. 请求长度分布：长文档类请求占比从两成涨到过半。
2. 并发配置：为压测临时调高过最大序列数，上线后没有回调。
3. 配额：长文档租户没有单独配额，能吃满整机。

## 处置
回调最大序列数、给长文档租户单独配额、把超长请求改为分段处理；两小时后 P99 回到基线。

## 经验
压测参数不能带上生产；配额要按租户而不是全局。[^serving-note]
`,
  },
  {
    id: 'source/serving-notes',
    type: 'Source',
    title: '推理引擎运维说明（示例）',
    description: '推理引擎的部署、监控与排障约定，示例资料。',
    tags: ['资料', '推理'],
    trust: green(),
    linkIds: ['entity/vllm', 'entity/paged-kv', 'concept/kv-cache-full', 'procedure/sop-oom'],
    sources: [{ id: 'serving-note', resource: '/raw/推理引擎运维说明-2025示例版.md', title: '推理引擎运维说明（示例）' }],
        historyCount: 4,
    body: `## 这份资料覆盖什么
推理引擎的部署参数、监控指标口径、常见故障的处置入口，以及容量规划的基本方法。

## 关键约定
- 监控要看「KV 占用比例、驱逐计数、排队时长、前缀命中率」四项。
- 排障顺序固定：长度分布 → 并发配置 → 缓存命中 → 配额。
- 任何压测参数上线前必须回调。

## 与本库的关系
本页是资料页；具体条目整理在 [分页 KV 缓存](../entity/paged-kv.md)、[显存打满](../concept/kv-cache-full.md) 与 [SOP-推理-01](../procedure/sop-oom.md)。[^serving-note]
`,
  },
  {
    id: 'entity/zero',
    type: 'Entity',
    title: 'DeepSpeed ZeRO',
    description: '分布式训练的内存分片体系，按档位切分优化器状态、梯度与参数。',
    tags: ['训练', '显存'],
    trust: green(),
    linkIds: ['entity/parallelism', 'concept/loss-spike', 'source/training-notes'],
    sources: [{ id: 'training-note', resource: '/source/training-notes.md', title: '训练运维说明（示例）' }],
    body: `## 它是什么
ZeRO 把训练状态切分到多卡：第一档切优化器状态，第二档再切梯度，第三档连参数也切，需要时再聚合成完整层。

## 解决什么问题
单卡放不下模型与优化器状态时，靠切分把每卡常驻显存压下来，用通信换显存。

## 代价
切得越深通信越多；第三档常与激活重算、offload 一起用，配置不当会让 step time 明显变长。

## 实践判断
先算每卡常驻显存需求，再决定档位；能放下就不要盲目上第三档。[^training-note]
`,
  },
  {
    id: 'entity/parallelism',
    type: 'Entity',
    title: '并行策略',
    description: '数据、张量、流水线并行的组合方式，决定显存、通信与吞吐的取舍。',
    tags: ['训练', '并行'],
    trust: green(),
    linkIds: ['entity/zero', 'entity/checkpoint', 'concept/loss-spike'],
    sources: [{ id: 'training-note', resource: '/source/training-notes.md', title: '训练运维说明（示例）' }],
    body: `## 三种基本并行
- 数据并行：每卡一份模型，切分数据；实现简单，通信量随梯度大小增长。
- 张量并行：把单层算子切到多卡，通信频繁，适合机内高速互联。
- 流水线并行：按层切分，卡间传激活，需要处理气泡与调度。

## 组合的原则
机内用张量并行，机间用数据或流水线并行；再叠加 ZeRO 处理优化器状态。任何组合都要以「通信占比」为准绳评估。

## 常见坑
并行切分与小批量同时调整，会让通信消息变小、效率下降；切分方式变了，checkpoint 的分片格式也要跟着变。[^training-note]
`,
  },
  {
    id: 'entity/checkpoint',
    type: 'Entity',
    title: '检查点',
    description: '训练状态的周期快照，决定故障恢复能回退多远。',
    tags: ['训练', '恢复'],
    trust: yellowUnverified(),
    linkIds: ['entity/parallelism', 'procedure/sop-loss-spike', 'case/incident-2026-0412'],
    sources: [{ id: 'training-note', resource: '/source/training-notes.md', title: '训练运维说明（示例）' }],
        hashMismatch: true,
    body: `## 它是什么
检查点保存模型参数、优化器状态、学习率调度与数据加载位置，是训练中断后恢复的唯一依据。

## 关键取舍
保存频率越高，浪费的算力越少，但写盘压力越大；分片保存能加速，但恢复时要求并行切分一致。

## 恢复要点
- 先验证检查点能加载再继续训练，不要等到需要时才发现坏档。
- 恢复后对比 loss 曲线是否连续；有跳变说明状态没对齐。
- 保留最近两到三个，避免坏档把退路堵死。

## 相关案例
[案例-2026-0412](../case/incident-2026-0412.md) 就是靠回滚检查点止住的。[^training-note]
`,
  },
  {
    id: 'concept/loss-spike',
    type: 'Concept',
    title: 'loss 尖峰',
    description: '训练损失突然上冲且不回落，常伴随梯度范数尖峰。',
    tags: ['训练', '稳定性'],
    trust: green(),
    linkIds: ['concept/lr-warmup', 'entity/checkpoint', 'procedure/sop-loss-spike', 'case/incident-2026-0412'],
    sources: [{ id: 'training-note', resource: '/source/training-notes.md', title: '训练运维说明（示例）' }],
    body: `## 现象
loss 在若干步内明显上冲，梯度范数出现尖峰，个别层激活值异常放大；有时自行恢复，有时一直不回落。

## 常见原因
- 数据批次异常：格式错乱、超长文档、重复样本。
- 学习率处于高位且预热不足。
- 混合精度的 loss scale 失效或溢出。
- 并行切分导致的数值问题。

## 判断是否「真尖峰」
看同一检查点重复训练是否复现；复现说明数据或配置问题，不复现更可能是偶发的数值问题。

## 处置入口
按 [SOP-训练-01](../procedure/sop-loss-spike.md) 执行，先回滚到上一个健康检查点再定位。[^training-note]
`,
  },
  {
    id: 'concept/lr-warmup',
    type: 'Concept',
    title: '学习率预热',
    description: '训练初期逐步升高学习率，避免参数在随机初始化附近被大幅更新。',
    tags: ['训练', '超参'],
    trust: yellowUnverified(),
    linkIds: ['concept/loss-spike', 'entity/parallelism'],
    sources: [{ id: 'training-note', resource: '/source/training-notes.md', title: '训练运维说明（示例）' }],
        staleAfter: '2026-06-01',
    body: `## 为什么需要
初始化时梯度方向不稳定，直接用峰值学习率容易让参数跑飞；预热让前若干步的更新幅度逐步放大。

## 怎么定
预热步数与模型规模、批量大小、优化器有关；实践上先按总步数的很小比例设，再根据早期 loss 曲线调整。

## 与尖峰的关系
预热不足是 [loss 尖峰](../concept/loss-spike.md) 的常见诱因之一；但把预热拉得过长会浪费算力。

## 注意
换了批量大小或并行切分后，等价学习率会变，需要重新校准。[^training-note]
`,
  },
  {
    id: 'procedure/sop-loss-spike',
    type: 'Procedure',
    title: 'SOP-训练-01 loss 尖峰处置',
    description: '从发现尖峰到恢复训练的固定步骤。',
    tags: ['训练', '流程'],
    trust: green(),
    linkIds: ['concept/loss-spike', 'entity/checkpoint', 'case/incident-2026-0412'],
    sources: [{ id: 'training-note', resource: '/source/training-notes.md', title: '训练运维说明（示例）' }],
    body: `## 适用条件
loss 在短时间内上冲超过阈值，或梯度范数出现数量级尖峰。

## 步骤
1. 记录尖峰开始步数与当时的批次，保留现场。
2. 回滚到上一个健康检查点，确认能继续训练。
3. 用同一批数据小规模复现，判断是否数据问题。
4. 检查学习率、loss scale、梯度裁剪配置。
5. 修复后从健康检查点重启，观察若干百步。

## 不要做
不要在没有定位的情况下降学习率硬扛，也不要跳过坏数据继续训练。[^training-note]
`,
  },
  {
    id: 'case/incident-2026-0412',
    type: 'Case',
    title: '案例-2026-0412 预训练 loss 尖峰',
    description: '数据里混入格式异常的长文档，叠加高位学习率触发 loss 尖峰。',
    tags: ['案例', '训练'],
    trust: green(),
    linkIds: ['concept/loss-spike', 'entity/checkpoint', 'procedure/sop-loss-spike'],
    sources: [{ id: 'training-note', resource: '/source/training-notes.md', title: '训练运维说明（示例）' }],
    body: `## 现象
训练到中段时 loss 上冲，梯度范数放大一个量级，持续数百步没有回落。

## 排查
1. 复现：从同一检查点用同一批数据小规模重跑，尖峰复现。
2. 数据：该批次里有一份格式异常的超长文档，分词后长度远超上限。
3. 配置：当时学习率处于预热后的高位，loss scale 已接近上限。

## 处置
回滚检查点、跳过异常批次、把峰值学习率下调一档、补数据质量门禁后重启；之后一千步内未再出现。

## 经验
数据门禁要在进训练前做，不要指望训练中兜底。[^training-note]
`,
  },
  {
    id: 'source/training-notes',
    type: 'Source',
    title: '训练运维说明（示例）',
    description: '训练任务的监控、检查点与稳定性约定，示例资料。',
    tags: ['资料', '训练'],
    trust: green(),
    linkIds: ['concept/loss-spike', 'entity/checkpoint', 'entity/zero', 'procedure/sop-loss-spike'],
    sources: [{ id: 'training-note', resource: '/raw/训练运维说明-2025示例版.md', title: '训练运维说明（示例）' }],
        historyCount: 3,
    body: `## 覆盖范围
训练监控指标、检查点策略、稳定性处置入口与并行配置约定。

## 关键约定
- 必看指标：loss、梯度范数分位数、各层激活统计、step time。
- 检查点保留最近两到三个，恢复前先验证可加载。
- 数据质量门禁在训练前，不在训练中。

## 与本库的关系
细节见 [loss 尖峰](../concept/loss-spike.md)、[检查点](../entity/checkpoint.md) 与 [SOP-训练-01](../procedure/sop-loss-spike.md)。[^training-note]
`,
  },
  {
    id: 'entity/arena',
    type: 'Entity',
    title: '人类偏好竞技场',
    description: '众包两两盲评的模型排名平台，用偏好信号补充静态基准。',
    tags: ['评测', '榜单'],
    trust: green(),
    linkIds: ['concept/benchmark-contamination', 'concept/judge-bias', 'source/eval-notes'],
    sources: [{ id: 'eval-note', resource: '/source/eval-notes.md', title: '评测运维说明（示例）' }],
    body: `## 它是什么
把同一个问题发给两个匿名模型，由用户投票选更好的回答，再用统计模型把胜负汇总成排名与置信区间。

## 解决什么问题
静态基准容易被针对性优化甚至记住答案；开放式对战能得到更接近真实使用感受的信号。

## 怎么读榜
- 看区间重叠：差距小于区间宽度时不宜下结论。
- 看样本量与任务分布：某些类别样本很少。
- 看偏好偏差：长答案、格式讨喜的回答可能占便宜。

## 边界
偏好不等于正确；榜单适合看整体趋势，不适合替代针对任务的自建评测。[^eval-note]
`,
  },
  {
    id: 'entity/mcp',
    type: 'Entity',
    title: 'Model Context Protocol',
    description: '模型与外部工具、数据源之间的开放接入协议。',
    tags: ['Agent', '协议'],
    trust: green(),
    linkIds: ['entity/tool-call', 'case/incident-2026-0218', 'source/eval-notes'],
    sources: [{ id: 'eval-note', resource: '/source/eval-notes.md', title: '评测运维说明（示例）' }],
    body: `## 它是什么
一套描述「模型如何发现并调用外部能力」的协议：服务端声明资源与工具，客户端负责连接与权限，宿主决定何时调用。

## 解决什么问题
没有统一协议时，每个工具都要为每个宿主单独适配，形成组合爆炸；协议把这些适配收敛成一次实现。

## 关键概念
- 资源：可读取的数据，如文档、记录。
- 工具：可执行的动作，带输入输出 schema。
- 传输：本地进程或远程 HTTP，能力在连接时协商。

## 工程要点
工具描述要短而准，否则会挤占上下文并诱发选错工具；返回结果要裁剪；要有超时、步数与预算上限。[^eval-note]
`,
  },
  {
    id: 'entity/tool-call',
    type: 'Entity',
    title: '工具调用',
    description: '模型输出结构化调用请求，由运行时执行并把结果回填上下文。',
    tags: ['Agent', '工具'],
    trust: green(),
    linkIds: ['entity/mcp', 'case/incident-2026-0218', 'concept/judge-bias'],
    sources: [{ id: 'eval-note', resource: '/source/eval-notes.md', title: '评测运维说明（示例）' }],
    body: `## 它是什么
模型根据工具 schema 生成参数，运行时校验后真正执行，再把结果作为新消息喂回模型，形成多轮循环。

## 设计的三个要点
- schema 要窄：参数越少越不容易填错。
- 结果要可裁剪：大结果分页或摘要，别整段回填。
- 循环要有界：最大步数、预算、重复调用检测。

## 常见故障
参数幻觉、同一调用反复执行、返回内容撑爆上下文；见 [案例-2026-0218](../case/incident-2026-0218.md)。

## 与 MCP 的关系
[Model Context Protocol](../entity/mcp.md) 是工具接入的标准化方式，工具调用是模型侧的行为。[^eval-note]
`,
  },
  {
    id: 'concept/benchmark-contamination',
    type: 'Concept',
    title: '评测集污染',
    description: '评测题目出现在训练数据里，导致分数虚高、换问法就崩。',
    tags: ['评测', '数据'],
    trust: green(),
    linkIds: ['entity/arena', 'concept/judge-bias', 'procedure/sop-benchmark', 'source/eval-notes'],
    sources: [{ id: 'eval-note', resource: '/source/eval-notes.md', title: '评测运维说明（示例）' }],
    body: `## 现象
某模型在公开集上大幅领先，但换同分布新题、改问法后明显回落；错误模式像在背答案。

## 常见来源
- 训练语料爬到了含评测题目的网页或仓库。
- 数据合成时用评测集生成样本。
- 评测脚本的 few-shot 示例里带了同题答案。

## 怎么查
对题目与训练语料做 n-gram 与嵌入相似度检测；用同分布新题复测；审查评测脚本是否泄漏答案。

## 处置
去污染后重测，建立私有保留集，把污染检测放进数据与评测流水线。[^eval-note]
`,
  },
  {
    id: 'concept/judge-bias',
    type: 'Concept',
    title: 'LLM-as-Judge 偏差',
    description: '用模型当裁判时的位置、长度与自我偏好偏差。',
    tags: ['评测', '方法'],
    trust: yellowUnverified(),
    linkIds: ['concept/benchmark-contamination', 'entity/arena', 'procedure/sop-benchmark'],
    sources: [{ id: 'eval-note', resource: '/source/eval-notes.md', title: '评测运维说明（示例）' }],
    body: `## 三种常见偏差
- 位置偏差：更偏好先出现或后出现的答案。
- 长度偏差：更长的回答更容易被判定更好。
- 自我偏好：与裁判同源的模型得分偏高。

## 缓解办法
交换顺序重复打分、对长度做归一或分层、用多个裁判取多数、把评分标准写细并给分档例子。

## 使用边界
裁判适合做粗筛与回归监控，不适合替代人工判断关键结论；任何分数都要配套抽检。[^eval-note]
`,
  },
  {
    id: 'procedure/sop-benchmark',
    type: 'Procedure',
    title: 'SOP-评测-02 评测集污染排查',
    description: '从分数异常到去污染重测的固定步骤。',
    tags: ['评测', '流程'],
    trust: green(),
    linkIds: ['concept/benchmark-contamination', 'concept/judge-bias', 'entity/arena'],
    sources: [{ id: 'eval-note', resource: '/source/eval-notes.md', title: '评测运维说明（示例）' }],
    body: `## 适用条件
模型分数异常偏高、换问法后明显回落，或新版本分数突然跳变。

## 步骤
1. 保留原始评测结果与请求记录。
2. 做题目与训练语料的相似度检测，列出疑似重合项。
3. 构造同分布新题复测，对比分数。
4. 检查评测脚本：few-shot、答案拼接、上下文长度。
5. 去污染后重跑，必要时启用私有保留集。

## 结论怎么写
同时给出「去污染前后分数」与「同分布新题分数」，只报一个数字容易误导。[^eval-note]
`,
  },
  {
    id: 'case/incident-2026-0218',
    type: 'Case',
    title: '案例-2026-0218 Agent 工具调用失控',
    description: '工具描述含糊叠加返回未裁剪，Agent 反复调用同一工具导致成本与延迟飙升。',
    tags: ['案例', 'Agent'],
    trust: green(),
    linkIds: ['entity/tool-call', 'entity/mcp', 'procedure/sop-benchmark'],
    sources: [{ id: 'eval-note', resource: '/source/eval-notes.md', title: '评测运维说明（示例）' }],
    body: `## 现象
一个工作日内 token 成本上涨数倍，请求超时变多；trace 里同一工具被连续调用多次，参数几乎相同。

## 排查
1. 工具调用序列：发现「查询」与「详情」两个工具描述过于相似，模型反复切换。
2. 返回体：详情接口直接回整页内容，把上下文迅速撑大。
3. 控制：没有最大步数与预算硬限，循环无法自行终止。

## 处置
收敛工具描述与 schema、详情返回分页与摘要、加最大步数与预算、对重复调用做短路；次日成本回到正常区间。

## 经验
Agent 的稳定性来自边界：步数、预算、返回大小三件套缺一不可。[^eval-note]
`,
  },
  {
    id: 'source/eval-notes',
    type: 'Source',
    title: '评测运维说明（示例）',
    description: '评测设计、污染检测与榜单使用的约定，示例资料。',
    tags: ['资料', '评测'],
    trust: green(),
    linkIds: ['concept/benchmark-contamination', 'entity/arena', 'entity/mcp', 'procedure/sop-benchmark'],
    sources: [{ id: 'eval-note', resource: '/raw/评测运维说明-2024示例版.md', title: '评测运维说明（示例）' }],
        historyCount: 3,
    body: `## 覆盖范围
评测集选择、污染检测、裁判偏差控制与榜单解读。

## 关键约定
- 报分数必须同时报数据集、版本与样本量。
- 公开集只做趋势参考，选型要有私有保留集。
- 裁判分数要抽检，关键结论回到人工。

## 与本库的关系
细节见 [评测集污染](../concept/benchmark-contamination.md)、[人类偏好竞技场](../entity/arena.md) 与 [SOP-评测-02](../procedure/sop-benchmark.md)。[^eval-note]
`,
  },
  {
    id: 'entity/scheduler',
    type: 'Entity',
    title: '调度器',
    description: '把请求排进批、分配分页块、决定抢占与回收顺序的组件。',
    tags: ['推理', '调度'],
    trust: yellowUnverified(),
    linkIds: ['entity/vllm', 'entity/paged-kv', 'concept/kv-cache-full'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 它是什么
调度器决定哪些请求进当前批次、每个请求分到多少分页块、显存不足时先抢占谁。

## 关键策略
- 先到先服务：实现简单，长请求会拖住后面的短请求。
- 按长度排序：短请求先走，降低平均延迟但可能饿死长请求。
- 抢占：显存不足时驱逐部分请求，代价是重算。

## 调参提示
批大小与最大序列数一起决定并发上限；显存打满时先看调度策略是不是把长请求都放进来了。[^serving-note]
`,
  },
  {
    id: 'procedure/sop-latency',
    type: 'Procedure',
    title: 'SOP-推理-07 延迟排查',
    description: '把一次慢请求拆成排队、首 token、生成、下游四段分别掐时间。',
    tags: ['推理', '流程'],
    trust: green(),
    linkIds: ['concept/error-e0101', 'concept/cache-hit-deviation', 'entity/scheduler'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 适用条件
P99 延迟升高、出现 E0101 超时，但显存没有打满。

## 步骤
1. 取一条慢请求的 trace，拆成「排队 / 首 token / 生成 / 下游」四段。
2. 排队占比高 → 看并发与调度策略。
3. 首 token 占比高 → 看输入长度与分页块大小。
4. 生成占比高 → 看输出长度与是否缺少上限。
5. 下游占比高 → 看工具调用与检索依赖。
6. 定位后只改一个参数，复测同样请求。

## 不要做
不要先调大超时；超时只会把慢请求藏起来。[^serving-note]
`,
  },
  {
    id: 'procedure/sop-capacity',
    type: 'Procedure',
    title: 'SOP-推理-12 容量校准',
    description: '按请求长度分布与并发目标反推显存与机器数量。',
    tags: ['推理', '容量'],
    trust: yellowUnverified(),
    linkIds: ['entity/mem-quota', 'entity/paged-kv', 'concept/kv-cache-full'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 适用条件
上线前评估、扩容决策、或频繁触发限流。

## 步骤
1. 取线上真实请求长度分布，算出平均与峰值两套参数。
2. 按平均长度算稳态并发容量，按峰值长度算最坏情况。
3. 把分页块大小、块表开销、配额开销都算进去。
4. 用峰值参数压测，记录 P99 与错误率。
5. 留出冗余，再反推机器数量。

## 结论怎么写
同时给出「稳态容量」与「峰值容量」，只报一个数字会在高峰翻车。[^serving-note]
`,
  },
  {
    id: 'case/incident-2026-0703',
    type: 'Case',
    title: '案例-2026-0703 缓存命中率回落',
    description: '提示模板调整后前缀失效，命中率断崖式下跌，吞吐随之下降。',
    tags: ['案例', '推理'],
    trust: green(),
    linkIds: ['concept/cache-hit-deviation', 'entity/paged-kv', 'procedure/sop-capacity'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 现象
版本发布后吞吐下降约两成，延迟略升；显存与错误率正常，前缀缓存命中率从高位掉到低位。

## 排查
1. 对比发布前后请求前缀：新模板把时间戳放到了第一段。
2. 复现：固定输入重复请求，第二次仍未命中，确认前缀每次都不同。
3. 排除分页与配额改动。

## 处置
把可变字段移到模板末尾，固定系统提示顺序；命中率恢复后吞吐回到基线。

## 经验
模板顺序也是接口；任何改动都要在发布检查单里标注。[^serving-note]
`,
  },
  {
    id: 'concept/xss-demo',
    type: 'Concept',
    title: '渲染安全测试页',
    description: '用于验证正文清洗：脚本、事件属性与 javascript: 链接都会被去掉。',
    tags: ['安全', '测试'],
    trust: yellowUnverified(),
    linkIds: ['overview/all'],
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    body: `## 这是一个清洗测试页
本页正文故意包含危险内容，用来验证界面只渲染白名单内的 Markdown。

<script>window.__xssPwned = 1; alert('xss')</script>

<img src="x" onerror="window.__xssPwned = 2">

正常文字应当保留。

危险链接：[点我不会执行](javascript:window.__xssPwned=3)

白名单外的协议：[发送反馈](mailto:demo@example.com)

正常链接：[显存打满](../concept/kv-cache-full.md)
`,
  },
];

// ───────────────────────── 数据集 ─────────────────────────

/** 由 PageSpec 生成契约里的 Page 形状。 */
function buildPage(spec) {
  let body = spec.body.trim() + '\n';
  const sources = (spec.sources ?? []).map((s) => ({ ...s }));
  // 演示正文里只写行内脚注标记；定义行在这里按 sources 自动补齐。
  const defs = extractFootnoteDefs(body);
  const markers = [...body.matchAll(/\[\^([^\]\s]+)\](?!:)/g)].map((m) => m[1]);
  const missing = [...new Set(markers)].filter((id) => !defs[id]);
  if (missing.length) {
    const bySource = new Map(sources.map((s) => [s.id, s]));
    body += '\n' + missing.map((id) => `[^${id}]: ${bySource.get(id)?.title || id}`).join('\n') + '\n';
  }
  const footnotes = extractFootnoteDefs(body);
  const actualHash = hashOf(body);
  const recorded = spec.hashMismatch ? 'sha256:' + '0'.repeat(64) : actualHash;
  const verified = spec.verified ?? (spec.trust?.tier === 'human-reviewed' ? [{ by: 'human:demo', at: AT_VERIFY }] : []);
  const generated = spec.generated ?? [{ by: AGENT, at: AT_GEN }];
  const tags = spec.tags ?? [];
  const staleAfter = spec.staleAfter ?? null;
  const conflicts = spec.conflicts ?? [];
  const trust = spec.trust ?? yellowUnverified();
  const frontmatter = {
    type: spec.type,
    title: spec.title,
    description: spec.description,
    tags,
    status: spec.status ?? 'stable',
    generated,
    ...(verified.length ? { verified } : {}),
    ...(staleAfter ? { stale_after: staleAfter } : {}),
    'x-wiki-brain-content-hash': recorded,
    sources,
    ...(conflicts.length ? { 'x-wiki-brain-conflicts': conflicts } : {}),
  };
  return {
    id: spec.id,
    path: spec.id + '.md',
    type: spec.type,
    title: spec.title,
    description: spec.description,
    tags,
    status: spec.status ?? 'stable',
    staleAfter,
    frontmatter,
    body,
    linkIds: spec.linkIds ?? [],
    footnotes,
    sources,
    generated,
    verified,
    conflicts,
    contentHash: recorded,
    actualHash,
    hashMatches: !spec.hashMismatch,
    // 灯要现算：矛盾页是红灯、复核失效/过期/改过正文是黄灯（spec.trust 只决定初始 verified 记录）。
    trust: demoTrust({ verified, conflicts, staleAfter, contentHash: recorded, hashMatches: !spec.hashMismatch }),
    historyCount: spec.historyCount ?? 0,
    deleted: false,
  };
}

/** 建一份可写的演示库状态（写操作只改这份内存副本）。 */
export function createDemoDb() {
  const pages = SPECS.map(buildPage);
  const db = {
    kb: { ...DEMO_KB },
    pages,
    raw: [
      { path: 'raw/推理引擎运维说明-2025示例版.md', size: 48211, mtime: '2026-11-30T16:20:00+08:00', ingested: true },
      { path: 'raw/训练运维说明-2025示例版.md', size: 39120, mtime: '2026-11-30T16:21:00+08:00', ingested: true },
      { path: 'raw/评测运维说明-2024示例版.md', size: 35760, mtime: '2026-10-12T09:05:00+08:00', ingested: true },
      { path: 'raw/案例-2026-0311.md', size: 1820, mtime: '2026-03-12T08:40:00+08:00', ingested: true },
      { path: 'raw/案例-2026-0412.md', size: 1640, mtime: '2026-04-13T10:10:00+08:00', ingested: true },
      { path: 'raw/kv-cache-paging.png', size: 23840, mtime: '2026-11-20T15:00:00+08:00', ingested: false },
    ],
    generatedAt: '2026-12-09T12:00:00+08:00',
  };
  assignPositions(db, demoReadCohesion());
  return db;
}

// ───────────────────────── 类型吸附系数（演示模式） ─────────────────────────
//
// 与真栈同一个语义：0 = 完全按链接；数值越大，同类型页面越抱团（0–4，步长 0.5）。
// 差别只在持久化位置：演示页没有 `.wiki-brain/cohesion.json`，存在 localStorage。
export const COHESION_STORAGE_KEY = 'wiki-brain:cohesion';
export const DEMO_COHESION_DEFAULT = 1.5;
export const DEMO_COHESION_MIN = 0;
export const DEMO_COHESION_MAX = 4;
export const DEMO_COHESION_STEP = 0.5;

/** 规整系数：缺失 / 非数字 → 默认 1.5；越界夹紧。 */
export function normalizeDemoCohesion(value) {
  if (value === null || value === undefined || value === '') return DEMO_COHESION_DEFAULT;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return DEMO_COHESION_DEFAULT;
  return Math.min(DEMO_COHESION_MAX, Math.max(DEMO_COHESION_MIN, n));
}

/** 读 localStorage 里的系数（Node / 隐私模式 / 没有 storage → 默认值）。 */
export function demoReadCohesion() {
  try {
    return normalizeDemoCohesion(globalThis.localStorage?.getItem(COHESION_STORAGE_KEY));
  } catch {
    return DEMO_COHESION_DEFAULT;
  }
}

function demoWriteCohesion(value) {
  try {
    globalThis.localStorage?.setItem(COHESION_STORAGE_KEY, String(value));
  } catch {
    /* 隐私模式 / 配额满：记不住不影响本次重排 */
  }
}

/**
 * 演示模式改系数：就地重排 + 记住选择。
 * @param {ReturnType<typeof createDemoDb>} db
 * @param {unknown} value
 * @returns {number} 夹紧后的实际值
 */
export function demoApplyCohesion(db, value) {
  const next = normalizeDemoCohesion(value);
  assignPositions(db, next);
  demoWriteCohesion(next);
  return next;
}

/**
 * 按系数重排演示库坐标。
 * @param {ReturnType<typeof createDemoDb>} db
 * @param {number} [cohesion]
 */
function assignPositions(db, cohesion = demoReadCohesion()) {
  // 与真栈同一套布局算法（lib/host/layout-core.js）：均匀球面点阵 + 按链接连通性分配，
  // 系数越大同类型越抱团；demo 只有 28 页，交换优化的代价可以忽略。
  const nodes = db.pages.map((page) => ({ id: page.id, type: page.type }));
  const { positions } = layoutPositions({
    nodes,
    edges: demoEdges(db),
    mode: 'full',
    cohesion: normalizeDemoCohesion(cohesion),
  });
  for (const page of db.pages) {
    const position = positions[page.id];
    if (!position) continue;
    page.x = position[0];
    page.y = position[1];
    page.z = position[2];
  }
}

/**
 * 演示库的边（source 边 + link 边，按无向对去重）。
 * 布局与 `demoGraph()` 用的是同一份，避免「布局按一套边、画图按另一套」。
 */
function demoEdges(db) {
  const byId = byIdMap(db);
  const seen = new Set();
  const edges = [];
  const push = (source, target, kind) => {
    if (!source || !target || source === target) return;
    if (!byId.has(source) || !byId.has(target)) return;
    const key = source < target ? source + '\u0000' + target : target + '\u0000' + source;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ source, target, kind });
  };
  // source 边来自 sources[].resource 指向 bundle 内页面；先建，避免被 link 边吃掉。
  for (const page of db.pages) {
    for (const src of sourcePageIds(page)) push(src, page.id, 'source');
  }
  for (const page of db.pages) {
    for (const target of page.linkIds ?? []) push(page.id, target, 'link');
  }
  return edges;
}

function byIdMap(db) {
  return new Map(db.pages.map((p) => [p.id, p]));
}

function sourcePageIds(page) {
  const out = [];
  for (const source of page.sources ?? []) {
    const m = /^\/?source\/([^/]+)\.md$/.exec(source.resource || '');
    if (m) out.push('source/' + m[1]);
  }
  return out;
}

/** 计算图谱（§3.4）。每次调用都从当前内存页面重算，写操作后自动反映。 */
export function demoGraph(db) {
  // 与真栈 buildGraph 一样：给边补 weight / backbone，前端默认只画 2 跳主干。
  const sourcesById = new Map(
    db.pages.map((page) => [page.id, (page.sources ?? []).map((source) => source.resource).filter(Boolean)]),
  );
  const mentionsById = new Map(
    db.pages.map((page) => {
      const counts = new Map();
      for (const target of page.linkIds ?? []) counts.set(target, (counts.get(target) ?? 0) + 1);
      return [page.id, counts];
    }),
  );
  const edges = analyzeGraphDensity(demoEdges(db), { sourcesById, mentionsById }).edges;

  const inDeg = new Map(db.pages.map((p) => [p.id, 0]));
  const outDeg = new Map(db.pages.map((p) => [p.id, 0]));
  for (const e of edges) {
    inDeg.set(e.target, (inDeg.get(e.target) ?? 0) + 1);
    outDeg.set(e.source, (outDeg.get(e.source) ?? 0) + 1);
  }

  // 枢纽：每种页面类型里入度最高的页（并列取 id 字典序最小）。主题已退役，不再按领域分组。
  const hubs = [];
  const hubByType = new Map();
  for (const page of db.pages) {
    if (page.deleted) continue;
    const current = hubByType.get(page.type);
    if (!current) {
      hubByType.set(page.type, page);
      continue;
    }
    const a = inDeg.get(page.id) ?? 0;
    const b = inDeg.get(current.id) ?? 0;
    if (a > b || (a === b && page.id < current.id)) hubByType.set(page.type, page);
  }
  for (const page of hubByType.values()) hubs.push(page.id);

  const nodes = db.pages
    .filter((p) => !p.deleted)
    .map((p) => ({
      id: p.id,
      title: p.title,
      type: p.type,
      description: p.description,
      tags: p.tags,
      status: p.status,
      lamp: p.trust.lamp,
      tier: p.trust.tier,
      label: p.trust.label,
      reason: p.trust.reason,
      inDegree: inDeg.get(p.id) ?? 0,
      outDegree: outDeg.get(p.id) ?? 0,
      x: p.x ?? 0,
      y: p.y ?? 0,
      z: p.z ?? 0,
    }));

  const stats = computeStats(db, edges, nodes);
  return {
    kb: db.kb.name,
    title: db.kb.title,
    generatedAt: db.generatedAt,
    // 与真栈 graph.json 的字段对齐：本次布局用的类型吸附系数（演示页读 localStorage）。
    layoutCohesion: demoReadCohesion(),
    stats,
    hubs,
    nodes,
    edges,
  };
}

function computeStats(db, edges, nodes) {
  const byLamp = { green: 0, yellow: 0, red: 0 };
  let stale = 0;
  let hashMismatch = 0;
  for (const page of db.pages) {
    if (page.deleted) continue;
    byLamp[page.trust.lamp] = (byLamp[page.trust.lamp] ?? 0) + 1;
    if (page.staleAfter && isStale(page.staleAfter)) stale++;
    if (!page.hashMatches) hashMismatch++;
  }
  const conflictPairs = new Set();
  for (const page of db.pages) {
    for (const c of page.conflicts ?? []) {
      const pair = [page.id, String(c.with || '').replace(/^\//, '').replace(/\.md$/, '')].sort().join('|');
      conflictPairs.add(pair);
    }
  }
  return {
    pages: nodes ? nodes.length : db.pages.filter((p) => !p.deleted).length,
    edges: edges.length,
    types: new Set((nodes ?? db.pages).map((item) => item.type).filter(Boolean)).size,
    sources: db.raw.length,
    byLamp,
    conflicts: conflictPairs.size,
    stale,
    hashMismatch,
    scaleLimit: SCALE_LIMIT,
    scaleWarning: db.pages.length > SCALE_LIMIT,
  };
}

/** 演示库的「现在」：所有过期判断与 e2e 断言都以它为基准。 */
const DEMO_NOW = '2026-12-09T12:00:00+08:00';

function isStale(staleAfter, now = DEMO_NOW) {
  return new Date(staleAfter).getTime() < new Date(now).getTime();
}

/** 最近一条记录的时间戳（毫秒；没有记录返回 0）。 */
function latestRecordAt(records) {
  let max = 0;
  for (const record of records ?? []) {
    const at = Date.parse(record?.at);
    if (Number.isFinite(at) && at > max) max = at;
  }
  return max;
}

/** 用当前正文重记内容哈希（与 `lib/host/wiki.js` 的 withContentHash 同义，复核时用）。 */
export function rehashDemoPage(page) {
  if (!page) return page;
  const contentHash = hashOf(page.body || '');
  page.contentHash = contentHash;
  page.actualHash = contentHash;
  page.hashMatches = true;
  page.frontmatter = { ...(page.frontmatter || {}), 'x-wiki-brain-content-hash': contentHash };
  return page;
}

/**
 * 演示库的信任重算：与 `lib/host/wiki.js` 的 computeTrust 同口径。
 *
 * 复核只写入「复核记录 + 内容哈希」，灯仍由矛盾 / 过期 / 哈希决定：
 * 已过期页复核后还是黄灯「已过期」（复核按钮只显示「已记录复核」），不会像以前那样无条件刷绿。
 * @param {any} page
 * @param {{ now?: string }} [options]
 * @returns {{tier:string, lamp:'green'|'yellow'|'red', label:string, reason:string}}
 */
export function demoTrust(page, { now = DEMO_NOW } = {}) {
  const verified = Array.isArray(page?.verified) ? page.verified : [];
  const conflicts = Array.isArray(page?.conflicts) ? page.conflicts : [];
  const hasHash = page?.contentHash != null;
  const hashMatches = hasHash && page?.hashMatches !== false;
  const staleDate = page?.staleAfter ? Date.parse(page.staleAfter) : NaN;
  const stale = Number.isFinite(staleDate) && Date.parse(now) >= staleDate;
  const generatedAt = latestRecordAt(page?.generated);
  const human = verified.length ? verified[verified.length - 1] : null;
  const humanAt = human ? Date.parse(human.at) : NaN;
  const humanFresh = human !== null && Number.isFinite(humanAt) && (!generatedAt || humanAt >= generatedAt);
  const humanValid = human !== null && hashMatches && !stale && humanFresh;
  const tier = humanValid ? 'human-reviewed' : 'unverified';

  if (conflicts.length) {
    return { tier, lamp: 'red', label: '有矛盾', reason: conflicts[0]?.topic || '页面间存在矛盾' };
  }
  if (humanValid && human) {
    return { tier, lamp: 'green', label: '已复核', reason: `由 ${human.by} 于 ${human.at} 复核` };
  }
  if (!hasHash) {
    return { tier, lamp: 'yellow', label: '未记录哈希', reason: '页面没有 x-wiki-brain-content-hash' };
  }
  if (!hashMatches) {
    return { tier, lamp: 'yellow', label: '正文被手工修改', reason: '内容哈希与记录不符' };
  }
  if (stale) {
    return { tier, lamp: 'yellow', label: '已过期', reason: `stale_after = ${page.staleAfter}` };
  }
  if (human) {
    return { tier, lamp: 'yellow', label: '复核已失效', reason: '复核后正文被改写' };
  }
  return { tier, lamp: 'yellow', label: '未复核', reason: '' };
}

/** GET /status 的响应体。 */
export function demoStatus(db, options = {}) {
  const graph = demoGraph(db);
  const stats = graph.stats;
  const degraded = options.kb === 'degraded';
  return {
    ok: true,
    kb: { name: db.kb.name, root: db.kb.root, title: db.kb.title },
    counts: {
      pages: stats.pages,
      edges: stats.edges,
      types: stats.types,
      sources: stats.sources,
      verified: stats.byLamp.green,
      unverified: stats.byLamp.yellow,
      stale: stats.stale,
      conflicts: stats.conflicts,
      hashMismatch: stats.hashMismatch,
    },
    scale: degraded
      ? { pages: stats.pages, limit: 20, warning: true }
      : { pages: stats.pages, limit: SCALE_LIMIT, warning: stats.scaleWarning },
    watcher: degraded
      ? { mode: 'degraded', lastEventAt: '2026-12-09T11:58:00+08:00' }
      : { mode: 'ok', lastEventAt: '2026-12-09T12:00:00+08:00' },
    queue: degraded
      ? { busy: true, pending: 2, running: 'ingest raw/案例-2026-0412.md' }
      : { busy: false, pending: 0, running: null },
    model: { provider: 'deepseek', model: 'deepseek-v4.1-flash' },
    kbList: [{ name: db.kb.name, title: db.kb.title }],
    notices: degraded ? ['目录监听已降级为轮询（fs.watch 不可用）'] : [],
  };
}

/** GET /page 的 page 字段。 */
export function demoPage(db, id) {
  const byId = byIdMap(db);
  const page = byId.get(id);
  if (!page || page.deleted) return null;
  const graph = demoGraph(db);
  const edges = graph.edges;
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const links = (page.linkIds ?? []).map((target) => {
    const node = nodes.get(target);
    return {
      text: node ? node.title : target,
      target: node ? target : null,
      exists: Boolean(node),
    };
  });
  const backSet = new Set();
  const backlinks = [];
  for (const edge of edges) {
    if (edge.target !== id) continue;
    if (backSet.has(edge.source)) continue;
    backSet.add(edge.source);
    const node = nodes.get(edge.source);
    if (!node) continue;
    backlinks.push({ id: node.id, title: node.title, type: node.type, lamp: node.lamp });
  }
  const sources = (page.sources ?? []).map((s) => ({
    id: s.id,
    resource: s.resource,
    title: s.title || '',
    exists: resourceExists(db, s.resource),
  }));
  return {
    id: page.id,
    path: page.path,
    type: page.type,
    title: page.title,
    description: page.description,
    tags: page.tags,
    status: page.status,
    staleAfter: page.staleAfter,
    frontmatter: page.frontmatter,
    body: page.body,
    links,
    backlinks,
    sources,
    footnotes: page.footnotes,
    trust: page.trust,
    conflicts: page.conflicts,
    generated: page.generated,
    verified: page.verified,
    hash: {
      recorded: page.contentHash,
      actual: page.actualHash,
      matches: page.hashMatches,
    },
    historyCount: page.historyCount,
  };
}

function resourceExists(db, resource) {
  if (!resource) return false;
  if (resource.startsWith('/raw/')) {
    const rel = resource.slice(1);
    return db.raw.some((f) => f.path === rel);
  }
  if (resource.startsWith('/source/')) {
    return db.pages.some((p) => p.path === resource.slice(1));
  }
  return false;
}

/** 页面历史版本列表（GET /page/history 无 at 时）。 */
export function demoHistory(db, id) {
  const page = db.pages.find((p) => p.id === id);
  if (!page) return null;
  const count = Math.max(1, page.historyCount || 1);
  const versions = [];
  for (let i = 0; i < count; i++) {
    const day = String(9 - i).padStart(2, '0');
    versions.push({
      at: `202612${day}T040000000Z`,
      size: 900 + i * 137,
      current: i === 0,
    });
  }
  return { id, versions };
}

// ───────────────────────── 搜索 ─────────────────────────

function slugify(title) {
  return String(title)
    .trim()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .toLowerCase();
}

function splitSections(body) {
  const clean = body.replace(/^\[\^[^\]]+\]:.*$/gm, '');
  const lines = clean.split('\n');
  const sections = [];
  let current = { title: '首页', anchor: '', lines: [] };
  for (const line of lines) {
    const m = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (m) {
      sections.push(current);
      current = { title: m[2], anchor: slugify(m[2]), lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  sections.push(current);
  return sections;
}

function plainText(text) {
  return String(text)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function makeSnippet(text, term) {
  const flat = plainText(text);
  if (!flat) return '';
  const idx = flat.toLowerCase().indexOf(term.toLowerCase());
  if (idx < 0) return flat.slice(0, 160);
  const start = Math.max(0, idx - 42);
  const end = Math.min(flat.length, idx + term.length + 88);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < flat.length ? '…' : '';
  return (
    prefix +
    flat.slice(start, idx) +
    '\u2039' +
    flat.slice(idx, idx + term.length) +
    '\u203a' +
    flat.slice(idx + term.length, end) +
    suffix
  ).slice(0, 160);
}

/**
 * 关键词搜索（演示实现，够 e2e 与无后端开发用）。
 * 返回 §6 的 hits 数组。
 */
export function demoSearch(db, query, limit = 8) {
  const q = String(query || '').trim();
  if (!q) return { q, keywords: [], hits: [] };
  const terms = q.split(/\s+/).filter(Boolean);
  const lowerTerms = terms.map((t) => t.toLowerCase());
  const matched = (text) => lowerTerms.some((t) => String(text).toLowerCase().includes(t));
  const hits = [];
  const seen = new Set();
  const add = (hit) => {
    const key = hit.pageId + '\u0000' + hit.anchor;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push(hit);
  };

  for (const page of db.pages) {
    if (page.deleted) continue;
    const titleHit = matched(page.title);
    const descHit = matched(page.description);
    const homeTerm = terms.find((t) => matched(page.title) || matched(page.description)) || q;
    if (titleHit || descHit) {
      const exact = page.title === q ? 3 : page.title.startsWith(q) ? 1 : 0;
      add({
        pageId: page.id,
        title: page.title,
        type: page.type,
        lamp: page.trust.lamp,
        label: page.trust.label,
        anchor: '',
        sectionTitle: '标题与描述',
        snippet: makeSnippet(page.description, homeTerm),
        score: (titleHit ? 6 : 3) + exact,
      });
    }
    const sections = splitSections(page.body).filter((section) => section.anchor !== '');
    for (const section of sections) {
      const text = section.lines.join('\n');
      const sectionTitleHit = matched(section.title);
      const bodyHit = matched(text);
      if (!bodyHit && !sectionTitleHit) continue;
      const term = terms.find((t) => matched(text) || matched(section.title)) || q;
      add({
        pageId: page.id,
        title: page.title,
        type: page.type,
        lamp: page.trust.lamp,
        label: page.trust.label,
        anchor: section.anchor,
        sectionTitle: section.title,
        snippet: makeSnippet(text || page.description, term),
        score: 1 + (sectionTitleHit ? 2 : 0),
      });
    }
  }

  hits.sort((a, b) => b.score - a.score || a.pageId.localeCompare(b.pageId) || a.anchor.localeCompare(b.anchor));
  return { q, keywords: terms, hits: hits.slice(0, Math.max(1, Math.min(50, limit))) };
}

/** GET /raw */
export function demoRaw(db) {
  return { ok: true, files: db.raw.map((f) => ({ ...f })) };
}

/** lint 结果（确定性，不调模型）。 */
export function demoLint(db) {
  const findings = [];
  for (const page of db.pages) {
    if (page.deleted) continue;
    if (!page.hashMatches) {
      findings.push({
        check: 'hash-mismatch',
        level: 'todo',
        id: page.id,
        message: '正文哈希与记录不符，复核已失效',
        detail: '当前正文被手工修改，需要重新复核。',
      });
    }
    if (page.staleAfter && isStale(page.staleAfter)) {
      findings.push({
        check: 'stale',
        level: 'todo',
        id: page.id,
        message: `页面已过期（stale_after = ${page.staleAfter}）`,
      });
    }
    if (page.trust.lamp === 'red') {
      findings.push({
        check: 'conflict',
        level: 'todo',
        id: page.id,
        message: page.conflicts?.[0]?.topic || '页面存在矛盾',
      });
    }
    if (page.trust.lamp === 'yellow' && page.trust.label === '未复核') {
      findings.push({
        check: 'unverified',
        level: 'hint',
        id: page.id,
        message: '尚未人工复核',
      });
    }
  }
  const summary = { errors: 0, todos: 0, hints: 0 };
  for (const f of findings) {
    if (f.level === 'error') summary.errors++;
    else if (f.level === 'todo') summary.todos++;
    else summary.hints++;
  }
  return {
    at: '2026-12-09T12:00:00+08:00',
    findings,
    summary,
    deep: { suggestions: [] },
  };
}

// ───────────────────────── 导入（`?demo=1` 与 e2e 夹具共用） ─────────────────────────

/** 一次导入会新建的一页（演示用，内容为自建样例）。 */
const INGEST_CREATE_SPECS = [
  {
    id: 'case/incident-2026-0518',
    type: 'Case',
    title: '案例-2026-0518 缓存命中率回落',
    description: '发布后命中率从高位掉到低位，吞吐随之下降，怀疑请求前缀被改动。',
    tags: ['推理', '案例'],
    linkIds: ['procedure/sop-batch', 'concept/cache-hit-deviation', 'entity/paged-kv'],
    trust: yellowUnverified(),
    sources: [{ id: 'serving-note', resource: '/source/serving-notes.md', title: '推理引擎运维说明（示例）' }],
    conflicts: [
      {
        with: '/procedure/sop-batch.md',
        topic: '调参后是否需要重新压测',
        claim: '本次只改了块大小，没有重新压测，观察两小时没发现问题。',
        theirs: '任何批处理参数变动后都必须用同一组基线请求重新压测并复测 P99。',
      },
    ],
    historyCount: 0,
    body: `## 现象
发布后吞吐下降约两成，P99 略升；显存与错误率正常，前缀缓存命中率从高位掉到低位。

## 处置过程
1. 对比发布前后的请求前缀，发现时间戳被放进了模板第一段。
2. 复现：固定输入重复请求，第二次仍未命中，确认前缀每次都不同。
3. 只改回了块大小，没有按流程重新压测，观察两小时未发现异常。

## 结论
未按 [SOP-推理-03](../procedure/sop-batch.md) 的要求重新压测，与「参数变动必须复测」的约定存在冲突，需要人工确认。[^serving-note]
`,
  },
];

const INGEST_UPDATE_ID = 'procedure/sop-batch';
const INGEST_CONFLICT = {
  a: 'case/incident-2026-0518',
  b: INGEST_UPDATE_ID,
  topic: '调参后是否需要重新压测',
};

function plannedFromSpec(spec, op) {
  return {
    id: spec.id,
    op,
    type: spec.type,
    title: spec.title,
    description: spec.description,
    links: [...(spec.linkIds || [])],
    conflicts: (spec.conflicts || []).map((item) => ({
      with: String(item.with || '').replace(/^\/+/, ''),
      topic: item.topic,
      claim: item.claim,
      theirs: item.theirs,
    })),
  };
}

function ingestPlan(db) {
  const updatePage = db.pages.find((page) => page.id === INGEST_UPDATE_ID);
  const update = updatePage
    ? {
        id: updatePage.id,
        op: 'update',
        type: updatePage.type,
        title: updatePage.title,
        description: `补入案例-2026-0518 的处置记录与矛盾标记：${INGEST_CONFLICT.topic}`,
        links: [...(updatePage.linkIds || [])],
        conflicts: [
          {
            with: '/case/incident-2026-0518.md',
            topic: INGEST_CONFLICT.topic,
            claim: '任何批处理参数变动后都必须用同一组基线请求重新压测并复测 P99。',
            theirs: '本次只改块大小，没有重新压测，观察两小时未发现问题。',
          },
        ],
      }
    : null;
  return {
    create: INGEST_CREATE_SPECS.map((spec) => plannedFromSpec(spec, 'create')),
    update: update ? [update] : [],
    conflicts: [{ ...INGEST_CONFLICT }],
  };
}

function alreadyIngested(db, rawPath) {
  return Boolean(db.ingested?.has?.(rawPath));
}

/**
 * 导入预览（dry-run）的规划：演示库固定返回「新建 1 页 / 更新 1 页 / 矛盾 1 处」。
 * 同一路径导入过一次后再预览 → `skipped: true`（对应契约里的哈希幂等）。
 * @param {ReturnType<typeof createDemoDb>} db
 * @param {string} rawPath
 */
export function demoIngestPlan(db, rawPath) {
  if (alreadyIngested(db, rawPath)) {
    return {
      skipped: true,
      reason: '文件内容未变化（内容哈希相同），已导入过',
      plan: { create: [], update: [], conflicts: [] },
    };
  }
  return { skipped: false, plan: ingestPlan(db) };
}

/** 把一次规划真的落到内存库里（演示与夹具用；真实现由 lib/host/ingest.js 负责）。 */
function applyIngestPlan(db, plan) {
  const written = [];
  for (const created of plan.create) {
    const spec = INGEST_CREATE_SPECS.find((item) => item.id === created.id);
    if (!spec) continue;
    if (db.pages.some((page) => page.id === created.id && !page.deleted)) continue;
    db.pages.push(buildPage(spec));
    written.push({ id: created.id, op: 'create' });
  }
  for (const updated of plan.update) {
    const page = db.pages.find((item) => item.id === updated.id && !item.deleted);
    if (!page) continue;
    const section = `\n## 补充（案例-2026-0518）\n「只改块大小、未重新压测」的记录已并入，与本页「参数变动必须复测」的要求冲突，待人工确认。[^serving-note]\n`;
    if (!page.body.includes('## 补充（案例-2026-0518）')) page.body += section;
    for (const conflict of updated.conflicts || []) {
      if (page.conflicts.some((item) => item.topic === conflict.topic)) continue;
      page.conflicts.push({ ...conflict, detected_at: '2026-12-09T12:00:00+08:00' });
      page.frontmatter['x-wiki-brain-conflicts'] = page.conflicts;
    }
    written.push({ id: updated.id, op: 'update', historyAt: '2026-12-09T12:00:00+08:00' });
  }
  if (written.length) {
    db.ingested ??= new Set();
    assignPositions(db);
    refreshDemoDb(db);
  }
  return written;
}

/**
 * 演示 / 夹具版的 `ingest.run`：返回约定 §5.13 的 IngestResult。
 * `dryRun: true` 只给规划；写入时按规划真的往内存库里加页，供图刷新断言。
 * @param {ReturnType<typeof createDemoDb>} db
 * @param {string} rawPath
 * @param {{ dryRun?: boolean }} [options]
 */
export function demoIngestRun(db, rawPath, { dryRun = false } = {}) {
  db.ingestSeq = (db.ingestSeq || 0) + 1;
  const planned = demoIngestPlan(db, rawPath);
  const result = {
    runId: 'demo-run-' + db.ingestSeq,
    path: rawPath,
    skipped: planned.skipped,
    dryRun: Boolean(dryRun),
    ...(planned.reason ? { reason: planned.reason } : {}),
    plan: planned.plan,
    written: [],
    errors: [],
    tokens: dryRun ? { input: 1820, output: 260 } : { input: 5240, output: 1180 },
    resumed: false,
  };
  if (planned.skipped || dryRun) return result;
  result.written = applyIngestPlan(db, planned.plan);
  db.ingested ??= new Set();
  db.ingested.add(rawPath);
  const rawFile = db.raw.find((item) => item.path === rawPath);
  if (rawFile) {
    rawFile.ingested = true;
    rawFile.mtime = '2026-12-09T11:40:00+08:00';
  }
  return result;
}

/** 演示库里的回收站：`POST /page/delete` 之后 deleted=true 的页面。 */
export function demoTrash(db) {
  return {
    ok: true,
    items: db.pages
      .filter((page) => page.deleted)
      .map((page) => ({ id: page.id, at: page.trashedAt || '2026-12-09T01:20:00+08:00' })),
  };
}

/** GET /diagnostics */
export function demoDiagnostics(db) {
  return {
    ok: true,
    version: '0.1.0-demo',
    routes: [
      'GET /status', 'GET /graph', 'GET /page', 'GET /page/history', 'GET /asset',
      'GET /search', 'POST /ask', 'POST /ingest', 'GET /ingest/status', 'GET /raw',
      'POST /verify', 'POST /page/retire', 'POST /page/delete', 'POST /page/restore',
      'POST /page/rollback', 'POST /lint', 'GET /lint', 'POST /reindex', 'GET /diagnostics',
    ],
    watcher: { mode: 'ok', lastEventAt: '2026-12-09T12:00:00+08:00' },
    queue: { busy: false, pending: 0, running: null },
    kb: { name: db.kb.name, root: db.kb.root, exists: true },
    lastError: null,
  };
}

/** 写操作后刷新派生字段（verify 会改 lamp）。 */
export function refreshDemoDb(db) {
  // 页面数据本身就是唯一事实来源，demoGraph / demoStatus 每次重算，这里只做时间戳。
  db.generatedAt = '2026-12-09T12:00:00+08:00';
  return db;
}

// ───────────────────────── 问答脚本（`?demo=1` 不请求后端） ─────────────────────────
//
// 三个示例问题分别演示：正常作答 / 页面间矛盾 / 资料不足拒答。
// 片段里的页面 ID 都来自本文件内的演示库，文案与页面正文保持一致。

export const DEMO_QUESTIONS = [
  '显存打满怎么排查？',
  '打满后是先扩容还是先降并发？',
  '工具调用的幂等性怎么测？',
];

/** 把页面 ID 变成 AskResult.basis 的条目；找不到页面返回 null。 */
function basisEntry(db, id, sections = []) {
  const page = db.pages.find((item) => item.id === id && !item.deleted);
  if (!page) return null;
  return {
    id: page.id,
    title: page.title,
    type: page.type,
    lamp: page.trust.lamp,
    label: page.trust.label,
    sections: sections.filter(Boolean),
  };
}

function scriptAnswer({ verdict, steps, note, conflicts, missing, used, basis, tokens }) {
  return {
    verdict,
    steps,
    note,
    ...(conflicts ? { conflicts } : {}),
    ...(missing ? { missing } : {}),
    used: [...new Set(used)],
    basis,
    tokens,
  };
}

/**
 * 演示模式的脚本化问答：按问题文本选择预置答案（不请求后端、不调模型）。
 * @param {string} question
 * @param {ReturnType<typeof createDemoDb>} db
 * @returns {{ basis: { pages: any[], rewritten: boolean }, answer: any }}
 */
export function demoAskScript(question, db) {
  const q = String(question || '');

  // ① 资料不足：库里没有能回答的页面。
  if (/幂等|资料不足|没有资料/.test(q)) {
    const basis = { pages: [], rewritten: false };
    return {
      basis,
      answer: scriptAnswer({
        verdict: 'insufficient',
        steps: [],
        note: '知识库里没有能支撑这个结论的页面，不做猜测。',
        missing: [
          '工具调用幂等性的作业规范（放进 raw/ 后导入）',
          '对应的评测记录或线上案例',
        ],
        used: [],
        basis: basis.pages,
        tokens: { input: 480, output: 96 },
      }),
    };
  }

  // ② 矛盾：流程页与案例页的结论相反，两边都给出原话。
  if (/矛盾|冲突|压测|扩容/.test(q)) {
    const pages = [
      basisEntry(db, 'procedure/sop-batch', ['适用条件', '步骤']),
      basisEntry(db, 'case/incident-2026-0518', ['现象', '处置过程', '结论']),
      basisEntry(db, 'concept/kv-cache-full', ['现象', '常见触发条件']),
    ].filter(Boolean);
    const basis = { pages, rewritten: false };
    return {
      basis,
      answer: scriptAnswer({
        verdict: 'conflict',
        steps: [
          {
            text: '流程页要求：任何批处理参数变动后都必须用同一组基线请求重新压测并复测 P99。',
            cite: ['procedure/sop-batch'],
          },
          {
            text: '案例记录的做法是只改块大小、没有重新压测，观察两小时未发现问题，也没有定位根因。',
            cite: ['case/incident-2026-0518'],
          },
        ],
        note: '两处记录的结论相反，不能同时作为处置依据；请人工确认后再执行。',
        conflicts: [
          {
            topic: '调参后是否需要重新压测',
            a: {
              id: 'procedure/sop-batch',
              quote: '任何批处理参数变动后都必须用同一组基线请求重新压测并复测 P99。',
            },
            b: {
              id: 'case/incident-2026-0518',
              quote: '只改块大小、没有重新压测，观察两小时未发现问题。',
            },
          },
        ],
        used: ['procedure/sop-batch', 'case/incident-2026-0518', 'concept/kv-cache-full'],
        basis: pages,
        tokens: { input: 1830, output: 420 },
      }),
    };
  }

  // ③ 没检索到：问题与演示库无关。
  if (/没有|不存在|查不到/.test(q)) {
    const basis = { pages: [], rewritten: true };
    return {
      basis,
      answer: scriptAnswer({
        verdict: 'not_found',
        steps: [],
        note: '知识库里没有检索到与这个问题相关的页面。',
        missing: ['与问题主题相关的原始资料，例如 raw/案例-YYYY-MMDD.md'],
        used: [],
        basis: basis.pages,
        tokens: { input: 320, output: 0 },
      }),
    };
  }

  // ④ 默认：正常作答，依据显存打满主线的四页。
  const pages = [
    basisEntry(db, 'concept/kv-cache-full', ['现象', '常见触发条件', '排查入口']),
    basisEntry(db, 'procedure/sop-oom', ['适用条件', '步骤']),
    basisEntry(db, 'entity/paged-kv', ['实现要点']),
    basisEntry(db, 'entity/mem-quota', ['实现要点']),
  ].filter(Boolean);
  const basis = { pages, rewritten: false };
  return {
    basis,
    answer: scriptAnswer({
      verdict: 'ok',
      steps: [
        {
          text: '先确认是单机还是集群普遍现象，再看请求长度分布与并发配置是否被改动。',
          cite: ['concept/kv-cache-full'],
        },
        {
          text: '按《SOP-推理-01》逐项核对：长度分布、并发与最大序列数、前缀命中率、配额设置。',
          cite: ['procedure/sop-oom'],
        },
        {
          text: '确认是碎片问题还是容量不足：碎片看块大小与块表，容量看配额与机器数量。',
          cite: ['entity/paged-kv', 'entity/mem-quota'],
        },
      ],
      note: '以上步骤只依据演示库中的四页；所有数值均为示例值。',
      used: ['concept/kv-cache-full', 'procedure/sop-oom', 'entity/paged-kv', 'entity/mem-quota'],
      basis: pages,
      tokens: { input: 2210, output: 530 },
    }),
  };
}

// 演示用的内联图片（浏览器 demo 模式没有 /asset 后端时可显示）。
export const DEMO_IMAGE_DATA_URI =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="520" height="220" viewBox="0 0 520 220">' +
      '<rect width="520" height="220" rx="12" fill="#0B1119" stroke="#1B2634"/>' +
      '<g stroke="#48C9E8" stroke-width="2" fill="none">' +
      '<rect x="60" y="60" width="120" height="80" rx="6"/>' +
      '<rect x="330" y="60" width="120" height="80" rx="6"/>' +
      '<path d="M180 100h150M300 100l-18-10M300 100l-18 10M360 100h-30"/>' +
      '</g>' +
      '<text x="260" y="180" fill="#7A889A" font-family="sans-serif" font-size="14" text-anchor="middle">分页 KV 缓存示意 · 演示图片</text>' +
      '</svg>',
  );
