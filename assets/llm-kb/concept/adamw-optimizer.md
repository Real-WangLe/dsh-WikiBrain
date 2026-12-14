---
type: Concept
title: AdamW 优化器与解耦权重衰减
description: Adam 的一阶/二阶动量与偏差校正，以及 AdamW 将权重衰减解耦为直接减去 lr·λ·θ 的写法。
tags:
  - 优化器
  - 预训练
  - 超参
  - 权重衰减
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:53:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:57:57+08:00
x-wiki-brain-content-hash: sha256:eadcbdd5b21ead695f1063dbc1550398c31d417e059ca6dc16d8d65016abfc97
sources:
  - id: pretrain-optimizer
    resource: /raw/15-pretrain-optimizer.md
    title: 15-pretrain-optimizer.md
---

# AdamW 优化器与解耦权重衰减

大型语言模型预训练几乎都以 AdamW 为基准：它同时维护梯度的一阶动量与二阶矩估计，对稀疏与尺度差异大的梯度比较鲁棒，且对新参数几乎不用调初始化[^pretrain-optimizer]。

# 现象

- 训练中期更新幅度出现突变与尖峰，loss 随之抖动，常见于 β2 仍取经典 0.999 的大模型长训练[^pretrain-optimizer]。
- 更新方向被系统性压扁、正常训练变慢，通常是梯度裁剪阈值设得太小[^pretrain-optimizer]。
- 小模型或短训练出现拟合受限，往往是权重衰减过强[^pretrain-optimizer]。
- 嵌入层与输出投影这类参数量大、梯度稀疏的层，用全局一套学习率时容易更新过猛[^pretrain-optimizer]。

# 可能原因

## 更新式与偏差校正

Adam 的更新可写成（g 为当前梯度，m、v 为动量与二阶矩）：


m ← β1·m + (1-β1)·g
v ← β2·v + (1-β2)·g²
m̂ = m / (1-β1^t),  v̂ = v / (1-β2^t)      # 偏差校正
θ ← θ - lr · m̂ / (√v̂ + ε)


偏差校正让训练前期的估计不因初始化为零而偏小[^pretrain-optimizer]。

## 为什么用解耦权重衰减

L2 正则把 `λθ` 加进梯度，经过自适应分母后惩罚会被缩放，对大梯度参数惩罚变弱；AdamW 把权重衰减解耦出来，直接减去 `lr·λ·θ`，使衰减强度与梯度尺度无关，这就是现在几乎默认的写法[^pretrain-optimizer]。权重衰减的典型值在 0.1 上下[^pretrain-optimizer]。

## β2 的窗口长度

β2 常从经典的 0.999 调到 0.95 左右，原因不是「更重视近期梯度」，而是二阶矩的窗口长度：0.999 相当于对上千步的梯度平方做平均，大模型训练步数多、梯度尺度会缓慢漂移，这个估计便会明显滞后于当前尺度，导致分母失配、更新幅度出现突变与尖峰；0.95 把窗口缩短到几十步量级，v 跟得更快，分母更贴近当前尺度[^pretrain-optimizer]。代价是分母本身更抖，常见做法是配合较大的 batch 或更保守的学习率来吸收[^pretrain-optimizer]。β1 通常取 0.9；ε 取 1e-8 一类小值即可，在 FP16 训练中有时需要放大以免除零[^pretrain-optimizer]。

## 学习率与调度

学习率是影响最大的一个超参，与模型规模、batch 大小强相关：batch 越大往往可以用越高的峰值学习率，但存在上限；常见做法是先做小规模学习率扫描，再用平方根类规则外推[^pretrain-optimizer]。几乎所有预训练都用「预热 + 衰减」：前若干步（常见是总步数的百分之零点几到百分之几）把学习率从很小线性升到峰值，随后按余弦或线性衰减到接近零[^pretrain-optimizer]。详见[学习率调度](../concept/learning-rate-schedule.md)。

## 梯度裁剪

梯度裁剪一般按全局范数裁到 1.0，是防 loss spike 的第一道防线；判断阈值是否合适看裁剪触发频率：偶发触发正常，长期接近 100% 说明阈值或学习率需要重设[^pretrain-optimizer]。详见[梯度裁剪](../concept/gradient-clipping.md)。

## 参数分组

不同参数对更新尺度的耐受度差别很大：嵌入层与最终输出投影参数数量大、梯度稀疏，通常需要更小的学习率或更低的学习率倍率；LayerNorm 的缩放与偏置参数只有几维、梯度噪声大，常见做法是单独分组并关掉权重衰减[^pretrain-optimizer]。详见[优化器参数分组](../concept/optimizer-parameter-grouping.md)。

## 与 Muon 类方法的关系

AdamW 对每个参数只按元素缩放，不利用参数矩阵的结构信息；Muon 一类方法对二维参数矩阵的动量做近似正交化，实践中往往只用于隐藏层矩阵，嵌入与输出层仍用 AdamW，是否在超大规模上稳定替代 AdamW 目前仍属开放问题[^pretrain-optimizer]。详见[Muon 优化器](../concept/muon-optimizer.md)。

# 排查入口

1. 先确认更新式与偏差校正是否按预期实现，再看权重衰减是耦合进梯度还是解耦减去 `lr·λ·θ`[^pretrain-optimizer]。
2. 出现更新尖峰时，检查 β2 取值与二阶矩窗口是否与训练步数匹配[^pretrain-optimizer]。
3. 出现 loss spike 时，先看梯度裁剪的触发频率，再决定调阈值还是调学习率[^pretrain-optimizer]。
4. 收敛不良时，核对学习率峰值、warmup 比例与衰减形状（cosine / linear / WSD）[^pretrain-optimizer]。
5. 分层看表现：嵌入层、输出投影与 LayerNorm 参数是否已单独分组并配置学习率倍率与衰减系数[^pretrain-optimizer]。
6. 考虑换优化器前，先在自己的规模上做对照实验，不要直接照搬小规模结论[^pretrain-optimizer]。

原始资料摘要见[15-pretrain-optimizer.md](../source/pretrain-optimizer.md)。

[^pretrain-optimizer]: 15-pretrain-optimizer.md《优化器：AdamW、学习率调度与权重衰减》各节（Adam 与解耦权重衰减、warmup 与衰减、关键超参与实践取值、参数分组、新优化器的动机）
