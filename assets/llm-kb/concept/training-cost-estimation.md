---
type: Concept
title: 预训练成本估算：6ND、显存与 MFU
description: 用 6ND 估 FLOPs、按每参数约 16 字节估状态显存、再用卡数×峰值×MFU 估训练时长，并预留失败重启与口径换算的成本估算方法。
tags:
  - 预训练
  - 成本估算
  - 算力
  - 显存
  - MFU
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:12:20+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:20+08:00
x-wiki-brain-content-hash: sha256:0bbc1bb3f1f1d67e592c910dd87223a8223731587112ccc3c52c2a2caf34c288
sources:
  - id: token-budget
    resource: /raw/18-pretrain-token-budget.md
    title: 18-pretrain-token-budget.md
---

# 预训练成本估算：6ND、显存与 MFU

## 现象

预训练要花多少钱，是立项时最先被问到、也最容易被低估的问题。粗算工具本身并不复杂：算力看 FLOPs，显存看每参数字节数，时间看有效算力占比；掌握这几个近似式，就能在写代码之前判断方案是否可行、瓶颈在哪[^token-budget]。

估算结果系统性偏低，通常表现为三种现象：工期按硬件峰值算出来、显存只算了权重、以及同一张预算表里 FLOPs 与 TFLOPS、GB 与 GiB 混着用[^token-budget]。

## 可能原因

**算力侧：6ND 近似被当成精确值。** 对含 N 个参数、训练 D 个 token 的稠密模型，一次前向约需 2ND FLOPs（每个参数参与一次乘加），反向约需 4ND（对激活与权重各算一次梯度），合计 `C ≈ 6 · N · D`[^token-budget]。该式忽略了注意力在长序列下的 O(L²) 项与词表投影的开销，序列越长、词表越大，实际值越高；若开启激活重计算，反向要多算一次前向，系数从 6 抬到接近 8，选择性重计算只重算注意力块、代价介于两者之间；混合专家模型按激活参数量而非总参数量计算主算力，但路由与 all-to-all 通信会额外消耗时间[^token-budget]。

**显存侧：只算权重，漏掉优化器状态与激活。** 混合精度 + Adam 训练时，每参数状态大致为：BF16 权重 2 字节、BF16 梯度 2 字节、FP32 主权重 4 字节、Adam 一阶与二阶矩各 4 字节，合计约 16 字节；一个 70B 模型仅状态就接近 1.1 TB，必然要分片[^token-budget]。剩余显存给激活值，它随 batch × 序列长度 × 层数 × 隐藏维度增长，是长序列训练的主要压力来源；激活重计算用时间换显存，通常能把激活占用降一个数量级，序列并行、张量并行则把激活也切开。估算时一般先算状态占用，再给激活留出与状态同量级甚至更多的余量，最后才谈利用率[^token-budget]。

**时间侧：把峰值算力当有效算力。** 总 FLOPs 除以「卡数 × 单卡峰值 × 有效利用率」才是训练时长；有效利用率（Model FLOPs Utilization, MFU）在通信与重计算良好的配置下常见为三到五成，长序列、跨机带宽差、频繁 checkpoint 都会把它压低[^token-budget]。此外大规模训练中节点故障是常态，从检查点回滚会重复计算若干步，工程上通常按总时长的百分之十上下预留失败与重启损耗[^token-budget]。

**口径侧：公式没错，单位与定义错。** 算力用 FLOPs，硬件规格常写 TFLOPS（每秒万亿次），换算时要乘时间；显存写 GB 还是 GiB 差百分之七；token 数是训练语料总量还是实际被采样的次数（多 epoch 时两者不同）；参数量算不算嵌入层与词表投影，在几亿参数的小模型上差别可达一成[^token-budget]。

## 排查入口

1. 先按 `C ≈ 6 · N · D` 算出总 FLOPs，并注明是否开启激活重计算（系数接近 8）、是否为 MoE（按激活参数算）[^token-budget]。
2. 按每参数约 16 字节算状态显存，再单独给激活留余量，判断是否必须分片；分片方案见 [ZeRO 与 FSDP 显存分片](../concept/zero-fsdp.md)，精度构成见 [混合精度训练](../concept/mixed-precision-training.md)[^token-budget]。
3. 用「卡数 × 单卡峰值 × MFU」反推时长，MFU 取三到五成为起点，再乘二到三倍作为工期估计，比按峰值算更接近现实[^token-budget]。
4. 在工期上叠加百分之十上下的失败重启损耗；故障类型与回滚代价见 [分布式训练常见故障](../concept/distributed-training-failures.md)[^token-budget]。
5. 把口径、换算与假设写在同一张表里（参数量、token 数、卡数、MFU、单价），任何一项变动都能立刻看到总价变化，任何数字都能被第三方复算[^token-budget]。
6. 预算按四块粗分：数据准备、训练、评测与调参、后训练；数据准备常被低估，评测与后训练算力占比通常远小于预训练却决定最终可用性，不该压缩到无法做有效实验的程度[^token-budget]。
7. 规划顺序建议先用小规模模型把数据配方与超参定下来，再按缩放定律外推大模型预算，见 [缩放定律与预算规划](../procedure/scaling-law-budget-planning.md)；方案落地前先跑 [分布式训练冒烟测试](../procedure/distributed-training-smoke-test.md) 验证实际 MFU 与显存占用是否落在估算区间内[^token-budget]。

[^token-budget]: 18-pretrain-token-budget.md《token 预算与训练成本估算》，算力、显存、时间与口径各节。
