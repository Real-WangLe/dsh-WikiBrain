---
type: Concept
title: 推理硬件取舍：显存容量、带宽、互联与算力
description: 按顺序看四个维度：显存容量决定能放什么（权重加 KV，长上下文下 KV 常比权重还大）、显存带宽决定 decode 速度上限、互联决定能不能切张量并行、算力尤其低精度算力决定 prefill；此外 CPU、内存与网络也可能先成为瓶颈。
tags:
  - 推理
  - 硬件选型
  - 容量规划
  - 成本优化
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:12:01+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:21+08:00
x-wiki-brain-content-hash: sha256:b732a78a7128ee238899e20aac4a341aa1fc7720d700ea8c2fbf80f226fe2a74
sources:
  - id: infer-cost-latency
    resource: /raw/40-infer-cost-latency.md
    title: 40-infer-cost-latency.md
---

# 推理硬件取舍：显存容量、带宽、互联与算力

## 现象

推理成本不是单价问题，而是「硬件 × 并行策略 × 批大小 × 请求形态」共同决定的系统量；同一张卡配置不同，每百万 token 成本可以差好几倍[^infer-cost-latency]。

选型判断失误通常表现为下面几种可观测现象：

- 低 batch 场景下，同代产品里显存带宽高的型号优势明显，而算力更高的型号并没有更快[^infer-cost-latency]。
- 显存看似够放权重，一上长上下文或高并发就 OOM：KV 的大小正比于并发乘以上下文长度，长上下文场景下常常比权重还大[^infer-cost-latency]。
- 张量并行跨机部署后收益骤降，甚至不如单卡开大批[^infer-cost-latency]。
- 加速卡利用率上不去，瓶颈却在分词、调度、网关序列化或日志上[^infer-cost-latency]。
- 只看「每卡吞吐」而忽略整机与互联成本，得出「贵的卡不划算」的错误结论[^infer-cost-latency]。

## 可能原因

原文给出的取舍顺序是「三个维度按顺序看」，再加上一项常被忽略的资源[^infer-cost-latency]：

1. **显存容量决定「能放什么」**：要同时容纳模型权重与 [KV cache](../concept/kv-cache.md)。容量不足时只能降并发、缩上下文或上 [模型量化](../concept/model-quantization.md)[^infer-cost-latency]。
2. **显存带宽决定 decode 速度**：每秒 token 数的上限约等于带宽除以每 token 需读取的字节数；这是低 batch 下带宽型型号占优的原因[^infer-cost-latency]。带宽受限区里增大 batch，吞吐近似线性上升而单 token 间隔几乎不变，拐点即 [经济批大小](../concept/batch-size-economics.md)[^infer-cost-latency]。
3. **互联决定「能不能切」**：没有高带宽互联就别指望张量并行高效；经验法则是张量并行不跨机。流水并行天然有气泡、会拉长首 token 延迟，一般只在模型大到单机放不下时才考虑；专家并行是 MoE 专用，代价是 all-to-all，对互联更敏感[^infer-cost-latency]。详见 [并行策略](../concept/parallelism-strategies.md)。
4. **算力（尤其低精度算力）决定 prefill 与训练**：新卡上的低精度支持是实打实的吞吐差异，但要看软件栈是否成熟[^infer-cost-latency]。
5. **CPU、内存与网络**：分词、调度、网关序列化、日志，都可能先于加速卡成为瓶颈[^infer-cost-latency]。

与之配套的成本口径是：每百万输出 token 成本 ≈ 每小时总成本 ÷ 每小时产出的百万 token 数，其中每小时总成本 = 单卡小时成本 × 卡数，每小时产出的百万 token 数 = 每秒输出 token 数 × 3600 ÷ 1000000；分母必须用「真实可持续的每秒输出 token」而非峰值[^infer-cost-latency]。展开见 [推理成本模型](../concept/inference-cost-model.md)。

## 排查入口

按投入产出比排序定位，先做无损或近无损的优化，再动硬件与部署形态[^infer-cost-latency]：

1. 先确认瓶颈落在哪个维度：容量、带宽、互联还是算力，抑或 CPU/内存/网络[^infer-cost-latency]。
2. 提高前缀缓存命中、精简系统提示、控制输出长度、把并发上限调到 SLO 拐点——输入 token 走 prefill，可大批并行、可被前缀缓存复用，单位成本低；输出 token 必须逐个 decode，单位成本高一个量级，所以压缩输出比压缩输入更值钱[^infer-cost-latency]。
3. 再上量化（FP8 或 4bit 权重），通常能换来显存与带宽的双重收益，见 [模型量化](../concept/model-quantization.md)[^infer-cost-latency]。
4. 然后看并行与部署形态：能否多副本、能否把 prefill 与 decode 分离、能否把长上下文请求单独分池；能复制就先复制，这是容量规划的第一原则[^infer-cost-latency]。
5. 最后才考虑投机解码、专家卸载这类复杂优化，它们收益高度依赖负载形态[^infer-cost-latency]。
6. 每一步都要用同一套压测口径验证，否则容易出现「优化了某个指标、整体成本没降」；同时不要忽略 P99，把均值压得很低而 P99 翻倍的配置在交互产品里是负优化[^infer-cost-latency]。

相关页面：[KV cache](../concept/kv-cache.md)、[并行策略](../concept/parallelism-strategies.md)、[模型量化](../concept/model-quantization.md)、[经济批大小](../concept/batch-size-economics.md)、[推理成本模型](../concept/inference-cost-model.md)。

[^infer-cost-latency]: 40-infer-cost-latency.md，「硬件取舍」「批大小的非线性」「并行策略的取舍」「成本模型粗算」「优化顺序」「常见误区」各节。
