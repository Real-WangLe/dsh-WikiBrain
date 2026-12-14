---
type: Source
title: 缩放定律：Kaplan、Chinchilla 与计算最优（资料摘要）
description: 一份讲缩放定律幂律形式、Kaplan 与 Chinchilla 的预算分配分歧、过度训练与外推风险的资料摘要。
tags:
  - 缩放定律
  - 预训练
  - 算力预算
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:05:47+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:31+08:00
x-wiki-brain-content-hash: sha256:fe6affabc4ab8e954a845158992f373983ece90359b90ff9242c16a487001cde
sources:
  - id: pretrain-scaling-laws
    resource: /raw/12-pretrain-scaling-laws.md
    title: 12-pretrain-scaling-laws.md
---

# 缩放定律：Kaplan、Chinchilla 与计算最优（资料摘要）

## 资料信息

- 原始文件：`/raw/12-pretrain-scaling-laws.md`[^pretrain-scaling-laws]
- 作者、版本号、生效日期：原文未给出[^pretrain-scaling-laws]
- 资料性质：面向预训练预算决策的综述性笔记，覆盖幂律的基本形式、Kaplan 等 2020 与 Chinchilla（Hoffmann 等 2022）两篇关键工作的分歧、过度训练实践与外推风险[^pretrain-scaling-laws]
- 原文对自身定位的说明：缩放定律给出的是趋势与量级，不是精确预测[^pretrain-scaling-laws]

## 覆盖范围

### 讲了什么

1. 幂律的基本形式：在固定架构与数据分布下，测试损失写成三项之和 `L(N, D) ≈ E + A / N^α + B / D^β`，其中 E 是不可约项（数据本身的熵下界），N 是参数量（非嵌入参数更常用），D 是训练 token 数，α、β 是拟合出的指数[^pretrain-scaling-laws]
2. Kaplan 等 2020 的结论：在较宽范围内观察到 α、β 大致落在 0.05–0.1 这个量级；损失对 N、D、算力都近似幂律；大模型比小模型样本效率更高，达到同样损失需要的 token 更少；因此算力增加时应把更多增量投给参数量而不是数据量[^pretrain-scaling-laws]
3. 按最优比例分配预算后，损失对总算力同样近似幂律下降，写成 `L(C) ∝ C^-γ`，γ 通常是个很小的数——算力翻十倍损失只降一点点，靠堆算力换效果的边际收益递减[^pretrain-scaling-laws]
4. Chinchilla 的修正：固定算力预算、扫描不同的 N 与 D 组合，而不是只沿一条训练曲线外推；结论与 Kaplan 相反，给定算力下参数量与 token 数应近似同比例增长，计算最优的 token/参数比约为 20；作为验证，70B 参数配 1.4T token 的模型在多项评测上超过了当时更大的 280B 模型[^pretrain-scaling-laws]
5. 分歧的常见解释是实验口径不同：Kaplan 的拟合受学习率调度未随规模适配、以及把嵌入参数计入 N 等因素影响；这也说明缩放定律的系数强依赖于训练配方是否在同一族里被调优[^pretrain-scaling-laws]
6. 过度训练：Chinchilla 的最优点只考虑训练算力，而实际部署中推理成本随参数量线性增长、随请求量累积，往往远超训练成本；于是故意用远超 20 token/参数的配比训练较小的模型以降低推理成本，近两年公开的开源模型 token/参数比常常是 20 的数十倍甚至更高；数据受限时，重复多轮数据比硬堆参数更划算[^pretrain-scaling-laws]
7. 外推风险三条：拟合区间外的行为未知，小规模上成立的指数不一定延续到大规模；架构或优化器改动（新的归一化、注意力变体、Muon 类优化器）可能改变系数，甚至出现小规模更差、大规模反超的交叉；数据侧变化会让整条曲线平移，同样的 token 数在清洗与配比更好时相当于更多未清洗 token，而这种平移是幂律本身预测不了的[^pretrain-scaling-laws]
8. 实践建议：用自己的数据配方与训练设置在至少三四个规模上重拟合一条曲线，把它当作预算规划工具与异常检测基线（实际 loss 明显偏离预测值往往意味着训练出了问题），而不是当作承诺[^pretrain-scaling-laws]

### 没讲什么

- 具体的拟合方法、拟合代码与完整超参数：原文未给出
- 各模型的数据配比、清洗流程与评测明细：原文未给出
- 除 0.05–0.1 的指数区间、20 token/参数、70B 配 1.4T token、280B 对比模型之外的具体数值表格：原文未给出
- 原文末尾仅列出四篇延伸阅读（Kaplan 等、Chinchilla、Scaling Data-Constrained Language Models、LLaMA），未展开其内容[^pretrain-scaling-laws]

### 本资料支撑的页面

- [缩放定律](../concept/scaling-laws.md)：幂律形式、指数含义与「趋势而非精确预测」的定位
- [计算最优训练](../concept/compute-optimal-training.md)：Kaplan 与 Chinchilla 的预算分配分歧、过度训练与推理成本
- [缩放定律预算规划流程](../procedure/scaling-law-budget-planning.md)：多规模重拟合、把曲线当预算工具与异常检测基线的做法

[^pretrain-scaling-laws]: 12-pretrain-scaling-laws.md（/raw/12-pretrain-scaling-laws.md），「幂律的基本形式」「Chinchilla 的修正」「推理成本进入目标函数：过度训练」「外推风险与使用姿势」「延伸阅读」各节。
