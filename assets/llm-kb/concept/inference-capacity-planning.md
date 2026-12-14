---
type: Concept
title: 推理服务容量规划：SLO、瓶颈与有效吞吐
description: 容量规划的核心是先定服务等级目标，再找满足 SLO 的最大吞吐；需区分 TTFT、TPOT/ITL、输入/输出吞吐与并发，按算力、显存带宽、KV 容量、调度通信四类瓶颈定位，并用真实长度分布与开环到达压测；补充经济批大小、副本优先扩展与闲置容量成本。
tags:
  - 容量规划
  - 推理服务
  - SLO
  - 吞吐
  - 延迟
  - 压测
  - 成本
  - 批大小
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:09:38+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:12:01+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:25+08:00
x-wiki-brain-content-hash: sha256:846538f8ff3ebabbca180e9f51f3f9f7a89ac6ef1f7c360ae02eb1ea410a518a
sources:
  - id: infer-cost-latency
    resource: /raw/40-infer-cost-latency.md
    title: 40-infer-cost-latency.md
  - id: infer-capacity-planning
    resource: /raw/39-infer-capacity-planning.md
    title: 39-infer-capacity-planning.md
---

# 推理服务容量规划：SLO、瓶颈与有效吞吐

容量规划要回答三个问题：一台机器能扛多少请求、延迟在什么水位、加卡能不能线性扩展。LLM 服务的特点是延迟与吞吐强耦合——同一套硬件，批开大吞吐上去、延迟下来，不存在「都要」的配置。所以规划的核心不是算峰值，而是先定服务等级目标（Service Level Objective, SLO），再找满足 SLO 的最大吞吐[^infer-capacity-planning]。容量规划同时是成本问题：同一张卡，配置不同，每百万 token 成本可以差好几倍[^infer-cost-latency]。

## 现象

- **延迟与吞吐不可兼得**：批开大则吞吐上去、延迟下来，没有同时最优的配置，因此容量必须以 SLO 为约束来谈，而不是以峰值吞吐来谈[^infer-capacity-planning]。
- **批大小分三段**：batch 小的时候是带宽受限区，读权重的开销摊到很薄的 token 上，吞吐近似线性上升而每个 token 的间隔几乎不变；batch 继续增大进入计算受限区，单 token 间隔随 batch 上升、尾延迟恶化；再往上 KV 占用与排队时间主导，吞吐增长停滞甚至下降[^infer-cost-latency]。
- **均值掩盖尾延迟**：所有指标都要报分位数（P50/P90/P99），只看均值会掩盖尾延迟[^infer-capacity-planning]。
- **数字不可比**：必须写清口径——模型、量化、并行度、批上限、缓存命中率、输入输出长度分布、是否流式；口径不同，数字不可比[^infer-capacity-planning]。
- **混批干扰**：prefill 与 decode 混批时，一个长 prefill 插进来会让同批所有 decode 请求卡住一步，表现为 token 间隔上出现尖刺[^infer-cost-latency]。
- **成本口径**：每百万输出 token 成本 ≈ 每小时总成本 ÷ 每小时产出的百万 token 数，其中每小时总成本 = 单卡小时成本 × 卡数，每小时产出的百万 token 数 = 每秒输出 token 数 × 3600 ÷ 1000000；分母必须用「真实可持续的每秒输出 token」，即峰值吞吐乘以有效利用率，而有效利用率通常远低于一[^infer-cost-latency]。
- **典型误区**：用单请求延迟乘以并发数外推吞吐（二者不是线性关系）；拿厂商基准测试当容量上限；忽略输入长度对 prefill 的影响——长上下文请求的首 token 延迟可能是短请求的几十倍，必须单独设配额；以及只压测不监控[^infer-capacity-planning]。
- **过载时不是变慢而是雪崩**：队列无上限等于延迟无上限，若不做准入控制，所有请求会一起变慢[^infer-capacity-planning]。

## 可能原因

容量上不去或延迟超标，先判断落在哪一类瓶颈上，四类瓶颈的判断方法不同[^infer-capacity-planning]：

1. **算力受限**：出现在 prefill 阶段与大 batch 的矩阵乘。表现是计算单元利用率接近峰值，加 batch 吞吐还涨，但延迟也涨[^infer-capacity-planning]。
2. **显存带宽受限**：出现在小 batch 的 decode。每生成一个 token 要把参与计算的全部权重读一遍，带宽就是上限；理论上限可粗估为「每秒 token 数 ≈ 显存带宽 ÷ 每 token 需读取的字节数」[^infer-capacity-planning]。这也解释了为什么同代产品里带宽高的型号在低 batch 下优势明显[^infer-cost-latency]。
3. **KV 容量受限**：显存被 KV 占满，无法再提高并发。表现是 KV 块使用率接近满格、排队变长、频繁抢占（重算或换出），吞吐骤降[^infer-capacity-planning]。相关机制见 [KV 缓存](../concept/kv-cache.md) 与 [长上下文服务显存](../concept/long-context-serving-memory.md)。
4. **调度与通信**：张量并行的 all-reduce、专家并行的 all-to-all、CPU 侧分词与调度开销、网关序列化。表现是计算单元有空洞、利用率上不去，而单步计算本身并不慢[^infer-capacity-planning]。
5. **CPU、内存与网络**：分词、调度、网关序列化、日志，都可能先于加速卡成为瓶颈，这一项常被忽略[^infer-cost-latency]。

指标口径本身也是判断依据：首 token 延迟（TTFT）从请求发出到第一个 token 返回，包含排队、prefill、首 token 采样，对话类产品最敏感；每 token 输出时间（TPOT）常按「（总时长 − TTFT）÷（输出 token 数 − 1）」计算，token 间隔（ITL）是相邻两个 token 的间隔，批处理稳定时两者接近，但 ITL 的高分位更能反映卡顿；吞吐要区分输入 token/s 与输出 token/s（二者成本差一个量级），还要区分峰值吞吐与「满足 SLO 的有效吞吐」，后者才是容量规划该用的数；并发是在飞请求数，可用利特尔法则粗算「并发 ≈ 到达率 × 平均驻留时间」，反过来给定并发与平均时长就能估出可持续的请求速率[^infer-capacity-planning]。

批大小这一维上存在一个「经济批大小」：在延迟满足 SLO 的前提下能开的最大 batch。这个点由模型大小、硬件的带宽与算力之比、序列长度共同决定，必须实测，套公式不可靠[^infer-cost-latency]。曲线细节见 [批大小的经济学](../concept/batch-size-economics.md)。

## 排查入口

**第一步，看队列与 KV。** 实操上先看队列长度与 KV 块使用率，再看计算利用率与带宽，最后拆解单步耗时[^infer-capacity-planning]。KV 侧的容量核算见 [KV 缓存容量规划](../procedure/kv-cache-capacity-planning.md)。

**第二步，按正确方法压测。** 要点有四条[^infer-capacity-planning]：

1. 用真实的长度分布——固定 512 输入、512 输出测出来的数字没有意义，真实流量的输入长度常呈双峰（短问答 + 长文档），输出长度重尾。
2. 用开环到达——闭环压测（固定并发数、上一个完成再发下一个）会掩盖排队，测不出过载点；要用泊松或恒定速率到达，逐步加压到延迟拐点。
3. 分阶段——先固定并发扫延迟曲线找出 SLO 边界，再用固定到达率测可持续请求速率，最后做过载测试，看系统在一点五倍、两倍负载下的行为是延迟线性上升还是雪崩。
4. 可复现——固定 prompt 集与采样参数并记录版本；换引擎、换量化、换卡之后必须重测，不能外推。

压测中容易踩的坑另见 [推理服务压测常见误区](../concept/serving-benchmark-pitfalls.md)，批处理策略对吞吐-延迟曲线的影响见 [连续批处理](../concept/continuous-batching.md) 与 [推理引擎取舍](../concept/inference-serving-engine-tradeoffs.md)。

**第三步，配过载保护。** 必须设排队上限与准入控制，超出就快速失败或降级，而不是让所有请求一起变慢；分级降级包括缩短输出长度上限、关闭投机解码与结构化约束、降低检索条数、切到小模型或直接返回缓存答案，降级要有明确的触发阈值与恢复条件；限流按租户与按 token 双重计，只按请求数限流对长输出无效，按 token 预算更贴近真实成本；超时要端到端，客户端断开后服务端要真正取消请求并释放 KV，否则「幽灵请求」会持续占显存，这在移动端弱网场景尤其重要[^infer-capacity-planning]。

**第四步，把冷启动计入扩容决策。** 模型加载与预热时间要计入扩容决策，冷启动几十秒到几分钟，意味着扩容必须提前触发，不能等延迟已经恶化[^infer-capacity-planning]。

**第五步，先复制再切分。** 副本是最「无聊」也最有效的扩展方式：多开几个完整副本、前面做负载均衡，延迟不退化、故障域独立、扩缩容简单，「能复制就先复制」是容量规划的第一原则。张量并行切层内矩阵、每层需要一到两次 all-reduce，强依赖高带宽互联，经验法则是张量并行不跨机；流水并行天然有气泡、主要用于训练，推理里会拉长首 token 延迟，一般只在模型大到单机放不下时才考虑；专家并行是 MoE 专用，代价是 all-to-all，对互联更敏感[^infer-cost-latency]。硬件三维度（显存容量决定能放什么、显存带宽决定 decode 速度、互联决定能不能切）的取舍见 [推理硬件选型](../concept/hardware-selection-for-inference.md)。

**第六步，上线后持续校准。** 上线后要持续看 TTFT 与 TPOT 分位、队列长度、KV 使用率、错误率；容量规划是持续校准，不是一次性计算[^infer-capacity-planning]。逐项核对可参照 [推理服务容量规划检查清单](../procedure/inference-capacity-planning-checklist.md)，本页所依据的原始资料摘要见 [推理服务容量规划（资料摘要）](../source/inference-capacity-planning.md)。

## 成本与扩展顺序

- **输入与输出成本不对称**：输入 token 走 prefill，可以大批并行、可以被前缀缓存复用，单位成本低；输出 token 必须逐个 decode，单位成本高一个量级。所以压缩输出比压缩输入更值钱：限制输出长度上限、让模型少说废话、用结构化输出替代长段落，收益都很直接[^infer-cost-latency]。成本口径的完整算式见 [推理成本模型](../concept/inference-cost-model.md)。
- **闲置也是成本**：为峰值配置的常驻容量，在低谷时依然计费；混合部署（把离线批处理塞进低谷）、弹性伸缩、按优先级抢占，都是在提高利用率[^infer-cost-latency]。
- **优化顺序**：按投入产出比排序，先做无损或近无损的（提高前缀缓存命中、精简系统提示、控制输出长度、把并发上限调到 SLO 拐点），再上量化（FP8 或 4bit 权重，通常能换来显存与带宽的双重收益），然后看并行与部署形态（能否多副本、能否把 prefill 与 decode 分离、能否把长上下文请求单独分池），最后才考虑投机解码、专家卸载这类收益高度依赖负载形态的复杂优化；每一步都要用同一套压测口径验证[^infer-cost-latency]。
- **成本侧常见误区**：把「每卡吞吐」当成「每元吞吐」（贵的卡可能更划算，要看整机与互联成本）；用离线批处理的吞吐给在线服务做预算；忽略 P99（把均值压得很低、P99 翻倍的配置在交互产品里是负优化）；以及忘记算人力——引擎越多、配置越杂，运维成本会吃掉硬件省下的钱[^infer-cost-latency]。

[^infer-capacity-planning]: 39-infer-capacity-planning.md，《容量规划：吞吐、延迟与 SLA》，含「指标口径」「瓶颈定位」「压测方法」「过载保护」「常见误区」各节。
[^infer-cost-latency]: 40-infer-cost-latency.md，《成本与延迟优化：批大小、并行与硬件选择》，含「批大小的非线性」「并行策略的取舍」「硬件取舍」「成本模型粗算」「优化顺序」「常见误区」各节。
