---
type: Concept
title: 状态空间模型（SSM）
description: 用固定大小隐状态递推扫描序列的模型族：计算随长度线性增长、推理显存恒定，训练可用并行扫描或卷积核，代价是状态压缩带来的有损记忆。
tags:
  - SSM
  - Mamba
  - 序列建模
  - 线性复杂度
  - 混合架构
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:21:42+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:28+08:00
x-wiki-brain-content-hash: sha256:040e7567fcdf04e1f70a8dd0b719316eb5721a9f07b3c2c45ea1f22bc54c3dbe
sources:
  - id: ssm-hybrid-architectures
    resource: /raw/10-arch-ssm-hybrid.md
    title: 10-arch-ssm-hybrid.md
---

# 状态空间模型（SSM）

状态空间模型（State Space Model, SSM）用固定大小的隐状态递推地扫描序列，是与 [自注意力（Self-Attention）](../concept/self-attention.md) 完全不同的建模路径：计算随长度线性增长，推理显存恒定。Mamba 及其后续把这条路推到可与 Transformer 竞争的质量水平，[混合 SSM-注意力架构](../concept/hybrid-ssm-attention-architectures.md) 则试图同时拿到两者好处[^ssm-hybrid-architectures]。

# 现象

- 计算量随序列长度线性增长（O(n)），推理显存为 O(1)，不随上下文增长；而注意力是 O(n²) 计算加 O(n) 的 [KV 缓存](../concept/kv-cache.md)[^ssm-hybrid-architectures]。
- 短板集中在需要精确回忆的任务：从长文中逐字取出一个字符串、按位置复制、做多跳精确引用[^ssm-hybrid-architectures]。
- 它没有「上下文窗口」的概念，但状态容量就是隐含的记忆上限，超出后照样遗忘[^ssm-hybrid-architectures]。
- 线性复杂度省的是长序列成本，短序列上优势不明显，质量与生态的差距反而更突出[^ssm-hybrid-architectures]。
- 长度泛化来自递推本身而非位置编码，实际表现需要专门评测，学术结果与生产表现常有差距[^ssm-hybrid-architectures]。

# 可能原因

- 结构根源是连续时间线性 SSM：`h'(t) = A h(t) + B x(t)`，`y(t) = C h(t)`；离散化后成为递推 `h_t = Ā h_{t−1} + B̄ x_t`，`y_t = C h_t`，隐状态 h 的维度固定、与序列长度无关[^ssm-hybrid-architectures]。
- 有损记忆来自压缩本身：SSM 只通过一个固定容量的状态「记住」历史，信息必须挤进一个定长向量。这正是两者最本质的取舍——注意力是「无损检索、平方成本」，SSM 是「有损压缩、线性成本」[^ssm-hybrid-architectures]。
- 训练并行性来自形式上的卷积等价：递推形式上像卷积，可以用并行扫描（parallel scan）或卷积核在 GPU 上并行算，不必真的串行[^ssm-hybrid-architectures]。
- 早期 SSM（如 S4）的 A、B、C 与输入无关，是线性时不变系统，因此可高效地用卷积实现；代价是模型无法根据内容决定「记住什么、忘掉什么」[^ssm-hybrid-architectures]。
- [Mamba 的选择性状态](../concept/mamba-selective-state.md) 让 B、C 和步长 Δ 变成输入的函数，Δ 控制状态更新速率、相当于由内容决定的门；代价是「时不变」被打破、卷积技巧失效，只能走并行扫描[^ssm-hybrid-architectures]。
- 混合架构的动机是分层混排：多数层用 SSM 或线性注意力，少数层插入标准注意力，既保留线性成本的长程传播，又留下若干精确检索的「锚点」；工程上还让长上下文的 KV 总量成比例下降[^ssm-hybrid-architectures]。
- 生态不成熟是外部原因：kernel、量化、并行策略、微调工具链都围绕 Transformer 建设多年，换架构意味着重做很多基础设施[^ssm-hybrid-architectures]。

# 排查入口

1. 不要只看困惑度或通用榜单，构造三类任务评估：长文精确检索（needle 变体）、顺序敏感任务（复制、排序、计数）、多跳引用；只有第三类接近可用，才考虑替换[^ssm-hybrid-architectures]。
2. 若目标是「超长上下文 + 高吞吐」，混合架构值得试点，但要先确认推理框架支持其 kernel，并测算真实 batch 下的显存与延迟，而不是只看单请求数字[^ssm-hybrid-architectures]。
3. 若目标是通用对话与工具调用，现有 Transformer 生态仍是默认选择[^ssm-hybrid-architectures]。
4. 核对状态容量这一可调参数：原文指出「多大才够」没有通用答案，取决于任务对记忆精度的要求[^ssm-hybrid-architectures]。
5. 核对训练并行配方：递推结构在张量并行、序列并行上的切分方式与注意力不同，直接套用 Transformer 的并行配方会低效[^ssm-hybrid-architectures]。
6. 参考 IO 感知的 kernel 设计思路：Mamba 把状态留在片上 SRAM、减少 HBM 往返，并用重计算降低反向显存，与 [FlashAttention](../concept/flash-attention.md) 的思路一脉相承[^ssm-hybrid-architectures]。

[^ssm-hybrid-architectures]: 10-arch-ssm-hybrid.md，「SSM 与注意力的根本差异」「Mamba 的选择性状态」「混合架构的动机」「现状与局限」「实践建议」「常见误区」各节。
