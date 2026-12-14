---
type: Source
title: 容量规划：吞吐、延迟与 SLA（资料摘要）
description: 一份讲 LLM 服务容量规划的资料：先定 SLO 再找满足 SLO 的最大吞吐，覆盖 TTFT/TPOT/ITL 指标口径、四类瓶颈定位、开环压测、过载保护与常见误区。
tags:
  - 容量规划
  - 推理服务
  - SLO
  - 压测
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:09:38+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:34+08:00
x-wiki-brain-content-hash: sha256:3148c4f1667f0eafa82312b6424816b197e55dcf8802f907016608618ea5c9d8
sources:
  - id: infer-capacity-planning
    resource: /raw/39-infer-capacity-planning.md
    title: 39-infer-capacity-planning.md
---

# 容量规划：吞吐、延迟与 SLA（资料摘要）

# 资料信息

- 资料标题：容量规划：吞吐、延迟与 SLA[^infer-capacity-planning]
- 原始文件：`/raw/39-infer-capacity-planning.md`[^infer-capacity-planning]
- 版本、作者、生效日期：原文未给出[^infer-capacity-planning]
- 文末列出的延伸阅读包括 Orca、Sarathi-Serve、DistServe 三篇论文，以及 vLLM 与 SGLang 的官方文档与性能基准[^infer-capacity-planning]

# 覆盖范围

## 讲了什么

资料把容量规划归结为三个问题：一台机器能扛多少请求、延迟在什么水位、加卡能不能线性扩展；并强调 LLM 服务的延迟与吞吐强耦合——同一套硬件，批开大吞吐上去、延迟下来，不存在「都要」的配置，因此规划的核心不是算峰值，而是先定服务等级目标（SLO），再找满足 SLO 的最大吞吐[^infer-capacity-planning]。这条主线展开为 [LLM 推理容量规划](../concept/inference-capacity-planning.md) 一页。

指标口径部分定义了首 token 延迟（TTFT，含排队、prefill、首 token 采样）、每 token 输出时间（TPOT，常按「（总时长 − TTFT）÷（输出 token 数 − 1）」计算）与 token 间隔（ITL，相邻两个 token 的间隔），并指出批处理稳定时 TPOT 与 ITL 接近、但 ITL 的高分位更能反映卡顿；吞吐要区分输入 token/s 与输出 token/s（二者成本差一个量级），还要区分峰值吞吐与「满足 SLO 的有效吞吐」；并发用在飞请求数衡量，可用利特尔法则粗算「并发 ≈ 到达率 × 平均驻留时间」。所有指标都要报 P50/P90/P99 分位，并写清模型、量化、并行度、批上限、缓存命中率、输入输出长度分布、是否流式等口径，口径不同数字不可比[^infer-capacity-planning]。

瓶颈定位部分给出四类瓶颈及各自判据：算力受限（prefill 与大 batch 的矩阵乘，计算单元利用率接近峰值，加 batch 吞吐涨但延迟也涨）、显存带宽受限（小 batch 的 decode，理论上限可粗估为「每秒 token 数 ≈ 显存带宽 ÷ 每 token 需读取的字节数」）、KV 容量受限（KV 块使用率接近满格、排队变长、频繁抢占导致吞吐骤降）、调度与通信（张量并行 all-reduce、专家并行 all-to-all、CPU 侧分词与调度、网关序列化，表现为计算单元有空洞而单步计算并不慢）。实操顺序是先看队列长度与 KV 块使用率，再看计算利用率与带宽，最后拆解单步耗时[^infer-capacity-planning]。KV 侧的具体估算见 [KV Cache 容量规划步骤](../procedure/kv-cache-capacity-planning.md)。

压测方法部分给出四条要求：用真实的长度分布（固定 512 输入、512 输出测出来的数字没有意义，真实输入长度常呈「短问答 + 长文档」双峰、输出长度重尾）；用开环到达（闭环压测会掩盖排队、测不出过载点，要用泊松或恒定速率逐步加压到延迟拐点）；分阶段（先固定并发扫延迟曲线找 SLO 边界，再固定到达率测可持续请求速率，最后做过载测试，看一点五倍、两倍负载下是延迟线性上升还是雪崩）；可复现（固定 prompt 集与采样参数、记录版本，换引擎、换量化、换卡之后必须重测，不能外推）[^infer-capacity-planning]。压测设计上的坑另见 [推理服务压测常见误区](../concept/serving-benchmark-pitfalls.md)，批处理机制背景见 [连续批处理（Continuous Batching）](../concept/continuous-batching.md)。

过载保护部分主张：队列无上限等于延迟无上限，必须设排队上限与准入控制，超出就快速失败或降级；分级降级手段包括缩短输出长度上限、关闭投机解码与结构化约束、降低检索条数、切到小模型或直接返回缓存答案，且要有明确的触发阈值与恢复条件；限流要按租户与按 token 双重计，只按请求数限流对长输出无效；超时要端到端，客户端断开后服务端要真正取消请求并释放 KV，否则「幽灵请求」会持续占显存（移动端弱网场景尤其重要）；弹性方面模型加载与预热时间要计入扩容决策，冷启动几十秒到几分钟意味着扩容必须提前触发[^infer-capacity-planning]。

常见误区部分列出：用单请求延迟乘以并发数外推吞吐（二者不是线性关系）、拿厂商基准测试当容量上限、忽略输入长度对 prefill 的影响（长上下文请求的首 token 延迟可能是短请求的几十倍，必须单独设配额）、只压测不监控（上线后要持续看 TTFT 与 TPOT 分位、队列长度、KV 使用率、错误率）。结论是容量规划是持续校准，不是一次性计算[^infer-capacity-planning]。长上下文带来的显存与延迟影响见 [长上下文服务的显存开销](../concept/long-context-serving-memory.md)。

## 没讲什么

- 没有给出任何具体的 SLO 数值、并发上限、显存容量或卡型配置，也没有给出可直接套用的容量计算公式（除利特尔法则与显存带宽粗估两条外）[^infer-capacity-planning]。
- 没有涉及具体引擎的参数配置与调优细节，只把 vLLM、SGLang 文档列为延伸阅读；引擎之间的取舍见 [推理引擎选型流程](../procedure/serving-engine-selection.md)[^infer-capacity-planning]。
- 没有给出压测工具、监控系统或成本模型的具体选型[^infer-capacity-planning]。
- 落地执行的逐步清单见 [容量规划检查清单](../procedure/inference-capacity-planning-checklist.md)[^infer-capacity-planning]。

[^infer-capacity-planning]: 39-infer-capacity-planning.md（容量规划：吞吐、延迟与 SLA）全文
