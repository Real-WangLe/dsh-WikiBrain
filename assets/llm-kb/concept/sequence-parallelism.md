---
type: Concept
title: 序列并行：Ring Attention 与 DeepSpeed-Ulysses
description: 沿序列维切分以缓解长序列显存压力：Ring Attention 让各卡持有 KV 分块并沿环传递、通信与计算重叠，Ulysses 用 all-to-all 在序列维与头维之间互换。
tags:
  - 长上下文
  - 序列并行
  - Ring Attention
  - DeepSpeed-Ulysses
  - 显存
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:14:48+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:17+08:00
x-wiki-brain-content-hash: sha256:86498e8bb569b1da8eef7f4394ab121d714490968716e2abbe5964d5720c1f72
sources:
  - id: long-context-pretrain
    resource: /raw/19-pretrain-long-context-training.md
    title: 19-pretrain-long-context-training.md
---

# 序列并行：Ring Attention 与 DeepSpeed-Ulysses

## 现象

把上下文从 4K 扩到 128K 甚至更长时，显存压力主要落在注意力上：不做优化时，中间矩阵随序列长度平方增长[^long-context-pretrain]。仅靠张量并行无法承受这种增长，因此长序列训练的标准做法是把张量并行与序列并行结合[^long-context-pretrain]。

序列并行（sequence parallel）本身只在 LayerNorm、Dropout 等处沿序列维切分，注意力计算仍需要整段序列可见，这就是需要专门的长序列注意力切分方案的原因[^long-context-pretrain]。

## 可能原因

针对「注意力需要整段序列」这一约束，原文给出两类方案[^long-context-pretrain]：

- **Ring Attention**：让各卡持有 KV 的一个分块，沿环依次传递块做注意力计算，通信与计算重叠[^long-context-pretrain]。
- **DeepSpeed-Ulysses**：用 all-to-all 把序列维与头维互换，使每个注意力头看到完整序列[^long-context-pretrain]。

需要注意显存与算力的区别：FlashAttention 一类 IO 感知实现把显存降到线性，但计算量仍是平方级，因此长上下文训练通常是「显存能省、算力省不了」，预算要按序列长度的平方重新估[^long-context-pretrain]。

## 排查入口

- 先确认整体切分方案（张量并行、流水并行、数据并行与序列并行如何组合）：见 [并行策略](../concept/parallelism-strategies.md)。
- 若瓶颈在环传递或 all-to-all 的等待时间，转向 [通信与计算重叠](../concept/communication-computation-overlap.md)，Ring Attention 的收益正来自通信与计算重叠[^long-context-pretrain]。
- 若需要理解「为什么注意力必须看到整段序列」，回到 [自注意力](../concept/self-attention.md)。
- 数据配比、长度课程与有效长度评测等预训练侧背景，见 [长上下文预训练：数据配比与并行策略](../source/long-context-pretraining.md)。

[^long-context-pretrain]: 19-pretrain-long-context-training.md，「序列并行与长序列显存」一节。
