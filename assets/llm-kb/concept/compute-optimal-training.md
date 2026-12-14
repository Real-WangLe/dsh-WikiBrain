---
type: Concept
title: 计算最优训练与过度训练
description: 在给定算力下按参数量与 token 数近似同比例分配预算（Chinchilla 的约 20 token/参数），以及为降低推理成本而故意过度训练小模型的取舍。
tags:
  - 缩放定律
  - 预训练
  - 算力预算
  - 过度训练
  - Chinchilla
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:05:47+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:03+08:00
x-wiki-brain-content-hash: sha256:5bc67c6fcb7ad7c42afda4883dfcb4037dc323dd924cb34e473149a6cc55f750
sources:
  - id: pretrain-scaling-laws
    resource: /raw/12-pretrain-scaling-laws.md
    title: 12-pretrain-scaling-laws.md
---

# 计算最优训练与过度训练

## 现象

在固定架构与数据分布下，测试损失常被写成不可约项、参数项与数据项之和：`L(N, D) ≈ E + A / N^α + B / D^β`，其中 N 是参数量（非嵌入参数更常用），D 是训练 token 数，α、β 是拟合出的指数；Kaplan 等人 2020 年的工作在较宽范围内观察到 α、β 大致落在 0.05–0.1 这个量级[^pretrain-scaling-laws]。

围绕「预算该给参数还是给数据」，公开文献给出过两种相反的分配建议，这正是本页要区分的现象：

- Kaplan 一侧：损失对 N、D、算力都近似幂律，且大模型比小模型「样本效率更高」——达到同样损失，大模型需要的 token 更少；因此算力增加时应把更多增量投给参数量，而不是数据量[^pretrain-scaling-laws]。
- Chinchilla 一侧（Hoffmann 等人，2022）：固定算力预算、扫描不同的 N 与 D 组合后，结论与 Kaplan 相反——参数量与 token 数应当近似同比例增长，计算最优的 token/参数比约为 20；作为验证，70B 参数配 1.4T token 的模型在多项评测上超过了当时更大的 280B 模型[^pretrain-scaling-laws]。

「过度训练」（overtraining）是第三种可观察到的配比现象：故意用远超 20 token/参数的配比训练较小的模型，使推理更便宜；近两年公开的开源模型，token/参数比常常是 20 的数十倍甚至更高，这已是常见做法而非异常[^pretrain-scaling-laws]。与之相对还有「训练不足」一侧的讨论：数据受限时，重复多轮数据比硬堆参数更划算[^pretrain-scaling-laws]。

## 可能原因

- 两种分配建议的分歧，常见解释是实验口径不同：Kaplan 的拟合受学习率调度未随规模适配、以及把嵌入参数计入 N 等因素影响；这也说明缩放定律的系数强依赖于训练配方是否在同一族里被调优[^pretrain-scaling-laws]。
- 过度训练之所以划算，是因为 Chinchilla 的最优点只考虑训练算力，而实际部署中推理成本随参数量线性增长、随请求量累积，往往远超训练成本[^pretrain-scaling-laws]。
- 无论按哪种比例分配，把预算按最优比例分配后损失对总算力同样近似幂律下降，写成 `L(C) ∝ C^-γ`，γ 通常是个很小的数——算力翻十倍损失只降一点点，靠堆算力换效果的边际收益是递减的[^pretrain-scaling-laws]。
- 曲线还会被数据侧整体平移：同样的 token 数，清洗与配比更好时其「有效数据量」相当于更多未清洗 token，而这种平移是幂律本身预测不了的[^pretrain-scaling-laws]。

## 排查入口

缩放定律最容易出错的地方是外推，判断一条预算结论是否可用时先看三点：拟合区间外的行为未知，小规模上成立的指数不一定延续到大规模；架构或优化器改动（新的归一化、注意力变体、Muon 类优化器）可能改变系数，甚至出现小规模上更差、大规模上反超的交叉；数据侧变化会让整条曲线平移[^pretrain-scaling-laws]。

实践建议：用自己的数据配方与训练设置在至少三四个规模上重拟合一条曲线，把它当作预算规划工具与异常检测基线——实际 loss 明显偏离预测值，往往意味着训练出了问题——而不是当作承诺[^pretrain-scaling-laws]。

相关页面：

- 幂律形式与各版本结论的完整梳理见 [缩放定律](../concept/scaling-laws.md)。
- 把曲线落到具体预算分配动作上见 [缩放定律预算规划](../procedure/scaling-law-budget-planning.md)。
- 参数量之外的另一条成本维度见 [稠密与稀疏的取舍](../concept/dense-vs-sparse-tradeoffs.md)。
- 数据侧平移与有效数据量的处理见 [数据配比与退火](../concept/data-mixture-and-annealing.md)。

[^pretrain-scaling-laws]: 12-pretrain-scaling-laws.md（缩放定律：Kaplan、Chinchilla 与计算最优）
