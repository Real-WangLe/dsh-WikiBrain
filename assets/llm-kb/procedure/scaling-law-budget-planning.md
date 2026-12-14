---
type: Procedure
title: 缩放定律预算规划与异常检测
description: 用自己的数据配方与训练设置在三四个规模上重拟合缩放曲线，把预测值用于预算规划与 loss 异常检测，并补充 6ND、显存与 MFU 的成本估算口径。
tags:
  - 缩放定律
  - 预算规划
  - 预训练
  - 异常检测
  - 成本估算
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:05:47+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:12:20+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:25+08:00
x-wiki-brain-content-hash: sha256:fa26bbc6aca470cf6a35d6d1b6a4255c803b2020d06b9a86a5de288dfe632331
sources:
  - id: token-budget
    resource: /raw/18-pretrain-token-budget.md
    title: 18-pretrain-token-budget.md
  - id: pretrain-scaling-laws
    resource: /raw/12-pretrain-scaling-laws.md
    title: 12-pretrain-scaling-laws.md
---

# 缩放定律预算规划与异常检测

## 适用条件

- 需要在预训练开跑前估算「预算该投给更大的模型还是更多的数据」，把经验直觉换成可估算的问题[^pretrain-scaling-laws]。
- 已经有一族同配方的小规模训练结果，可以支撑至少三四个规模上的重拟合[^pretrain-scaling-laws]。
- 训练过程中需要一个 loss 基线，用来判断实际 loss 是否明显偏离预测值[^pretrain-scaling-laws]。
- 立项阶段还要回答「要花多少钱、瓶颈在哪」，需要算力、显存、时间三个口径的粗算工具[^token-budget]。

不适用：把曲线当作对最终 loss 的精确承诺。原文强调缩放定律给出的是趋势与量级，不是精确预测[^pretrain-scaling-laws]。

## 步骤

1. 选定拟合形式。在固定架构与数据分布下，把测试损失写成不可约项、参数项、数据项三项之和：`L(N, D) ≈ E + A / N^α + B / D^β`，其中 N 为参数量（非嵌入参数更常用），D 为训练 token 数，α、β 为拟合指数[^pretrain-scaling-laws]。
2. 用自己的数据配方与训练设置在至少三四个规模上重拟合一条曲线，而不是直接套用公开系数[^pretrain-scaling-laws]。
3. 核对拟合出的指数是否落在合理量级。Kaplan 等人在较宽范围内观察到 α、β 大致落在 0.05–0.1 这个量级[^pretrain-scaling-laws]。
4. 确定预算分配口径。Chinchilla 的结论是：给定算力下参数量与 token 数应近似同比例增长，计算最优的 token/参数比约为 20，可作为讨论预算时的默认参照点[^pretrain-scaling-laws]。参见 [计算最优训练](../concept/compute-optimal-training.md)。
5. 把推理成本放进目标函数。推理成本随参数量线性增长、随请求量累积，往往远超训练成本，因此可以有意采用「过度训练」——用远超 20 token/参数的配比训练较小的模型，换取更便宜的推理[^pretrain-scaling-laws]。
6. 数据受限时改走另一侧。原文指出数据受限时，重复多轮数据比硬堆参数更划算[^pretrain-scaling-laws]。
7. 把曲线当作异常检测基线投入使用：实际 loss 明显偏离预测值，往往意味着训练出了问题[^pretrain-scaling-laws]。
8. 记录数据侧变化对曲线的平移。同样的 token 数，清洗与配比更好时其「有效数据量」相当于更多未清洗 token，这种平移是幂律本身预测不了的[^pretrain-scaling-laws]。
9. 用 6ND 近似粗算训练算力。含 N 个参数、训练 D 个 token 的稠密模型，一次前向约需 2ND FLOPs，反向约需 4ND，合计 `C ≈ 6 · N · D`；该式忽略注意力在长序列下的 O(L²) 项与词表投影开销，序列越长、词表越大实际值越高；开启激活重计算时反向要多算一次前向，系数从 6 抬到接近 8，选择性重计算只重算注意力块、代价介于两者之间；混合专家模型按激活参数量而非总参数量计算主算力，但路由与 all-to-all 通信会额外消耗时间[^token-budget]。
10. 估显存占用。混合精度 + Adam 训练时每参数状态约为 BF16 权重 2 字节、BF16 梯度 2 字节、FP32 主权重 4 字节、Adam 一阶与二阶矩各 4 字节，合计约 16 字节；一个 70B 模型仅状态就接近 1.1 TB，必然要分片。剩余显存给激活值，它随 batch × 序列长度 × 层数 × 隐藏维度增长；估算时先算状态占用，再给激活留出与状态同量级甚至更多的余量，最后才谈利用率[^token-budget]。
11. 估训练时长。总 FLOPs 除以「卡数 × 单卡峰值 × 有效利用率」即训练时长，MFU 在通信与重计算良好的配置下常见为三到五成，长序列、跨机带宽差、频繁 checkpoint 都会把它压低；实用做法是算出理论最短时间后乘以二到三倍作为工期估计，并按总时长的百分之十上下预留失败与重启（从检查点回滚重复计算）的损耗[^token-budget]。
12. 统一口径与换算。算力用 FLOPs，硬件规格常写 TFLOPS，换算时要乘时间；显存写 GB 还是 GiB 差百分之七；token 数是训练语料总量还是实际被采样的次数（多 epoch 时两者不同）；参数量算不算嵌入层与词表投影，在几亿参数的小模型上差别可达一成[^token-budget]。
13. 按四块分配预算：数据准备、训练、评测与调参、后训练。数据准备常被低估，采集清洗去重与配比实验可能占整个项目人力的相当比例，算力上体现为反复的小规模消融；训练是显性大头，但失败重跑不能不算；评测与后训练（含监督微调与偏好对齐）的算力占比通常远小于预训练，却决定最终可用性，不该压缩到无法做有效实验的程度[^token-budget]。
14. 落地规划顺序：先用小规模模型把数据配方与超参定下来，再按缩放定律外推大模型预算；把每一项都写成可复算的式子（参数量、token 数、卡数、MFU、单价），任何一项变动都能立刻看到总价变化[^token-budget]。

## 注意

- 外推是这套方法最容易出错的地方：拟合区间外的行为未知，小规模上成立的指数不一定延续到大规模[^pretrain-scaling-laws]。
- 架构或优化器改动（新的归一化、注意力变体、Muon 类优化器）可能改变系数，甚至出现小规模上更差、大规模上反超的交叉[^pretrain-scaling-laws]。
- 系数强依赖于训练配方是否在同一族里被调优。Kaplan 与 Chinchilla 的分歧，常见解释就是实验口径不同：Kaplan 的拟合受学习率调度未随规模适配、以及把嵌入参数计入 N 等因素影响[^pretrain-scaling-laws]。因此重拟合前先固定 [学习率调度](../concept/learning-rate-schedule.md) 等配方要素。
- 算力翻十倍，损失只降一点点：把预算按最优比例分配后，损失对总算力同样近似幂律下降，`L(C) ∝ C^-γ`，γ 通常是个很小的数，靠堆算力换效果的边际收益递减[^pretrain-scaling-laws]。
- 过度训练已是常见做法而非异常：近两年公开的开源模型，token/参数比常常是 20 的数十倍甚至更高[^pretrain-scaling-laws]。
- 数据侧改动（配比、退火）会让整条曲线平移，需与 [数据配比与退火](../concept/data-mixture-and-annealing.md) 的结论一起看；模型形态选择参见 [稠密与稀疏权衡](../concept/dense-vs-sparse-tradeoffs.md)，原理背景参见 [缩放定律](../concept/scaling-laws.md)。
- 成本估算出错往往不在公式，而在口径：把口径、换算与假设写在同一张表里，任何数字都能被第三方复算，这是成本估算真正有用的前提[^token-budget]。
- 6ND 是粗算：长序列的注意力开销与大词表投影会让实际算力高于估算值，激活重计算则把系数从 6 抬到接近 8，两者方向相反，报预算时要说明用的是哪个口径[^token-budget]。
- 显存估算不要先谈利用率：先算每参数约 16 字节的状态占用，再给激活留出与状态同量级甚至更多的余量，长序列训练的压力主要来自激活[^token-budget]。
- 工期不要按峰值算：MFU 常见只有三到五成，再叠加百分之十上下的故障回滚损耗，按理论最短时间乘二到三倍更接近现实[^token-budget]。
- 公式与口径的完整拆解见 [训练成本估算](../concept/training-cost-estimation.md)。

[^token-budget]: 18-pretrain-token-budget.md（token 预算与训练成本估算）
[^pretrain-scaling-laws]: 12-pretrain-scaling-laws.md（缩放定律：Kaplan、Chinchilla 与计算最优）
