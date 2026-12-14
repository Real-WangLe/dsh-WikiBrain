---
type: Procedure
title: 推理成本优化顺序：从无损手段到复杂优化
description: 按投入产出比排序的成本优化流程：先做提高前缀缓存命中、精简系统提示、控制输出长度、把并发上限调到 SLO 拐点等近无损手段，再上量化，然后看并行与部署形态，最后才考虑投机解码与专家卸载，每步用同一套压测口径验证。
tags:
  - 推理成本
  - 成本优化
  - 容量规划
  - 延迟
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:12:01+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:17+08:00
x-wiki-brain-content-hash: sha256:87d1eae365f11e3fe8ffcbd7a830cf286003decbc573f1d1adbe6d6b7535e93a
sources:
  - id: infer-cost-latency
    resource: /raw/40-infer-cost-latency.md
    title: 40-infer-cost-latency.md
---

# 推理成本优化顺序：从无损手段到复杂优化

## 适用条件

- 在线推理服务成本偏高，需要按投入产出比排序、分阶段推进优化时[^infer-cost-latency]。
- 已经能测出「真实可持续的每秒输出 token」，而不是拿峰值吞吐当分母[^infer-cost-latency]。
- 成本口径按整机与互联成本核算，而不是只看每卡吞吐[^infer-cost-latency]。

## 步骤

1. 先做无损或近无损的手段：提高前缀缓存命中、精简系统提示、控制输出长度、把并发上限调到 SLO 拐点[^infer-cost-latency]。相关页面：[前缀缓存](../concept/prefix-caching.md)、[批大小经济学](../concept/batch-size-economics.md)。
2. 优先压缩输出而不是输入：输入 token 走 prefill，可以大批并行、可以被前缀缓存复用，单位成本低；输出 token 必须逐个 decode，单位成本高一个量级[^infer-cost-latency]。具体做法是限制输出长度上限、让模型少说废话、用结构化输出替代长段落[^infer-cost-latency]。
3. 再上量化：FP8 或 4bit 权重，通常能换来显存与带宽的双重收益[^infer-cost-latency]。详见 [模型量化](../concept/model-quantization.md)。
4. 然后看并行与部署形态：能否多副本、能否把 prefill 与 decode 分离、能否把长上下文请求单独分池[^infer-cost-latency]。副本是最「无聊」也最有效的扩展方式——延迟不退化、故障域独立、扩缩容简单，能复制就先复制[^infer-cost-latency]。
5. 最后才考虑投机解码、专家卸载这类复杂优化，它们收益高度依赖负载形态[^infer-cost-latency]。详见 [投机解码](../concept/speculative-decoding.md)、[MoE 专家并行](../concept/moe-expert-parallelism.md)。
6. 每一步都用同一套压测口径验证，否则很容易出现「优化了某个指标、整体成本没降」的情况[^infer-cost-latency]。成本口径见 [推理成本模型](../concept/inference-cost-model.md)，容量规划见 [推理容量规划检查清单](../procedure/inference-capacity-planning-checklist.md)。

## 注意

- 成本公式：每百万输出 token 成本 ≈ 每小时总成本 ÷ 每小时产出的百万 token 数；其中每小时总成本 = 单卡小时成本 × 卡数，每小时产出的百万 token 数 = 每秒输出 token 数 × 3600 ÷ 1000000[^infer-cost-latency]。分母要用真实可持续的每秒输出 token，它等于峰值吞吐乘以有效利用率，而有效利用率通常远低于一（请求有峰谷、有排队、有 KV 抢占、有失败重试）[^infer-cost-latency]。
- 别把「每卡吞吐」当成「每元吞吐」：贵的卡可能更划算，要看整机与互联成本[^infer-cost-latency]。
- 别用离线批处理的吞吐给在线服务做预算[^infer-cost-latency]。
- 别忽略 P99：一个把均值压得很低、P99 翻倍的配置，在交互产品里是负优化[^infer-cost-latency]。
- 别忘记算人力：引擎越多、配置越杂，运维成本会吃掉硬件省下的钱[^infer-cost-latency]。
- 隐性成本是闲置：为峰值配置的常驻容量在低谷时依然计费，混合部署（把离线批处理塞进低谷）、弹性伸缩、按优先级抢占都是在提高利用率[^infer-cost-latency]。
- 「经济批大小」由模型大小、硬件的带宽与算力之比、序列长度共同决定，必须实测，套公式不可靠[^infer-cost-latency]。

[^infer-cost-latency]: 40-infer-cost-latency.md《成本与延迟优化：批大小、并行与硬件选择》——「成本模型粗算」「优化顺序」「常见误区」各节。
