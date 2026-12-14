---
type: Concept
title: 推理引擎评测的三个误区
description: 拿厂商 benchmark 直接做容量规划、只看 tokens/s 不看首 token 延迟与 P99、以为换引擎能解决一切——三点误区及各自的正确做法；补充把每卡吞吐当每元吞吐、用离线批处理吞吐给在线服务做预算、忽略 P99 与人力运维成本四类成本侧误区。
tags:
  - 推理引擎
  - 容量规划
  - 性能评测
  - 延迟指标
  - 成本优化
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:49:05+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:12:01+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:17+08:00
x-wiki-brain-content-hash: sha256:5370ea998efdf12cc69a64e2578d27284861f524721831fe08d0e5c80b9ecdc5
sources:
  - id: infer-cost-latency
    resource: /raw/40-infer-cost-latency.md
    title: 40-infer-cost-latency.md
  - id: infer-serving-engines
    resource: /raw/31-infer-serving-engines.md
    title: 31-infer-serving-engines.md
---

# 推理引擎评测的三个误区

推理引擎是介于模型权重与线上接口之间的一层软件，负责把请求排进批次、管理 KV cache、挑选 attention 与矩阵乘的 kernel、把 token 流式吐回客户端。同一个模型换一个引擎，吞吐差两三倍、尾延迟差一个数量级都很常见，因此它既是部署成本里最容易被低估的变量，也是最难事后替换的组件[^infer-serving-engines]。正因为差异大，围绕引擎的评测与选型最容易出现三类系统性误区。除引擎选型本身之外，成本侧的评测同样有一组反复出现的误区，一并列在下面[^infer-cost-latency]。

# 现象

**误区一：拿厂商 benchmark 的数字直接做容量规划。** 把公开 benchmark 的吞吐数字当作线上可达到的容量，据此推算需要几张卡、能承载多少 QPS[^infer-serving-engines]。

**误区二：只看 tokens/s，不看首 token 延迟与 P99。** 用单一吞吐指标评价引擎优劣，忽略首 token 延迟（Time To First Token, TTFT）与尾延迟[^infer-serving-engines]。

**误区三：以为换引擎能解决一切。** 把成本或延迟问题一律归因于引擎选型，指望换一个引擎就能整体改善[^infer-serving-engines]。

成本侧还有四类常被忽略的误区[^infer-cost-latency]：

- **误区四：把「每卡吞吐」当成「每元吞吐」。** 贵的卡可能更划算，要看整机与互联成本，而不是单卡跑分[^infer-cost-latency]。
- **误区五：用离线批处理的吞吐给在线服务做预算。** 离线批处理没有排队与 SLO 约束，其吞吐不能直接换算成在线容量[^infer-cost-latency]。
- **误区六：忽略 P99。** 一个把均值压得很低、P99 翻倍的配置，在交互产品里是负优化[^infer-cost-latency]。
- **误区七：忘记算人力。** 引擎越多、配置越杂，运维成本会吃掉硬件省下的钱[^infer-cost-latency]。

# 可能原因

- 厂商 benchmark 的数字通常在理想 prompt 长度、无并发竞争、关闭采样的条件下取得，搬到线上会严重高估实际容量[^infer-serving-engines]。
- 交互式产品的体验由首字延迟和尾延迟决定，平均吞吐高并不等于用户感知快；只盯 tokens/s 会掩盖长尾请求的问题[^infer-serving-engines]。
- 量化方案、批上限、前缀缓存命中率对成本的影响往往比引擎本身更大，因此换引擎未必是收益最高的动作[^infer-serving-engines]。
- 推理成本不是单价问题，而是「硬件 × 并行策略 × 批大小 × 请求形态」共同决定的系统量；同一张卡配置不同，每百万 token 成本可以差好几倍[^infer-cost-latency]。
- 成本公式的分母若取峰值吞吐而不是「真实可持续的每秒输出 token」，会系统性低估成本——有效利用率通常远低于一，请求有峰谷、有排队、有 KV 抢占、有失败重试[^infer-cost-latency]。
- 输入与输出的成本不对称：输入 token 走 prefill，可以大批并行、可以被前缀缓存复用，单位成本低；输出 token 必须逐个 decode，单位成本高一个量级[^infer-cost-latency]。
- 为峰值配置的常驻容量在低谷时依然计费，闲置是容易被漏算的隐性成本[^infer-cost-latency]。

# 排查入口

1. 不要直接采信公开 benchmark 数字，用自己的流量分布做一轮 A/B 压测[^infer-serving-engines]。
2. 统一指标口径后再比较：模型版本、量化、并行度、长度分布都要对齐[^infer-serving-engines]。
3. 指标上同时看吞吐与延迟，把 TTFT 与 P99 纳入评价，而不只是 tokens/s[^infer-serving-engines]。
4. 在换引擎之前，先核查量化方案、批上限与前缀缓存命中率这些影响更大的变量[^infer-serving-engines]。
5. 保留随时切回原引擎的能力，避免一次性不可逆迁移[^infer-serving-engines]。
6. 成本统一按「每百万输出 token 成本 ≈ 每小时总成本 ÷ 每小时产出的百万 token 数」比较，其中每小时总成本 = 单卡小时成本 × 卡数，每小时产出的百万 token 数 = 每秒输出 token 数 × 3600 ÷ 1000000[^infer-cost-latency]。
7. 分母用真实可持续的每秒输出 token（峰值吞吐 × 有效利用率），不要用峰值[^infer-cost-latency]。
8. 按投入产出比排序优化：先做无损或近无损的（提高前缀缓存命中、精简系统提示、控制输出长度、把并发上限调到 SLO 拐点），再上量化（FP8 或 4bit 权重），然后看并行与部署形态（多副本、prefill 与 decode 分离、长上下文请求单独分池），最后才考虑投机解码、专家卸载这类复杂优化[^infer-cost-latency]。
9. 把人力与运维成本一并计入选型账：引擎越多、配置越杂，运维成本会吃掉硬件省下的钱[^infer-cost-latency]。
10. 每一步都用同一套压测口径验证，否则很容易出现「优化了某个指标、整体成本没降」的情况[^infer-cost-latency]。

各引擎的定位与取舍见 [推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍](../source/inference-serving-engines.md)；按模型支持、硬件、运维、负载形态逐项决策的流程见 [推理引擎选型流程](../procedure/serving-engine-selection.md)；前缀缓存命中率所依赖的底层机制见 [KV cache](../concept/kv-cache.md)。成本口径与粗算公式见 [推理成本模型](../concept/inference-cost-model.md)；显存容量、带宽、互联与算力的取舍顺序见 [推理硬件选型](../concept/hardware-selection-for-inference.md)；副本优先、按 SLO 拐点定容量的做法见 [推理容量规划](../concept/inference-capacity-planning.md)。

[^infer-serving-engines]: 推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍（/raw/31-infer-serving-engines.md）「常见误区」节
[^infer-cost-latency]: 成本与延迟优化：批大小、并行与硬件选择（/raw/40-infer-cost-latency.md）「成本模型粗算」「优化顺序」「常见误区」节
