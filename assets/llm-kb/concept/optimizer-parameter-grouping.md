---
type: Concept
title: 优化器参数分组
description: 按维度与用途给嵌入/输出层和 LayerNorm 参数分别配置学习率倍率与权重衰减，避免全局一套超参。
tags:
  - 优化器
  - 参数分组
  - 权重衰减
  - 训练超参
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:53:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:12+08:00
x-wiki-brain-content-hash: sha256:b36222f72f230209430515905902d8f8228d0c2507edf96f4d67d28175d27a62
sources:
  - id: pretrain-optimizer
    resource: /raw/15-pretrain-optimizer.md
    title: 15-pretrain-optimizer.md
---

# 优化器参数分组

# 现象

- 全局共用一套超参时，不同参数的更新尺度不匹配：嵌入层与最终的输出投影参数数量大、梯度稀疏，通常需要更小的学习率或更低的学习率倍率[^pretrain-optimizer]。
- LayerNorm 的缩放与偏置参数只有几维，梯度噪声大；若与矩阵参数共用同一套学习率与权重衰减，容易带来不稳定[^pretrain-optimizer]。
- 权重衰减对所有参数一视同仁时，对小模型或短训练可能过强，限制拟合；原文给出的典型值在 0.1 上下[^pretrain-optimizer]。

# 可能原因

- 参数数量、梯度稀疏程度与维度差异，导致不同参数对更新尺度的耐受度差别很大[^pretrain-optimizer]。
- LayerNorm 参数维度极低、梯度噪声大，常见做法是给它们单独分组并关掉权重衰减[^pretrain-optimizer]。
- AdamW 把权重衰减解耦出来，直接减去 `lr·λ·θ`，使衰减强度与梯度尺度无关；参数分组则是在此基础上按用途分别配置学习率倍数与衰减系数[^pretrain-optimizer]。

# 排查入口

- 检查训练框架是否提供参数分组配置项；原文称这是很多训练框架默认支持的配置[^pretrain-optimizer]。
- 将参数按维度与用途分组：嵌入层与最终输出投影归为一组，LayerNorm 的缩放与偏置单独一组[^pretrain-optimizer]。
- 对嵌入/输出组配置更低的学习率倍率；对 LayerNorm 组关闭权重衰减[^pretrain-optimizer]。
- 权重衰减系数按模型规模与训练长度调整，典型值在 0.1 上下；小模型或短训练避免衰减过强[^pretrain-optimizer]。
- 参数分组是优化器配置的一部分，原文将其与 [AdamW 优化器](../concept/adamw-optimizer.md)、[学习率调度](../concept/learning-rate-schedule.md) 并列讨论；原始资料见 [预训练优化器](../source/pretrain-optimizer.md)[^pretrain-optimizer]。

[^pretrain-optimizer]: 15-pretrain-optimizer.md，「一个常被忽视的细节：参数分组」一节；并参见「Adam 与解耦权重衰减」「关键超参与实践取值」相关段落。
