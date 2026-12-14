---
type: Concept
title: Mamba 的选择性状态机制
description: 让 B、C 与步长 Δ 随输入变化，使模型能按内容决定记住或丢弃信息；代价是打破时不变、卷积技巧失效，需要硬件友好的选择性扫描实现。
tags:
  - 状态空间模型
  - Mamba
  - 选择性扫描
  - 混合架构
  - 长上下文
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:21:42+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:59+08:00
x-wiki-brain-content-hash: sha256:7b61f48188a2c5a23ecd86e4ac72166e08205d00157f1f916fd6e243e9a1e1b1
sources:
  - id: ssm-hybrid-architectures
    resource: /raw/10-arch-ssm-hybrid.md
    title: 10-arch-ssm-hybrid.md
---

# Mamba 的选择性状态机制

## 现象

早期 SSM（如 S4）的参数 A、B、C 与输入无关，是线性时不变系统，因此可以高效地用卷积实现；但「与输入无关」也意味着模型无法根据内容决定「记住什么、忘掉什么」——例如遇到一个关键实体名时，它没有办法选择性地把它写进状态[^ssm-hybrid-architectures]。

Mamba 的关键改动是让 B、C 和步长 Δ 变成输入的函数，即选择性机制：Δ 控制状态的更新速率，相当于一个由内容决定的门，模型因此可以按需保留或丢弃信息，在语言建模上接近 Transformer 的表现[^ssm-hybrid-architectures]。

这一机制建立在 SSM 的基本递推之上：离散化后 h_t = Ā h_{t−1} + B̄ x_t，y_t = C h_t，隐状态 h 的维度固定、与序列长度无关，因此计算量 O(n)、推理显存 O(1)[^ssm-hybrid-architectures]。选择性的作用点正是这条递推里的 B、C 与 Δ。

## 可能原因

选择性机制之所以必要，根源在 SSM 与注意力的本质取舍：注意力让每个位置直接读取全部历史，是「无损检索、平方成本」（O(n²) 计算与 O(n) 的 KV 缓存）；SSM 只通过一个固定容量的状态「记住」历史，是「有损压缩、线性成本」，信息必须挤进一个定长的向量里[^ssm-hybrid-architectures]。

在时不变系统下，模型没有任何手段调节这种压缩——哪些信息进入状态、以多快速度更新，全由固定参数决定。让 B、C、Δ 随输入变化，就是把「压缩策略」交给内容本身来决定[^ssm-hybrid-architectures]。

代价是「时不变」被打破，卷积技巧失效，只能走并行扫描（parallel scan）[^ssm-hybrid-architectures]。Mamba 的工程贡献之一就是硬件友好的选择性扫描实现：把状态留在片上 SRAM，减少 HBM 往返，并用重计算降低反向显存；这类「IO 感知」的 kernel 设计，与 [FlashAttention](../concept/flash-attention.md) 的思路一脉相承[^ssm-hybrid-architectures]。

## 排查入口

评估或落地选择性状态机制时，可以从以下几个入口逐项核对：

1. **确认是否仍可走卷积路径。** 一旦 B、C、Δ 变成输入的函数，时不变性被打破，卷积核实现不再成立，必须依赖并行扫描；若推理框架只支持卷积形式的 SSM，需要先确认其 kernel 覆盖范围[^ssm-hybrid-architectures]。
2. **核对 kernel 的 IO 行为。** 关注状态是否留在片上 SRAM、是否用重计算换显存，这类设计与 [FlashAttention](../concept/flash-attention.md) 同属 IO 感知思路，是长序列下显存与延迟表现的关键[^ssm-hybrid-architectures]。
3. **检查状态容量是否匹配任务。** 状态容量是可调参数，但「多大才够」没有通用答案，取决于任务对记忆精度的要求；SSM 没有窗口概念，状态容量就是隐含的记忆上限，超出后照样遗忘[^ssm-hybrid-architectures]。
4. **判断是否需要混合结构。** 纯 SSM 的短板集中在需要精确回忆的任务上（从长文中逐字取出字符串、按位置复制、做多跳精确引用），固定容量的状态天生不适合「无损存储」；此时应转向 [混合 SSM-注意力架构](../concept/hybrid-ssm-attention-architectures.md)，用少数标准注意力层提供精确检索的「锚点」[^ssm-hybrid-architectures]。
5. **不要只看困惑度或通用榜单。** 应构造长文精确检索（needle 变体）、顺序敏感任务（复制、排序、计数）、多跳引用三类任务来验证；同时注意「线性复杂度」不等于全面更优——短序列上优势不明显，质量与生态差距反而更突出[^ssm-hybrid-architectures]。

背景知识参见 [状态空间模型](../concept/state-space-models.md)。

[^ssm-hybrid-architectures]: 10-arch-ssm-hybrid.md，「SSM 与注意力的根本差异」「Mamba 的选择性状态」「混合架构的动机」「现状与局限」「实践建议」「常见误区」各节。
