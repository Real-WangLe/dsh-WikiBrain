---
type: Source
title: 状态空间模型与混合架构：Mamba 及后续（资料摘要）
description: 一份讲 SSM 与注意力在计算复杂度、推理显存与记忆方式上的根本取舍，以及 Mamba 选择性状态、混合架构动机、现状局限与实践建议的资料。
tags:
  - SSM
  - Mamba
  - 混合架构
  - 线性复杂度
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:21:42+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:01:03+08:00
x-wiki-brain-content-hash: sha256:6987588b36db8e61a716aaf82cfc02452da7685dc14ffa217ebafb6e9ebf5b7c
sources:
  - id: ssm-hybrid-architectures
    resource: /raw/10-arch-ssm-hybrid.md
    title: 10-arch-ssm-hybrid.md
---

# 状态空间模型与混合架构：Mamba 及后续（资料摘要）

# 资料信息

- 原始文件：`/raw/10-arch-ssm-hybrid.md`，标题《状态空间模型与混合架构：Mamba 及后续》[^ssm-hybrid-architectures]
- 版本、作者、生效日期：原文未给出[^ssm-hybrid-architectures]
- 资料性质：技术综述兼选型建议，包含公式推导、复杂度对比、工程动机、实践建议与常见误区[^ssm-hybrid-architectures]
- 延伸阅读列出 5 篇文献：Structured State Spaces（S4）、Mamba、Transformers are SSMs（状态空间对偶）、Jamba、Griffin[^ssm-hybrid-architectures]

# 覆盖范围

**讲了什么**

- SSM 与注意力的根本差异：连续时间线性 SSM 写作 `h'(t) = A h(t) + B x(t)`、`y(t) = C h(t)`，离散化后为递推 `h_t = Ā h_{t−1} + B̄ x_t`、`y_t = C h_t`；隐状态维度固定、与序列长度无关，因此计算量 O(n)、推理显存 O(1)，训练时可用并行扫描或卷积核并行化。注意力则是 O(n²) 计算加 O(n) 的 KV 缓存。原文把这一取舍概括为「注意力是无损检索、平方成本，SSM 是有损压缩、线性成本」[^ssm-hybrid-architectures]。详见 [状态空间模型](../concept/state-space-models.md)。
- Mamba 的选择性状态：早期 SSM（如 S4）的 A、B、C 与输入无关，属线性时不变系统，可用卷积高效实现，但无法按内容决定记住或忘掉什么；Mamba 让 B、C 与步长 Δ 成为输入的函数，Δ 相当于由内容决定的门，代价是打破时不变、卷积技巧失效，只能走并行扫描，并配套 IO 感知的 kernel（状态留在片上 SRAM、减少 HBM 往返、用重计算降低反向显存）[^ssm-hybrid-architectures]。详见 [Mamba 选择性状态](../concept/mamba-selective-state.md)。
- 混合架构的动机：纯 SSM 的短板集中在需要精确回忆的任务（逐字取串、按位置复制、多跳精确引用），混合架构分层混排——多数层用 SSM 或线性注意力，少数层插入标准注意力，既保留线性成本的长程传播，又留下若干精确检索的「锚点」；另一条路线是线性注意力与门控线性循环（gated linear attention）的复兴，用「衰减记忆」的矩阵状态替代 KV cache；工程上长上下文的 KV 总量随注意力层比例成比例下降[^ssm-hybrid-architectures]。详见 [混合 SSM-注意力架构](../concept/hybrid-ssm-attention-architectures.md)。
- 现状与局限：精确检索与召回仍是弱项；kernel、量化、并行策略、微调工具链等生态围绕 Transformer 建设多年；状态容量可调但「多大才够」没有通用答案；长度泛化来自递推本身而非位置编码，需专门评测，学术结果与生产表现常有差距[^ssm-hybrid-architectures]。
- 实践建议：不要只看困惑度或通用榜单，应构造长文精确检索（needle 变体）、顺序敏感任务（复制、排序、计数）、多跳引用三类任务；「超长上下文 + 高吞吐」场景可试点混合架构，但须先确认推理框架支持其 kernel，并测算真实 batch 下的显存与延迟；通用对话与工具调用仍以现有 Transformer 生态为默认选择[^ssm-hybrid-architectures]。落地评估清单见 [SSM 与混合架构评估清单](../procedure/ssm-hybrid-evaluation-checklist.md)。
- 常见误区：把「线性复杂度」等同于「全面更优」（短序列上优势不明显）；认为 SSM 没有上下文窗口（状态容量即隐含记忆上限，超出照样遗忘）；忽略训练并行性（递推结构在张量并行、序列并行上的切分方式与注意力不同，套用 Transformer 配方会低效）[^ssm-hybrid-architectures]。

**没讲什么**

- 未给出任何具体 benchmark 分数、困惑度数值、模型参数量或训练成本数字，原文未给出[^ssm-hybrid-architectures]。
- 未给出各混合模型的层间配比、状态维度取值等超参数建议，原文未给出[^ssm-hybrid-architectures]。
- 未涉及具体 kernel 实现代码、量化方案细节与部署框架版本要求，原文未给出[^ssm-hybrid-architectures]。

**本资料支撑的知识页**

- [状态空间模型](../concept/state-space-models.md)
- [Mamba 选择性状态](../concept/mamba-selective-state.md)
- [混合 SSM-注意力架构](../concept/hybrid-ssm-attention-architectures.md)
- [SSM 与混合架构评估清单](../procedure/ssm-hybrid-evaluation-checklist.md)
- [SSM 与混合架构排查主线](../overview/ssm-hybrid-architecture.md)

[^ssm-hybrid-architectures]: 10-arch-ssm-hybrid.md（《状态空间模型与混合架构：Mamba 及后续》）全文，含「SSM 与注意力的根本差异」「Mamba 的选择性状态」「混合架构的动机」「现状与局限」「实践建议」「常见误区」「延伸阅读」各节。
