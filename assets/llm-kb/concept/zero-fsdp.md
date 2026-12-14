---
type: Concept
title: ZeRO 与 FSDP：分片优化器状态、梯度与参数
description: ZeRO 三阶段逐步切分优化器状态、梯度和参数；FSDP 对应 ZeRO-3 思路，按需 all-gather 参数并用 reduce-scatter 归还梯度；补充 70B 模型状态约 1.1 TB 的显存估算。
tags:
  - 分布式训练
  - 显存优化
  - ZeRO
  - FSDP
  - 数据并行
  - 显存估算
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:50:24+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:12:20+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:21+08:00
x-wiki-brain-content-hash: sha256:2ca622fdad0a63db2b467be302c44c3307934da60192563d577ea2ed418d6ba9
sources:
  - id: token-budget
    resource: /raw/18-pretrain-token-budget.md
    title: 18-pretrain-token-budget.md
  - id: dist-train
    resource: /raw/13-pretrain-distributed.md
    title: 13-pretrain-distributed.md
---

# ZeRO 与 FSDP：分片优化器状态、梯度与参数

## 现象

- 纯数据并行（DP）下每张卡都持有完整模型副本，参数、梯度、优化器状态各存一份，冗余状态把单卡显存吃满[^dist-train]。
- 混合精度 + Adam 训练时，每参数的状态合计约 16 字节；一个 70B 模型仅状态就接近 1.1 TB，单卡无论如何放不下，必然要分片[^token-budget]。
- 切到分片的第三阶段后，每一步都要 all-gather 参数、用完即弃，通信量相比前两阶段明显上升[^dist-train]。
- 分片保存的 checkpoint 与并行拓扑严格绑定：恢复时 TP/PP 布局一变就读不出来，表现为「存得下、读不回」[^dist-train]。
- 恢复后 loss 出现跳变，常见于只存了权重、没存优化器状态与数据加载器位置的情况[^dist-train]。

## 可能原因

- ZeRO 的设计是把冗余状态分三阶段逐步切开：第一阶段切优化器状态，第二阶段再切梯度，第三阶段连参数一起切[^dist-train]。
- 每参数字节的构成是：BF16 权重 2 字节、BF16 梯度 2 字节、FP32 主权重 4 字节、Adam 一阶与二阶矩各 4 字节，合计约 16 字节；分片要切的就是这几项[^token-budget]。精度格式的选择见[混合精度训练](../concept/mixed-precision-training.md)。
- 前两阶段的通信模式与 DP 接近，因此代价相对温和；第三阶段因为每步都要 all-gather 参数，通信量明显上升，是吞吐下降的主要来源[^dist-train]。
- PyTorch 的完全分片数据并行（Fully Sharded Data Parallel, FSDP）大体对应 ZeRO-3 的思路：参数分片存放，前向和反向时按需 all-gather，反向结束后用 reduce-scatter 归还梯度[^dist-train]。
- 分片只解决参数、梯度、优化器状态这类冗余状态；剩下的显存给激活值，它随 batch × 序列长度 × 层数 × 隐藏维度增长，是长序列训练的主要压力来源[^token-budget]。
- 显存不足（OOM）往往不是模型太大，而是序列变长、micro-batch 变大或激活未重计算[^dist-train]。
- 分片方案本身不解决拓扑不匹配问题：并行度组合与模型形状不匹配时会出现「切不干净」的余数或负载不均[^dist-train]。

## 排查入口

1. 先确认显存峰值到底被什么占住：是参数/梯度/优化器状态这类冗余状态，还是激活值；后者优先考虑序列长度、micro-batch 与激活重计算，而不是直接上分片[^dist-train]。
2. 确认当前用的是 ZeRO 的哪一阶段：前两阶段通信模式接近 DP，第三阶段每步 all-gather 参数，通信量上升属于预期行为，需要靠重叠手段消化[^dist-train]。
3. 检查通信是否被藏进计算里：反向传播时梯度分桶、算完一层就发一层；FSDP 的参数预取，提前 all-gather 下一层权重[^dist-train]。详见[通信与计算重叠](../concept/communication-computation-overlap.md)。
4. 核对 checkpoint 的分片保存是否与当前并行拓扑严格对应；拓扑变更后需要专门的 reshard 工具，并确认优化器状态与数据加载器位置一并保存[^dist-train]。
5. 把每一步的通信时间、显存峰值、模型浮点利用率（Model FLOPs Utilization, MFU）打进监控，比事后猜瓶颈有效[^dist-train]。
6. 若吞吐被单卡拖慢（周期性卡顿），先排查 straggler：降频、显存换页或数据加载慢都会让整个同步步等最慢的那张卡[^dist-train]。
7. 立项或扩容前先用每参数字节数粗算状态占用：混合精度 + Adam 约 16 字节/参数，70B 模型约 1.1 TB；估算时先算状态占用，再给激活留出与状态同量级甚至更多的余量，最后才谈利用率[^token-budget]。口径、换算与假设的写法见[训练成本估算](../concept/training-cost-estimation.md)。

相关页面：[并行策略总览](../concept/parallelism-strategies.md)、[3D 并行与通信瓶颈](../concept/3d-parallelism-and-communication.md)、[通信与计算重叠](../concept/communication-computation-overlap.md)、[训练成本估算](../concept/training-cost-estimation.md)、[混合精度训练](../concept/mixed-precision-training.md)。

[^dist-train]: 13-pretrain-distributed.md，「ZeRO 与 FSDP：把冗余状态切开」一节；故障与建议见「常见故障」一节。
[^token-budget]: 18-pretrain-token-budget.md，「显存：每参数多少字节」一节（每参数约 16 字节、70B 模型状态接近 1.1 TB、激活占用与余量估算）。
