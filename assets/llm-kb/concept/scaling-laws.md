---
type: Concept
title: 缩放定律（Scaling Law）
description: 测试损失随参数量、数据量与算力按幂律下降的经验规律，以及 Kaplan 与 Chinchilla 在预算分配上的分歧和外推风险。
tags:
  - 缩放定律
  - 预训练
  - 计算最优
  - 预算规划
  - 外推风险
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:05:47+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:16+08:00
x-wiki-brain-content-hash: sha256:d4b10b143ea0a5f4f4b8530e952508c9db34be0d356e25c1e9f9fdc5612e0117
sources:
  - id: pretrain-scaling-laws
    resource: /raw/12-pretrain-scaling-laws.md
    title: 12-pretrain-scaling-laws.md
---

# 缩放定律（Scaling Law）

缩放定律描述模型损失如何随参数量、训练数据量与算力按幂律下降，它让「该把预算花在更大的模型还是更多的数据上」从经验直觉变成可估算的问题。需要强调的是，它给出的是趋势与量级，不是精确预测[^pretrain-scaling-laws]。

## 现象

在固定架构与数据分布下，测试损失常被写成三项之和：不可约项（数据本身的熵下界）、参数项与数据项，后两项都是幂律：

`L(N, D) ≈ E + A / N^α + B / D^β`

其中 N 是参数量（非嵌入参数更常用），D 是训练 token 数，α、β 是拟合出的指数。Kaplan 等人 2020 年的工作在较宽范围内观察到 α、β 大致落在 0.05–0.1 这个量级，并给出两条结论：损失对 N、D、算力都近似幂律；大模型比小模型「样本效率更高」，即达到同样损失，大模型需要的 token 更少。由此他们建议：算力增加时，应把更多增量投给参数量，而不是数据量[^pretrain-scaling-laws]。

把预算按最优比例分配后，损失对总算力同样近似幂律下降，写成 `L(C) ∝ C^-γ`，γ 通常是个很小的数——这意味着算力翻十倍，损失只降一点点，靠堆算力换效果的边际收益是递减的[^pretrain-scaling-laws]。

Chinchilla（Hoffmann 等人，2022）重做了实验设计：固定算力预算，扫描不同的 N 与 D 组合，而不是只沿一条训练曲线外推。结论与 Kaplan 相反——在给定算力下，参数量与 token 数应当近似同比例增长，计算最优的 token/参数比约为 20。作为验证，70B 参数配 1.4T token 的模型在多项评测上超过了当时更大的 280B 模型；这个「20 token/参数」后来成为讨论预算时的默认参照点[^pretrain-scaling-laws]。预算如何按这一比例落地，见[计算最优训练](../concept/compute-optimal-training.md)。

## 可能原因

两者分歧的常见解释是实验口径不同：Kaplan 的拟合受学习率调度未随规模适配、以及把嵌入参数计入 N 等因素影响。这件事本身也说明——缩放定律的系数强依赖于训练配方是否在同一族里被调优[^pretrain-scaling-laws]。学习率随规模如何适配，参见[学习率调度](../concept/learning-rate-schedule.md)。

Chinchilla 的最优点只考虑训练算力。但实际部署中，推理成本随参数量线性增长、随请求量累积，往往远超训练成本。于是出现「过度训练」（overtraining）：故意用远超 20 token/参数的配比训练较小的模型，使其推理更便宜。近两年公开的开源模型，token/参数比常常是 20 的数十倍甚至更高，这已是常见做法而非异常。相应地，也有「训练不足」一侧的讨论：数据受限时，重复多轮数据比硬堆参数更划算[^pretrain-scaling-laws]。数据受限与重复训练的处理方式，参见[数据配比与退火](../concept/data-mixture-and-annealing.md)。

## 排查入口

缩放定律最容易出错的地方是外推，主要有三类来源[^pretrain-scaling-laws]：

1. 拟合区间外的行为未知，小规模上成立的指数不一定延续到大规模。
2. 架构或优化器改动（新的归一化、注意力变体、Muon 类优化器）可能改变系数，甚至出现小规模上更差、大规模上反超的交叉；优化器一侧的影响见[Muon 优化器](../concept/muon-optimizer.md)。
3. 数据侧的变化会让整条曲线平移——同样的 token 数，清洗与配比更好时，其「有效数据量」相当于更多未清洗 token，而这种平移是幂律本身预测不了的。近年的经验是把缩放定律写成数据质量的函数，用少量高质量 token 折算成多少普通 token。

实践建议：用自己的数据配方与训练设置在至少三四个规模上重拟合一条曲线，把它当作预算规划工具与异常检测基线（实际 loss 明显偏离预测值，往往意味着训练出了问题），而不是当作承诺[^pretrain-scaling-laws]。按此思路做预算分配的具体做法，见[缩放定律预算规划流程](../procedure/scaling-law-budget-planning.md)。

[^pretrain-scaling-laws]: 12-pretrain-scaling-laws.md（缩放定律：Kaplan、Chinchilla 与计算最优）
