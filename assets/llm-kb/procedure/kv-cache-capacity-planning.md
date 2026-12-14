---
type: Procedure
title: KV Cache 容量规划与监控
description: 按平均长度与峰值长度各算一遍 KV 总量并取峰值做上限，上线后监控 KV 占用比例、前缀命中率与被驱逐块数；补充开启前缀缓存后必须重测容量，并把队列长度与 KV 块使用率作为 KV 容量受限的定位信号。
tags:
  - KV Cache
  - 容量规划
  - 显存
  - 监控
  - 推理服务
  - 前缀缓存
  - SLO
  - 压测
  - 过载保护
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:00:30+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:07:38+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:09:38+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:23+08:00
  - by: human:reviewer
    at: 2026-12-14T13:59:21+08:00
x-wiki-brain-content-hash: sha256:1af85486806ba6470d3aa32a3a3434bd3bbedcdfd5cd2f18530f43cd73227d8b
sources:
  - id: infer-capacity-planning
    resource: /raw/39-infer-capacity-planning.md
    title: 39-infer-capacity-planning.md
  - id: infer-prefix-cache
    resource: /raw/38-infer-prefix-cache.md
    title: 38-infer-prefix-cache.md
  - id: kv-cache-mem
    resource: /raw/09-arch-kv-cache.md
    title: 09-arch-kv-cache.md
---

# KV Cache 容量规划与监控

## 适用条件

- 用于自回归推理服务的显存容量规划：KV cache 是推理系统里最主要的显存消耗者，很多「长上下文跑不动」的问题本质是 KV cache 装不下[^kv-cache-mem]。
- 适用于需要同时确定「能开多大 batch、能放多长上下文」的部署场景。KV cache 随 batch × 长度线性增长，而权重是固定成本：短请求、大并发时权重占主导；长请求、大上下文时 KV 占主导，二者的优化手段完全不同[^kv-cache-mem]。
- 只算权重不算 KV 就做容量规划，是上线后 OOM 的常见原因，因此本流程必须把 KV 账目单独算清[^kv-cache-mem]。
- 容量规划本身要回答三个问题：一台机器能扛多少请求、延迟在什么水位、加卡能不能线性扩展。LLM 服务延迟与吞吐强耦合——同一套硬件，批开大吞吐上去、延迟下来，不存在「都要」的配置，所以规划的核心不是算峰值，而是先定服务等级目标（SLO），再找满足 SLO 的最大吞吐[^infer-capacity-planning]。
- 本流程只覆盖 KV cache 的容量账目与监控；前缀缓存的命中机制与语义缓存的边界见 [前缀缓存](../concept/prefix-caching.md)，部署前后的检查项见 [缓存部署检查清单](../procedure/cache-deployment-checklist.md)，吞吐/延迟/SLA 层面的整体规划见 [推理服务容量规划](../concept/inference-capacity-planning.md)。

## 步骤

1. 先定 SLO 再算容量：明确服务等级目标后，找满足 SLO 的最大吞吐，而不是先算一个峰值数字再倒推配置[^infer-capacity-planning]。
2. 统一指标口径：首 token 延迟（TTFT）从请求发出到第一个 token 返回，包含排队、prefill、首 token 采样；每 token 输出时间（TPOT）常按「（总时长 − TTFT）÷（输出 token 数 − 1）」计算，token 间隔（ITL）是相邻两个 token 的间隔，批处理稳定时两者接近，但 ITL 的高分位更能反映卡顿[^infer-capacity-planning]。
3. 区分吞吐口径：输入 token/s 与输出 token/s 成本差一个量级；还要区分峰值吞吐与「满足 SLO 的有效吞吐」，后者才是容量规划该用的数。并发（在飞请求数）可用利特尔法则粗算：并发 ≈ 到达率 × 平均驻留时间[^infer-capacity-planning]。
4. 所有指标都报分位数（P50/P90/P99），均值会掩盖尾延迟；并写清口径：模型、量化、并行度、批上限、缓存命中率、输入输出长度分布、是否流式——口径不同，数字不可比[^infer-capacity-planning]。
5. 算单层单 token 的 KV 字节数：`2 × n_kv_heads × d_head × bytes_per_element`，系数 2 表示 K 和 V 各一份[^kv-cache-mem]。
6. 再算整模型、整批、整序列的总量：`2 × L × n_kv × d_head × bytes × batch × seq_len`[^kv-cache-mem]。
7. 用参考量级做交叉校验：取 L = 32、n_kv = 8、d_head = 128、FP16 时，单层单 token 约 4 KiB，整模型约 128 KiB/token；三万多 token 的单条请求约 4 GiB，并发 32 条则量级直接到百 GiB[^kv-cache-mem]。
8. 核对结构变体对 n_kv 的影响：MHA 下 n_kv = n_h，缓存最大；MQA 下 n_kv = 1，缓存降到 1/n_h；GQA 下 n_kv 取 n_h 的 1/4 到 1/8，是当前主流折中；MLA 缓存低维潜在向量加一小段 RoPE 分量，压缩比更高但需要推理框架支持吸收上投影[^kv-cache-mem]。层数 L 与头维 d_head 也直接进公式，同样参数量下「层少头宽」与「层多头窄」的 KV 开销可能差不少[^kv-cache-mem]。
9. 按「平均长度 + 峰值长度」两套参数各算一遍 KV 总量，取峰值做上限[^kv-cache-mem]。
10. 评估压缩手段能压掉多少系数：KV 量化从 FP16 降到 INT8/FP8 理论上省一半（K 对量化更敏感，可对 K 与 V 采用不同精度）；驱逐与稀疏化只保留重要 token 的 KV；低秩压缩属于模型结构层面、不能事后加；分页管理把 KV 切成固定大小的块按需分配、非连续存放，消除预留最大长度造成的内碎片[^kv-cache-mem]。分页管理的机制见 [PagedAttention](../concept/paged-attention.md)。
11. 评估前缀复用的收益边界：前缀缓存把请求的 token 序列按固定大小分块（常见 16 或 32 token），对每一块连同其前缀算哈希，建立「块哈希 → KV 物理块」的映射；新请求进来时从头逐块查表，命中就复用已有 KV 块，从第一个未命中的块开始做 prefill[^infer-prefix-cache]。收益来自省 prefill 计算、不省 decode，前缀越长、命中率越高收益越大，短前缀或低命中率时哈希与查表开销可能抵消收益[^kv-cache-mem]。缓存本身要占显存，需要设定容量与淘汰策略（常见是 LRU，或按「重算成本 × 命中频率」加权），命中率与缓存容量是一对矛盾[^kv-cache-mem][^infer-prefix-cache]。
12. 规划多轮对话的复用方式：第 n 轮的前缀等于前 n−1 轮全部内容加上新的用户消息，理想情况下每轮只需要 prefill 新增的几十个 token；按 token 预算从中间裁剪历史、每轮重新摘要历史、把检索结果插在系统提示之后、在系统提示里写当前时间，都会让前缀断裂或内容变化，导致缓存失效[^infer-prefix-cache]。工程上把稳定内容放最前（系统提示、工具定义、固定示例），易变内容放最后（用户输入、检索结果、时间戳），历史只追加不修改，需要裁剪时从尾部截断或改用「摘要 + 最近若干轮」并把摘要放在固定位置[^infer-prefix-cache]。
13. 上线后监控三项容量指标：KV 占用比例、前缀命中率、被驱逐的块数[^kv-cache-mem]。前缀缓存另看四项：命中率、节省的 prefill token 数、首 token 延迟的分位改善、开启后并发上限的变化[^infer-prefix-cache]。同时持续看 TTFT 与 TPOT 分位、队列长度、KV 使用率、错误率——只压测不监控等于没有容量结论[^infer-capacity-planning]。
14. 用队列长度与 KV 块使用率做瓶颈定位的第一入口：KV 容量受限的表现是 KV 块使用率接近满格、排队变长、频繁抢占（重算或换出），吞吐骤降；实操上先看队列长度与 KV 块使用率，再看计算利用率与带宽，最后拆解单步耗时[^infer-capacity-planning]。另外三类瓶颈的判据是：算力受限看计算单元利用率是否接近峰值、加 batch 吞吐还涨但延迟也涨；显存带宽受限出现在小 batch 的 decode，理论上限可粗估为「每秒 token 数 ≈ 显存带宽 ÷ 每 token 需读取的字节数」；调度与通信瓶颈表现为计算单元有空洞、利用率上不去而单步计算本身并不慢[^infer-capacity-planning]。
15. 压测按四条要求做：用真实的长度分布（固定 512 输入、512 输出测出来的数字没有意义，真实流量输入长度常呈双峰、输出长度重尾）；用开环到达（闭环压测会掩盖排队，测不出过载点，要用泊松或恒定速率到达逐步加压到延迟拐点）；分阶段（先固定并发扫延迟曲线找 SLO 边界，再用固定到达率测可持续请求速率，最后做过载测试，看一点五倍、两倍负载下是延迟线性上升还是雪崩）；可复现（固定 prompt 集与采样参数、记录版本，换引擎、换量化、换卡之后必须重测，不能外推）[^infer-capacity-planning]。
16. 配过载保护：设排队上限与准入控制，超出就快速失败或降级，而不是让所有请求一起变慢；分级降级可缩短输出长度上限、关闭投机解码与结构化约束、降低检索条数、切到小模型或直接返回缓存答案，并要有明确的触发阈值与恢复条件；限流按租户与按 token 双重计（只按请求数限流对长输出无效）；超时要端到端，客户端断开后服务端要真正取消请求并释放 KV，否则「幽灵请求」会持续占显存；扩容要把模型加载与预热时间计入决策，冷启动几十秒到几分钟意味着扩容必须提前触发[^infer-capacity-planning]。
17. 命中率长期偏低时，先检查系统提示与检索拼接方式是否稳定（前缀一变，缓存全废），再考虑加容量[^kv-cache-mem]；同时核对缓存键是否包含租户标识与权限上下文，多租户部署按安全域划分缓存池，避免跨租户共享 KV[^infer-prefix-cache]。
18. 开启前缀缓存后必须重测容量：缓存本身要占显存，命中率低时会挤占 KV 空间，反而降低并发[^infer-prefix-cache]。用重测后的并发上限与首 token 延迟分位决定是否保留缓存容量配置[^infer-prefix-cache]。

## 注意

- 不要以为有了前缀缓存长对话就「免费」：历史 KV 仍在增长，显存占用仍在涨，只是不重复计算[^kv-cache-mem]。
- 不要把 KV 量化当成无损：低比特 KV 在长文检索、精确数字复述上最先出问题，必须用真实任务验证[^kv-cache-mem]。
- 不要忽略碎片：按最大长度预分配会让显存利用率极低，分页管理往往是比量化更直接的收益来源[^kv-cache-mem]。
- 分布式部署下缓存通常在单机内存/显存里，跨节点复用需要额外传输，收益取决于网络[^kv-cache-mem]。
- 上下文被截断、被重排或系统提示被改动时，前缀缓存会失效[^kv-cache-mem]。
- 长上下文服务通常靠 GQA、KV 量化和前缀复用三件套把系数压下来[^kv-cache-mem]。
- 队列无上限等于延迟无上限：没有排队上限与准入控制时，过载只会让所有请求一起变慢[^infer-capacity-planning]。
- 不要用单请求延迟乘以并发数外推吞吐，二者不是线性关系；也不要拿厂商基准测试当容量上限[^infer-capacity-planning]。
- 不要忽略输入长度对 prefill 的影响：长上下文请求的首 token 延迟可能是短请求的几十倍，必须单独设配额[^infer-capacity-planning]。
- 容量规划是持续校准，不是一次性计算；上线后要持续看 TTFT 与 TPOT 分位、队列长度、KV 使用率、错误率[^infer-capacity-planning]。
- 不要把前缀缓存与语义缓存混为一谈：前缀缓存是确定性的、无损的；语义缓存是概率性的、有损的，用嵌入向量检索历史问答，相似度超过阈值就直接返回旧答案，跳过模型调用，不进入 KV 块账目，不能用来推算 KV 容量[^infer-prefix-cache]。
- 语义缓存若用于线上，必须设有效期、按知识源打版本号、支持按主题批量失效，并把缓存键限制在低风险、高重复、答案与用户无关的场景；涉及账户、订单、权限、时效性信息的一律绕过[^infer-prefix-cache]。
- 缓存结构与复用机制的细节分别见 [KV Cache](../concept/kv-cache.md) 与 [前缀缓存](../concept/prefix-caching.md)；本页容量口径的原始出处见 [39-infer-capacity-planning.md](../source/inference-capacity-planning.md)。

[^kv-cache-mem]: 09-arch-kv-cache.md，《KV Cache：显存占用、压缩与复用》——计算公式与量级、结构变体对缓存的影响、压缩手段、复用：前缀缓存、常见误区、实践建议各节。
[^infer-prefix-cache]: 38-infer-prefix-cache.md，《前缀缓存与语义缓存》——前缀缓存怎么命中、多轮对话的复用、语义缓存的诱惑与风险、边界与多租户、评测、常见误区各节。
[^infer-capacity-planning]: 39-infer-capacity-planning.md，《容量规划：吞吐、延迟与 SLA》——指标口径、瓶颈定位、压测方法、过载保护、常见误区各节。
