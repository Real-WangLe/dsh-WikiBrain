---
type: Overview
title: SSM 与混合架构阅读主线
description: 从 SSM 与注意力的根本取舍出发，串起 Mamba 选择性状态、混合架构动机与评估检查清单的阅读路径。
tags:
  - SSM
  - Mamba
  - 混合架构
  - 注意力
  - 阅读主线
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:21:42+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:55+08:00
x-wiki-brain-content-hash: sha256:f4bb51b30becb5b4a9246b2d84ecf1277035caaf104375ee1e70fc7f4ab4d5dd
sources:
  - id: ssm-hybrid-architectures
    resource: /raw/10-arch-ssm-hybrid.md
    title: 10-arch-ssm-hybrid.md
---

# SSM 与混合架构阅读主线

这条主线围绕一个核心取舍展开：注意力是「无损检索、平方成本」，SSM 是「有损压缩、线性成本」[^ssm-hybrid-architectures]。先理解这个取舍，再看 Mamba 如何用选择性机制补上「按内容记忆」的能力，最后看混合架构如何在两者之间取平衡，并用一套检查清单判断是否值得替换[^ssm-hybrid-architectures]。

# 排查主线

1. 先读 [状态空间模型](../concept/state-space-models.md)：连续时间线性 SSM 写成 `h'(t) = A h(t) + B x(t)`、`y(t) = C h(t)`，离散化后是 `h_t = Ā h_{t−1} + B̄ x_t`、`y_t = C h_t` 的递推；隐状态维度固定、与序列长度无关，因此计算量 O(n)、推理显存 O(1)，训练时可用并行扫描或卷积核并行化[^ssm-hybrid-architectures]。
2. 再读 [Mamba 选择性状态](../concept/mamba-selective-state.md)：早期 SSM（如 S4）的 A、B、C 与输入无关，是线性时不变系统，无法按内容决定记住或忘掉什么；Mamba 让 B、C 与步长 Δ 变成输入的函数，Δ 相当于由内容决定的门，代价是时不变性被打破、卷积技巧失效，只能走并行扫描，并需要 IO 感知的 kernel（状态留在片上 SRAM、减少 HBM 往返、用重计算降低反向显存）[^ssm-hybrid-architectures]。
3. 然后读 [混合 SSM-注意力架构](../concept/hybrid-ssm-attention-architectures.md)：纯 SSM 的短板集中在需要精确回忆的任务（逐字取字符串、按位置复制、多跳精确引用），混合架构分层混排——多数层用 SSM 或线性注意力，少数层插入标准注意力，既保留线性成本的长程传播，又留下若干精确检索的锚点；另一条路线是线性注意力与门控线性循环的复兴，用「衰减记忆」的矩阵状态替代 KV cache[^ssm-hybrid-architectures]。
4. 动手评估前过一遍 [SSM 与混合架构评估检查清单](../procedure/ssm-hybrid-evaluation-checklist.md)：不要只看困惑度或通用榜单，构造长文精确检索（needle 变体）、顺序敏感任务（复制、排序、计数）、多跳引用三类任务，只有第三类接近可用才考虑替换；若目标是「超长上下文 + 高吞吐」，先确认推理框架支持其 kernel，并测算真实 batch 下的显存与延迟，而不是只看单请求数字[^ssm-hybrid-architectures]。
5. 需要回溯原文表述时查 [10-arch-ssm-hybrid.md 资料摘要](../source/ssm-hybrid-architectures.md)：其中还记录了三条常见误区——把「线性复杂度」等同于「全面更优」、认为 SSM 没有上下文窗口（状态容量就是隐含的记忆上限）、忽略递推结构在张量并行与序列并行上的切分方式与注意力不同[^ssm-hybrid-architectures]。

# 相关页面

- [状态空间模型](../concept/state-space-models.md)：SSM 的递推形式与线性成本来源。
- [Mamba 选择性状态](../concept/mamba-selective-state.md)：输入相关的 B、C、Δ 与选择性扫描实现。
- [混合 SSM-注意力架构](../concept/hybrid-ssm-attention-architectures.md)：分层混排的动机与工程收益。
- [SSM 与混合架构评估检查清单](../procedure/ssm-hybrid-evaluation-checklist.md)：替换前的任务构造与显存/延迟测算。
- [10-arch-ssm-hybrid.md 资料摘要](../source/ssm-hybrid-architectures.md)：本主线的原始资料出处与覆盖范围。

[^ssm-hybrid-architectures]: 10-arch-ssm-hybrid.md，「SSM 与注意力的根本差异」「Mamba 的选择性状态」「混合架构的动机」「实践建议」「常见误区」各节。
