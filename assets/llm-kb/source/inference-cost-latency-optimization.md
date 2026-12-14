---
type: Source
title: 推理成本与延迟优化：批大小、并行与硬件（资料摘要）
description: 一份讲推理成本由「硬件 × 并行策略 × 批大小 × 请求形态」共同决定的资料：批大小的带宽受限区与计算受限区、经济批大小、prefill/decode 混批干扰、并行策略取舍、硬件四维度、每百万 token 成本粗算与优化顺序。
tags:
  - 推理成本
  - 延迟优化
  - 批大小
  - 并行策略
  - 硬件选型
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:12:01+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:35+08:00
x-wiki-brain-content-hash: sha256:3749dfdb7567b11a179ad8b2c749fe9c3a87bce1dfe88e33270035e91c2b2f01
sources:
  - id: infer-cost-latency
    resource: /raw/40-infer-cost-latency.md
    title: 40-infer-cost-latency.md
---

# 推理成本与延迟优化：批大小、并行与硬件（资料摘要）

# 资料信息

- 原始资料：`/raw/40-infer-cost-latency.md`，标题《成本与延迟优化：批大小、并行与硬件选择》[^infer-cost-latency]
- 版本、作者、生效日期：原文未给出[^infer-cost-latency]
- 资料性质：概念性说明，讲的是几条曲线如何互相牵制，不含具体报价与硬件参数[^infer-cost-latency]
- 原文的核心判断：推理成本不是一个单价问题，而是「硬件 × 并行策略 × 批大小 × 请求形态」共同决定的系统量；同一张卡配置不同，每百万 token 成本可以差好几倍[^infer-cost-latency]

# 覆盖范围

**讲了什么**

- 批大小的非线性：batch 小时处于带宽受限区，吞吐近似线性上升而每个 token 的间隔几乎不变；batch 继续增大后权重读取被摊薄、算力成为瓶颈，进入计算受限区，单 token 间隔随 batch 上升、尾延迟恶化；再往上 KV 占用与排队时间主导，吞吐增长停滞甚至下降[^infer-cost-latency]。由此引出「经济批大小」——在延迟满足服务等级目标（Service Level Objective, SLO）的前提下能开的最大 batch，由模型大小、硬件的带宽与算力之比、序列长度共同决定，必须实测，套公式不可靠。展开见 [批大小的经济学](../concept/batch-size-economics.md)[^infer-cost-latency]。
- prefill 与 decode 混批的额外干扰：一个长 prefill 插进来会让同批所有 decode 请求卡住一步，表现为 token 间隔上的尖刺；两种主流缓解手段是把长 prefill 切块插入，或把 prefill 与 decode 分到不同机器上，后者的代价是 KV 要跨机传输[^infer-cost-latency]。
- 并行策略的取舍：张量并行切层内矩阵、每层需要一到两次 all-reduce，同时降低单卡显存和单步延迟，但强依赖高带宽互联，经验法则是张量并行不跨机；流水并行切层、天然有气泡，主要用于训练，推理里会拉长首 token 延迟，一般只在模型大到单机放不下时才考虑；专家并行是 MoE 专用，代价是 all-to-all，对互联更敏感；副本是最「无聊」也最有效的扩展方式，延迟不退化、故障域独立、扩缩容简单，「能复制就先复制」是容量规划的第一原则。展开见 [并行策略](../concept/parallelism-strategies.md)[^infer-cost-latency]。
- 硬件取舍按顺序看显存容量、显存带宽、互联与算力（原文表述为「三个维度」，实际列出四项）：显存容量决定「能放什么」，即模型权重加 KV cache，而 KV 的大小正比于并发乘以上下文长度，长上下文场景下常常比权重还大；显存带宽决定 decode 速度，每秒 token 数的上限约等于带宽除以每 token 需读取的字节数；互联决定「能不能切」，没有高带宽互联就别指望张量并行高效；算力（尤其低精度算力）决定 prefill 与训练。此外还有常被忽略的 CPU、内存与网络，分词、调度、网关序列化、日志都可能先于加速卡成为瓶颈。展开见 [推理硬件选型](../concept/hardware-selection-for-inference.md)[^infer-cost-latency]。
- 成本模型粗算：每百万输出 token 成本 ≈ 每小时总成本 ÷ 每小时产出的百万 token 数，其中每小时总成本 = 单卡小时成本 × 卡数，每小时产出的百万 token 数 = 每秒输出 token 数 × 3600 ÷ 1000000；分母要用「真实可持续的每秒输出 token」而不是峰值，它等于峰值吞吐乘以有效利用率，而有效利用率通常远低于一（请求有峰谷、有排队、有 KV 抢占、有失败重试）。展开见 [推理成本模型](../concept/inference-cost-model.md)[^infer-cost-latency]。
- 输入与输出的成本不对称：输入 token 走 prefill，可以大批并行、可以被前缀缓存复用，单位成本低；输出 token 必须逐个 decode，单位成本高一个量级，所以压缩输出比压缩输入更值钱——限制输出长度上限、让模型少说废话、用结构化输出替代长段落，收益都很直接[^infer-cost-latency]。
- 隐性成本是闲置：为峰值配置的常驻容量在低谷时依然计费，混合部署（把离线批处理塞进低谷）、弹性伸缩、按优先级抢占都是在提高利用率。容量规划视角见 [推理容量规划](../concept/inference-capacity-planning.md)[^infer-cost-latency]。
- 优化顺序（按投入产出比）：先做无损或近无损的——提高前缀缓存命中、精简系统提示、控制输出长度、把并发上限调到 SLO 拐点；再上量化——FP8 或 4bit 权重，通常能换来显存与带宽的双重收益；然后看并行与部署形态——能否多副本、能否把 prefill 与 decode 分离、能否把长上下文请求单独分池；最后才考虑投机解码、专家卸载这类复杂优化，它们收益高度依赖负载形态。每一步都要用同一套压测口径验证。展开见 [推理成本优化顺序](../procedure/inference-cost-optimization-order.md)[^infer-cost-latency]。
- 常见误区：把「每卡吞吐」当成「每元吞吐」（贵的卡可能更划算，要看整机与互联成本）；用离线批处理的吞吐给在线服务做预算；忽略 P99（把均值压得很低、P99 翻倍的配置在交互产品里是负优化）；忘记算人力（引擎越多、配置越杂，运维成本会吃掉硬件省下的钱）[^infer-cost-latency]。

**没讲什么**

- 没有给出任何具体硬件型号、单价、报价或实测吞吐数字[^infer-cost-latency]。
- 没有给出 SLO 的具体阈值、经济批大小的计算公式或推荐取值，原文明确说「必须实测，套公式不可靠」[^infer-cost-latency]。
- 没有给出各并行策略的具体并行度、互联带宽门槛等参数[^infer-cost-latency]。
- 延伸阅读只列出若干文献标题（如 Efficiently Scaling Transformer Inference、DistServe、Sarathi-Serve、Roofline、Megatron-LM），未展开内容[^infer-cost-latency]。

[^infer-cost-latency]: /raw/40-infer-cost-latency.md（《成本与延迟优化：批大小、并行与硬件选择》）
