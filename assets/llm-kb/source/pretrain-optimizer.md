---
type: Source
title: 优化器：AdamW、学习率调度与权重衰减（资料摘要）
description: 一份讲 LLM 预训练优化器的资料：AdamW 与解耦权重衰减、warmup/衰减调度、关键超参、参数分组与 Muon 类新优化器。
tags:
  - 预训练
  - 优化器
  - AdamW
  - 学习率调度
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:53:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:31+08:00
x-wiki-brain-content-hash: sha256:97788c18254058757491bdb6a3d79707c5d065fc9a2ce13142a40ff0cec7d404
sources:
  - id: pretrain-optimizer
    resource: /raw/15-pretrain-optimizer.md
    title: 15-pretrain-optimizer.md
---

# 优化器：AdamW、学习率调度与权重衰减（资料摘要）

# 资料信息

- 标题：优化器：AdamW、学习率调度与权重衰减[^pretrain-optimizer]
- 版本 / 作者 / 生效日期：原文未给出[^pretrain-optimizer]
- 性质：面向 LLM 预训练实践的优化器综述，含公式、超参经验值与延伸阅读书目[^pretrain-optimizer]

# 覆盖范围

本资料讲的是「参数沿什么方向、以多大步长更新」，以 AdamW 为基准展开，并说明几个超参各自起什么作用比追新算法更有实际收益[^pretrain-optimizer]。

**讲了什么**

- Adam 的更新式与偏差校正：维护一阶动量 m 与二阶矩 v，用 `m/(1-β1^t)`、`v/(1-β2^t)` 做偏差校正，使训练前期的估计不因初始化为零而偏小[^pretrain-optimizer]。
- 解耦权重衰减：L2 正则把 `λθ` 加进梯度后会被自适应分母缩放，对大梯度参数惩罚变弱；AdamW 改为直接减去 `lr·λ·θ`，使衰减强度与梯度尺度无关，这是现在几乎默认的写法[^pretrain-optimizer]。详见 [AdamW 优化器](../concept/adamw-optimizer.md)。
- warmup 与衰减：几乎所有预训练都用「预热 + 衰减」，预热步数常见为总步数的百分之零点几到百分之几，随后按余弦或线性衰减到接近零；cosine 在固定训练长度下通常更稳，线性衰减实现简单、对长度不匹配更宽容[^pretrain-optimizer]。WSD（warmup–stable–decay）分预热、恒定、快速衰减三段，中间段可随时延长或提前结束，衰减段常配合高质量数据增配（退火阶段）[^pretrain-optimizer]。详见 [学习率调度](../concept/learning-rate-schedule.md)。
- 关键超参与实践取值：学习率影响最大，与模型规模、batch 大小强相关，batch 越大往往可用更高峰值学习率但存在上限，常见做法是先做小规模学习率扫描再用平方根类规则外推；β1 通常取 0.9；β2 常从经典的 0.999 调到 0.95 左右；ε 取 1e-8 一类小值，FP16 训练中有时需要放大以免除零[^pretrain-optimizer]。
- β2 调小的真实原因：不是「更重视近期梯度」，而是二阶矩的窗口长度——0.999 相当于对上千步梯度平方做平均，大模型步数多、梯度尺度缓慢漂移，估计会明显滞后于当前尺度，导致分母失配、更新幅度出现突变与尖峰；0.95 把窗口缩短到几十步量级，代价是分母更抖，需配合较大 batch 或更保守的学习率吸收[^pretrain-optimizer]。
- 梯度裁剪：一般按全局范数裁到 1.0，是防 loss spike 的第一道防线；阈值太小会拖慢正常训练，表现为更新方向被系统性压扁，判断方式是看裁剪触发频率——偶发触发正常，长期接近 100% 说明阈值或学习率需要重设[^pretrain-optimizer]。详见 [梯度裁剪](../concept/gradient-clipping.md)。
- 参数分组：嵌入层与最终输出投影参数数量大、梯度稀疏，通常需要更小的学习率或更低的学习率倍率；LayerNorm 的缩放与偏置参数只有几维、梯度噪声大，常见做法是单独分组并关掉权重衰减；权重衰减典型值在 0.1 上下，小模型或短训练衰减过强会限制拟合[^pretrain-optimizer]。详见 [优化器参数分组](../concept/optimizer-parameter-grouping.md)。
- 新优化器动机：AdamW 对每个参数只按元素缩放，不利用参数矩阵的结构信息；Muon 一类方法对二维参数矩阵的动量做近似正交化（用 Newton–Schulz 迭代求逆平方根一类操作），使更新矩阵奇异值分布更均匀，实践中往往只用于隐藏层矩阵，嵌入与输出层仍用 AdamW[^pretrain-optimizer]。详见 [Muon 优化器](../concept/muon-optimizer.md)。

**没讲什么**

- 没有给出具体模型规模、训练 token 数、总步数等数值，也没有给出各超参的完整搜索区间[^pretrain-optimizer]。
- 没有给出 AdamW 与 Muon 在超大规模上的对照实验数据；资料明确称「是否在超大规模上稳定替代 AdamW，目前仍属开放问题，采用时需要在自己的规模上做对照实验」[^pretrain-optimizer]。
- 没有给出优化器二阶信息与分布式训练结合的工程细节，只提到工程复杂度与显存代价较高[^pretrain-optimizer]。
- 延伸阅读仅列书目（Adam、Decoupled Weight Decay Regularization、Attention Is All You Need、Muon 技术报告与讨论），未展开内容[^pretrain-optimizer]。

[^pretrain-optimizer]: 15-pretrain-optimizer.md《优化器：AdamW、学习率调度与权重衰减》全文（原文未标注版本、作者与生效日期）
