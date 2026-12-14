---
type: Concept
title: 推理成本模型：每百万 token 成本与输入输出不对称
description: 每百万输出 token 成本约等于每小时总成本除以每小时产出的百万 token 数，分母要用峰值吞吐乘以有效利用率而非峰值；输入走 prefill 可并行可复用、单位成本低，输出逐个 decode、单位成本高一个量级；闭源 API 是变动成本、自托管是固定成本加运维，闲置容量是隐性成本；推理链变长与 Agent 多轮调用会放大 token 量，效率手段（稀疏化、量化、投机解码）各有代价。
tags:
  - 推理成本
  - 容量规划
  - 性能优化
  - 批大小
  - 成本结构
  - 自托管
  - API
  - 推理时计算
  - 单位任务成本
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:12:01+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:08:18+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:51:51+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:27+08:00
x-wiki-brain-content-hash: sha256:b4d7d3d436875d9fd2a01a05a533eb03623fd691017457af8b9d99d47ebf5718
sources:
  - id: frontier-agenda-2026
    resource: /raw/79-frontier-research-agenda.md
    title: 79-frontier-research-agenda.md
  - id: frontier-open-vs-closed
    resource: /raw/71-frontier-open-vs-closed.md
    title: 71-frontier-open-vs-closed.md
  - id: infer-cost-latency
    resource: /raw/40-infer-cost-latency.md
    title: 40-infer-cost-latency.md
---

# 推理成本模型：每百万 token 成本与输入输出不对称

# 现象

推理成本不是一个单价问题，而是「硬件 × 并行策略 × 批大小 × 请求形态」共同决定的系统量：同一张卡，配置不同，每百万 token 成本可以差好几倍[^infer-cost-latency]。

粗算公式为：每百万输出 token 成本 ≈ 每小时总成本 ÷ 每小时产出的百万 token 数；其中每小时总成本 = 单卡小时成本 × 卡数，每小时产出的百万 token 数 = 每秒输出 token 数 × 3600 ÷ 1000000[^infer-cost-latency]。

两个最容易被低估的现象：

- **输入与输出成本不对称**：输入 token 走 prefill，可以大批并行、可以被前缀缓存复用，单位成本低；输出 token 必须逐个 decode，单位成本高一个量级[^infer-cost-latency]。
- **闲置也是成本**：为峰值配置的常驻容量，在低谷时依然计费[^infer-cost-latency]。

还有一条正在放大的现象：**成本被推理长度与轮次推高**。推理模型需要在给出答案前生成更长的中间推理，Agent 把输出从「文本」变成「动作序列」、需要更多轮次与工具调用；推理时计算、Agent、效率三条线互相牵制，前两条带来的额外 token 都要靠效率进步来买单[^frontier-agenda-2026]。

# 可能原因

## 分母被高估：用峰值吞吐代替真实可持续吞吐

公式的关键在于分母要用「真实可持续的每秒输出 token」，而不是峰值。它等于峰值吞吐乘以有效利用率，而有效利用率通常远低于一：请求有峰谷、有排队、有 KV 抢占、有失败重试[^infer-cost-latency]。用离线批处理的吞吐给在线服务做预算，是同一类错误的典型表现[^infer-cost-latency]。

## 批大小的非线性

decode 阶段每生成一个 token 都要把参与计算的权重读一遍。batch 小时读权重的带宽开销摊到很薄的 token 上，算力大量闲置，处于带宽受限区，此时增大 batch 吞吐近似线性上升而单 token 间隔几乎不变；batch 继续增大后权重读取被摊薄、算力成为瓶颈，进入计算受限区，单 token 间隔随 batch 上升、尾延迟恶化；再往上 KV 占用与排队时间主导，吞吐增长停滞甚至下降[^infer-cost-latency]。因此存在「经济批大小」——在延迟满足服务等级目标（Service Level Objective, SLO）的前提下能开的最大 batch，它由模型大小、硬件的带宽与算力之比、序列长度共同决定，必须实测，套公式不可靠[^infer-cost-latency]。详见 [批大小经济学（经济批大小）](../concept/batch-size-economics.md)。

## 并行策略选错

张量并行切层内矩阵，每层需要一到两次 all-reduce，同时降低单卡显存和单步延迟，但强依赖高带宽互联：同机内效率高，跨机走普通网络后收益骤降，甚至不如单卡开大批，经验法则是张量并行不跨机；流水并行天然有气泡，主要用于训练，推理里会拉长首 token 延迟；专家并行是 MoE 专用，代价是 all-to-all，对互联更敏感；副本则是最「无聊」也最有效的扩展方式，延迟不退化、故障域独立、扩缩容简单[^infer-cost-latency]。

## 硬件维度看漏项

三个维度按顺序看：显存容量决定「能放什么」（模型权重加 KV cache，KV 大小正比于并发乘以上下文长度，长上下文场景下常常比权重还大）；显存带宽决定 decode 速度（每秒 token 数上限约等于带宽除以每 token 需读取的字节数）；互联决定「能不能切」；算力（尤其低精度算力）决定 prefill 与训练[^infer-cost-latency]。此外 CPU、内存与网络常被忽略：分词、调度、网关序列化、日志，都可能先于加速卡成为瓶颈[^infer-cost-latency]。

## 请求形态与混批干扰

prefill 与 decode 混批有额外干扰：一个长 prefill 插进来，会让同批所有 decode 请求卡住一步，表现为 token 间隔上出现尖刺；缓解手段是把长 prefill 切块插入，或把 prefill 与 decode 分到不同机器上，后者的代价是 KV 要跨机传输[^infer-cost-latency]。

## 交付形态决定成本结构：变动成本与固定成本

同一个模型，走闭源 API 与自托管开放权重，成本结构完全不同，不能只比单价[^frontier-open-vs-closed]。

- **闭源 API 是纯变动成本**：按输入/输出 token 计费，无请求则无成本，现金流出与业务量同步；优点是启动成本接近零，缺点是规模上去后单价累积，且价格由供应商决定[^frontier-open-vs-closed]。
- **自托管是固定成本加运维**：GPU 采购或租用、机房与电力、推理框架调优、监控与值班、模型升级；它的经济性取决于利用率，只有把卡跑满，单位 token 成本才可能低于 API，利用率低时自托管的实际成本往往是 API 的数倍[^frontier-open-vs-closed]。

因此「开放权重」不等于免费：权重免费，算力和人是真金白银[^frontier-open-vs-closed]。反过来，也不能默认 API 一定更贵——中低流量、波动大的场景，API 通常更便宜，因为省掉了闲置容量[^frontier-open-vs-closed]。两种形态的完整对比见 [开放权重 vs 闭源 API](../concept/open-weights-vs-closed-api.md)。

## 闲置容量是隐性成本

为峰值的并发准备的容量，在低谷时仍然计费，这部分成本不会出现在「每百万 token 单价」里[^frontier-open-vs-closed]。它正是自托管单位成本随利用率剧烈变化的原因，也是很多团队采用混合策略的原因：基线流量自托管，突发流量走 API[^frontier-open-vs-closed]。

## 单位经济学要按自己的负载算

选型时按优先级排清单：合规与数据边界不满足就直接排除；任务能力用自己的评测集测而不是公开榜单，差距在 1 到 2 个百分点内时，成本与工程因素应当占更大权重；然后估算月 token 量、峰值并发、可接受延迟，分别算 API 账单与自托管的折旧+电力+人力[^frontier-open-vs-closed]。评估维度见 [模型选型维度](../concept/model-selection-dimensions.md)。

## 效率手段不是免费的

压低单位 token 成本的手段来自多个层面：结构上的稀疏化（混合专家让每次前向只激活部分参数）、量化（把权重与激活压到 8 位甚至 4 位）、注意力与缓存优化（分页管理、前缀复用、稀疏注意力）、解码加速（投机解码、并行解码），以及服务系统的调度与批处理[^frontier-agenda-2026]。但这些优化都有代价：量化可能损伤长尾能力，稀疏激活对显存与通信提出新要求，投机解码在高温采样下收益下降[^frontier-agenda-2026]。常见做法是分场景配置——延迟敏感的在线服务与吞吐优先的离线批处理，用不同的量化方案与批大小[^frontier-agenda-2026]。

## 推理长度既是能力问题也是成本问题

让模型在给出答案前生成更长的中间推理，可以在数学、代码、科学题上显著提升正确率，其收益在一定区间内可与扩大参数规模相比；但收益是否随长度持续增长仍有争议[^frontier-agenda-2026]。工程上因此要关注思考预算的可控性：能否按任务难度动态分配，而不是一律长思考[^frontier-agenda-2026]。推理 token 的成本如何计入产品定价，也仍是开放问题，原文未给出具体定价方案或单价[^frontier-agenda-2026]。

## 看单位任务成本而不是每 token 单价

建议按「能力—成本—可靠性」三轴记录进展，而不是只看榜单第一；其中一类关键信号就是单位任务成本是否在下降[^frontier-agenda-2026]。对工程团队最实用的判断标准是：过去半年里，哪些以前必须人工的任务现在可以自动完成了，这比任何单一分数都更能说明前沿的移动方向[^frontier-agenda-2026]。

# 排查入口

按投入产出比排序排查，大致是[^infer-cost-latency]：

1. 先做无损或近无损的：提高前缀缓存命中、精简系统提示、控制输出长度、把并发上限调到 SLO 拐点。前缀缓存的作用见 [前缀缓存](../concept/prefix-caching.md)。
2. 再上量化：FP8 或 4bit 权重，通常能换来显存与带宽的双重收益。
3. 然后看并行与部署形态：能否多副本、能否把 prefill 与 decode 分离、能否把长上下文请求单独分池。
4. 最后才考虑投机解码、专家卸载这类复杂优化，它们收益高度依赖负载形态。

每一步都要用同一套压测口径验证，否则很容易出现「优化了某个指标、整体成本没降」的情况[^infer-cost-latency]。压测口径问题见 [服务压测常见误区](../concept/serving-benchmark-pitfalls.md)，容量侧的整体规划见 [推理容量规划](../concept/inference-capacity-planning.md)，token 量的估算见 [token 数量估算](../concept/token-count-estimation.md)，按收益排序的完整动作清单见 [推理成本优化顺序](../procedure/inference-cost-optimization-order.md)。

如果成本上升来自推理链变长或 Agent 轮次变多，先做归因再谈优化：把 token 花在哪一步算清楚，见 [LLM 应用成本归因](../concept/llm-app-cost-attribution.md)；推理长度的收益与代价见 [推理时计算与推理模型](../concept/test-time-compute-and-reasoning-models.md)。宏观背景与「能力—成本—可靠性」三轴跟踪方法见 [2026 前沿方向概览](../overview/frontier-research-agenda-2026.md) 与资料摘要 [2026 年前沿方向速览：推理模型、Agent 与效率](../source/frontier-research-agenda-2026.md)。

同时要避开几个常见误区：把「每卡吞吐」当成「每元吞吐」（贵的卡可能更划算，要看整机与互联成本）；用离线批处理的吞吐给在线服务做预算；忽略 P99（一个把均值压得很低、P99 翻倍的配置，在交互产品里是负优化）；以及忘记算人力——引擎越多、配置越杂，运维成本会吃掉硬件省下的钱[^infer-cost-latency]。

在交付形态上还要避免两个先验判断：把开放权重等同于免费，以及以为 API 一定更贵[^frontier-open-vs-closed]。稳妥做法是先做一个 2 到 4 周的对照实验：同一批真实请求分别走 API 与自托管，记录质量（人工或自动评分）、P95 延迟、每百万 token 成本、运维投入，用数据决定[^frontier-open-vs-closed]。

[^frontier-agenda-2026]: 79-frontier-research-agenda.md，《2026 年前沿方向速览：推理模型、Agent 与效率》——「推理时计算与推理模型」「Agent 化：工具、长任务与评测」「效率：稀疏化、低精度与推理系统」「怎么跟踪这条线」各节。
[^infer-cost-latency]: 40-infer-cost-latency.md，《成本与延迟优化：批大小、并行与硬件选择》——「成本模型粗算」「批大小的非线性」「并行策略的取舍」「硬件取舍」「优化顺序」「常见误区」各节。
[^frontier-open-vs-closed]: 71-frontier-open-vs-closed.md，《开放权重 vs 闭源 API：能力、成本与合规》——「成本结构：固定成本 vs 变动成本」「怎么选」「常见误区」「实践建议」各节。
