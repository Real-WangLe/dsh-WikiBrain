---
type: Concept
title: Muon 类优化器：矩阵动量的近似正交化
description: 对二维参数矩阵的动量做近似正交化，使更新矩阵奇异值分布更均匀；实践中往往只用于隐藏层矩阵，超大规模替代 AdamW 仍是开放问题。
tags:
  - 优化器
  - Muon
  - 预训练
  - 矩阵正交化
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:53:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:12+08:00
x-wiki-brain-content-hash: sha256:ce76fcc17dc9737d4cd002be05e367fd06e48217c73566805e61a5ce1a0564f1
sources:
  - id: pretrain-optimizer
    resource: /raw/15-pretrain-optimizer.md
    title: 15-pretrain-optimizer.md
---

# Muon 类优化器：矩阵动量的近似正交化

## 现象

以 AdamW 为基准的预训练中，更新是对每个参数按元素缩放的，不利用参数矩阵的结构信息[^pretrain-optimizer]。Muon 一类方法要解决的正是这一点：对二维参数矩阵的动量做近似正交化后，更新矩阵的奇异值分布更均匀，从而在相同学习率下获得更「干净」的更新方向[^pretrain-optimizer]。

从报告结果看，Muon 类方法在小规模与中等规模上取得了不错的加速[^pretrain-optimizer]。

## 可能原因

近似正交化的具体手段是用 Newton–Schulz 迭代求逆平方根一类操作，作用对象是二维参数矩阵的动量[^pretrain-optimizer]。也就是说，改进点不在逐元素的缩放规则，而在把矩阵动量的奇异值谱压得更均匀，使各方向的更新幅度更一致[^pretrain-optimizer]。

与之对照，AdamW 同时维护梯度的一阶动量与二阶矩估计，对稀疏与尺度差异大的梯度比较鲁棒，且对新参数几乎不用调初始化，因此仍是大型语言模型预训练的基准[^pretrain-optimizer]。两者的差别可参见 [AdamW 优化器](../concept/adamw-optimizer.md)。

## 排查入口

采用前先确认以下三点：

1. **作用范围**：实践中 Muon 类方法往往只用于隐藏层矩阵，嵌入与输出层仍用 AdamW[^pretrain-optimizer]。若把全参数一刀切替换，属于超出原文经验的用法。
2. **规模对照**：是否在超大规模上稳定替代 AdamW，目前仍属开放问题，采用时需要在自己的规模上做对照实验[^pretrain-optimizer]。
3. **工程代价**：也有研究把优化器二阶信息与分布式训练结合，但工程复杂度与显存代价较高[^pretrain-optimizer]。

参数如何按维度与用途分组、各自配学习率倍数与衰减系数，见 [优化器参数分组](../concept/optimizer-parameter-grouping.md)；优化器整体背景与超参取值见 [优化器：AdamW、学习率调度与权重衰减](../source/pretrain-optimizer.md)。

[^pretrain-optimizer]: 15-pretrain-optimizer.md，「新优化器的动机」一节
