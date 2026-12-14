---
type: Concept
title: 批大小的非线性：带宽受限区、计算受限区与经济批大小
description: decode 每步都要重读权重，batch 小时带宽受限、吞吐随 batch 近似线性上升且 token 间隔几乎不变；batch 增大后进入计算受限区、单 token 间隔上升、尾延迟恶化，最终由 KV 占用与排队主导；经济批大小即在满足 SLO 前提下能开的最大 batch，必须实测。
tags:
  - 推理成本
  - 批大小
  - 延迟优化
  - 容量规划
  - 吞吐
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:12:01+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:16+08:00
x-wiki-brain-content-hash: sha256:f891d91b65c6ea5c86bf3e6cc5d25f1b1a55976d49861e86f4051e841134e6b0
sources:
  - id: infer-cost-latency
    resource: /raw/40-infer-cost-latency.md
    title: 40-infer-cost-latency.md
---

# 批大小的非线性：带宽受限区、计算受限区与经济批大小

## 现象

推理成本不是单价问题，而是「硬件 × 并行策略 × 批大小 × 请求形态」共同决定的系统量；同一张卡配置不同，每百万 token 成本可以差好几倍[^infer-cost-latency]。批大小对吞吐与延迟的影响分三段：

1. **带宽受限区**：batch 小的时候，读权重的带宽开销摊到很薄的 token 上，算力大量闲置；此时增大 batch，吞吐近似线性上升，而每个 token 的间隔几乎不变[^infer-cost-latency]。
2. **计算受限区**：batch 继续增大，权重读取被摊薄，算力开始成为瓶颈；此时单 token 间隔随 batch 上升，尾延迟恶化[^infer-cost-latency]。
3. **KV 与排队主导区**：再往上，KV 占用与排队时间主导，吞吐增长停滞甚至下降[^infer-cost-latency]。

由此存在一个「经济批大小」：在延迟满足服务等级目标（Service Level Objective, SLO）的前提下能开的最大 batch[^infer-cost-latency]。

另一个可见现象是 token 间隔上的**尖刺**：prefill 与 decode 混批时，一个长 prefill 插进来会让同批所有 decode 请求卡住一步[^infer-cost-latency]。

## 可能原因

decode 阶段每生成一个 token，都要把参与计算的权重读一遍，这是带宽受限区的根源：batch 太小时带宽开销无法摊薄，算力闲置[^infer-cost-latency]。batch 增大后权重读取被摊薄，瓶颈从带宽转移到算力，于是单 token 间隔开始随 batch 上升[^infer-cost-latency]。

再往上，瓶颈转移到显存与排队：KV 的大小正比于并发乘以上下文长度，长上下文场景下常常比权重还大，因此 KV 占用会先于算力封顶（参见 [长上下文服务的显存问题](../concept/long-context-serving-memory.md) 与 [KV cache](../concept/kv-cache.md)）[^infer-cost-latency]。

混批尖刺的原因是长 prefill 与 decode 共享同一步计算。两种主流缓解手段：把长 prefill 切块插入，或把 prefill 与 decode 分到不同机器上；后者的代价是 KV 要跨机传输[^infer-cost-latency]。

## 排查入口

- **不要套公式**：经济批大小由模型大小、硬件的带宽与算力之比、序列长度共同决定，必须实测[^infer-cost-latency]。
- **统一压测口径**：每一步优化都要用同一套压测口径验证，否则容易出现「优化了某个指标、整体成本没降」[^infer-cost-latency]。
- **看 P99 而不是均值**：一个把均值压得很低、P99 翻倍的配置，在交互产品里是负优化[^infer-cost-latency]。
- **把并发上限调到 SLO 拐点**：这属于无损或近无损的第一档优化动作[^infer-cost-latency]。
- **成本分母用真实可持续吞吐**：每百万输出 token 成本的分母应取「真实可持续的每秒输出 token」，即峰值吞吐乘以有效利用率，而有效利用率通常远低于一（峰谷、排队、KV 抢占、失败重试），详见 [推理成本模型](../concept/inference-cost-model.md)[^infer-cost-latency]。
- **扩展优先复制**：能复制就先复制，多副本加负载均衡延迟不退化、故障域独立，是容量规划的第一原则，参见 [推理容量规划](../concept/inference-capacity-planning.md)[^infer-cost-latency]。
- **批的调度形态**：连续批处理决定了 batch 如何随请求到达动态拼装，是观察上述三段曲线的实际载体，参见 [连续批处理](../concept/continuous-batching.md)[^infer-cost-latency]。

[^infer-cost-latency]: 40-infer-cost-latency.md，《成本与延迟优化：批大小、并行与硬件选择》「批大小的非线性」「硬件取舍」「成本模型粗算」「优化顺序」「常见误区」各节
