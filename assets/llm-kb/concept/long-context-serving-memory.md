---
type: Concept
title: 长上下文推理显存构成与分块 prefill
description: 长上下文推理显存由 KV cache、prefill 激活峰值、注意力工作区与权重框架开销组成，KV cache 常是解码阶段最大项，分块 prefill 可压平激活峰值但抬高首 token 延迟；长上下文请求的首 token 延迟可能远高于短请求，容量规划需单独设配额。
tags:
  - 长上下文
  - 显存
  - KV cache
  - 分块 prefill
  - 推理服务
  - 容量规划
  - TTFT
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:02:00+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:09:38+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:54+08:00
x-wiki-brain-content-hash: sha256:4f3838f69dd792ab42abdcccb814e68cf61b69715957e5e4ea7f27181395131e
sources:
  - id: infer-capacity-planning
    resource: /raw/39-infer-capacity-planning.md
    title: 39-infer-capacity-planning.md
  - id: arch-long-context
    resource: /raw/08-arch-long-context.md
    title: 08-arch-long-context.md
---

# 长上下文推理显存构成与分块 prefill

# 现象

「支持 1M 上下文」这类宣传语至少包含三件独立的事：算力上算得动、显存上装得下、能力上真的用得上；窗口数字本身不能保证模型「记得住」[^arch-long-context]。

在服务侧，最典型的表现是：配置了 128K 窗口，实际并发一上来就 OOM。原文指出「窗口 128K」在实际服务里常被 KV cache 卡住——一个 70B 级（80 层左右）模型的单条 128K 请求就可能要几十 GiB[^arch-long-context]。

另一类现象是长请求的 prefill 形成尖峰，拖垮同批其他请求，表现为尾延迟恶化而非均值恶化[^arch-long-context]。

从服务指标看，长上下文的影响集中在首 token 延迟（Time To First Token, TTFT）：TTFT 从请求发出到第一个 token 返回，包含排队、prefill 与首 token 采样，对话类产品对它最敏感；长上下文请求的首 token 延迟可能是短请求的几十倍，容量规划时必须单独设配额[^infer-capacity-planning]。

# 可能原因

长上下文推理的显存由几块组成，量级差别很大[^arch-long-context]：

- **KV cache**：随「层数 × KV 头数 × 头维 × 序列长度 × 并发」线性增长，在解码阶段通常是最大项，且会随对话轮次持续累积[^arch-long-context]。
- **激活与中间张量**：prefill 阶段一次性处理整段输入，中间激活的峰值很高；分块（chunked prefill）可以把它压平，代价是首 token 延迟上升[^arch-long-context]。
- **注意力工作区**：即使有 FlashAttention，仍需要片上暂存和部分中间结果[^arch-long-context]。
- **权重与框架开销**：固定成本[^arch-long-context]。

此外，标准注意力要显式构造 n×n 的分数矩阵 S，计算量与 S 的显存都随 n² 增长；序列从 8K 拉到 128K，n² 项涨 256 倍，显存直接爆掉[^arch-long-context]。FlashAttention 通过分块 + 在线 softmax + 反向重计算，全程不把 n×n 的 S 写回 HBM，把显存从 O(n²) 降到 O(n)，且是精确计算而非近似；但它没有改变 O(n²) 的计算量本身[^arch-long-context]。

真正的瓶颈往往不是浮点运算而是显存带宽：注意力的每一步都要把大矩阵在 HBM 与片上 SRAM 之间搬运，搬运时间远超计算时间，优化目标是少读写而不是少做乘加[^arch-long-context]。

在容量视角下，显存被 KV 占满会表现为 KV 块使用率接近满格、排队变长、频繁抢占（重算或换出），吞吐骤降，这类情况归为「KV 容量受限」，与算力受限、显存带宽受限、调度与通信受限并列[^infer-capacity-planning]。

# 排查入口

1. **先按公式复算 KV cache 容量**：用 KV cache 的公式代入层数、KV 头数、头维、序列长度与并发；层数与 KV 头数不同的模型，用同一个公式自己复算即可[^arch-long-context]。容量测算方法见 [KV cache 容量规划](../procedure/kv-cache-capacity-planning.md)，公式本身见 [KV Cache](../concept/kv-cache.md)。
2. **确认瓶颈落在哪一块**：区分解码阶段的 KV cache 累积、prefill 的激活峰值、注意力工作区与固定开销，再决定压哪一项[^arch-long-context]。
3. **服务侧用分块 prefill 控制峰值显存**，接受首 token 延迟上升的代价[^arch-long-context]。
4. **用前缀缓存复用固定系统提示**，减少重复 prefill 与重复占用[^arch-long-context]；机制见 [前缀缓存](../concept/prefix-caching.md)。
5. **降低单请求显存占用**：工程上要么降并发，要么用量化 KV，要么靠前缀缓存复用[^arch-long-context]；量化手段见 [KV cache 压缩与量化](../concept/kv-cache-compression.md)。
6. **关注尾延迟而非均值**：长请求的 prefill 是尖峰，容易拖垮同批其他请求[^arch-long-context]。
7. **区分三个长度**：训练长度、推理窗口配置、有效上下文长度是三个不同的数，第三个往往最小，也最该被测量；先测有效长度，再谈窗口[^arch-long-context]。
8. **给长上下文请求单独设配额**：忽略输入长度对 prefill 的影响是常见误区，长上下文请求的首 token 延迟可能是短请求的几十倍，必须单独设配额[^infer-capacity-planning]。
9. **先定 SLO 再找最大吞吐**：LLM 服务的延迟与吞吐强耦合，不存在「都要」的配置，规划核心不是算峰值，而是先定服务等级目标，再找满足 SLO 的最大吞吐；所有指标都要报 P50/P90/P99 分位数，均值会掩盖尾延迟[^infer-capacity-planning]。
10. **按四类瓶颈定位**：算力受限、显存带宽受限、KV 容量受限、调度与通信；实操上先看队列长度与 KV 块使用率，再看计算利用率与带宽，最后拆解单步耗时[^infer-capacity-planning]。
11. **配过载保护**：队列无上限等于延迟无上限，必须设排队上限与准入控制，超出就快速失败或降级；超时要端到端，客户端断开后服务端要真正取消请求并释放 KV，否则「幽灵请求」会持续占显存[^infer-capacity-planning]。

注意力算子层面的分块与 IO 优化细节见 [FlashAttention](../concept/flash-attention.md)，原始资料摘要见 [FlashAttention 与长上下文（资料）](../source/flash-attention-long-context.md)。

容量规划的整体主线见 [推理服务容量规划](../concept/inference-capacity-planning.md)，逐项核对见 [推理服务容量规划检查清单](../procedure/inference-capacity-planning-checklist.md)，本页所引容量规划资料的摘要见 [容量规划：吞吐、延迟与 SLA（资料）](../source/inference-capacity-planning.md)。

需要注意，窗口大不等于记得住：「迷失在中间」现象下，关键信息放在长文开头或结尾能被找到，放在中段召回率明显下降；长文干扰项会拉低精度，多跳推理比单点检索难得多，模型还可能「假装读到」而编造细节。因此长上下文不能简单替代检索增强，长文场景优先做「检索 + 精读」两级[^arch-long-context]。

[^infer-capacity-planning]: 39-infer-capacity-planning.md，《容量规划：吞吐、延迟与 SLA》——「指标口径」「瓶颈定位」「过载保护」「常见误区」各节。
[^arch-long-context]: 08-arch-long-context.md，《长上下文：FlashAttention、分块与位置外推》——「复杂度与 IO 瓶颈」「FlashAttention 的分块与重计算」「长上下文的显存构成」「常见误解：窗口大 ≠ 记得住」「实践建议」各节。
