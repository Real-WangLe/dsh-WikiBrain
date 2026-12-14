---
type: Source
title: GPU 利用率从九成掉到三成：一次跨机训练的排查复盘（资料摘要）
description: 一份跨机预训练故障复盘：网卡降速、张量并行跨机与数据预处理 CPU 饱和叠加，使 GPU 利用率从九成掉到三成，按先本机后集群的顺序定位并处置。
tags:
  - 分布式训练
  - GPU利用率
  - 跨机通信
  - 数据流水线
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:08:56+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T15:17:13+08:00
x-wiki-brain-content-hash: sha256:1dca34fc83887d5786f70841ad5f49cbc03706fc83fc30ad40c91e1a6207f7c3
sources:
  - id: gpu-util-drop-case
    resource: /raw/86-case-gpu-utilization-drop.md
    title: 86-case-gpu-utilization-drop.md
---

# GPU 利用率从九成掉到三成：一次跨机训练的排查复盘（资料摘要）

# 资料信息

- 资料形态：一篇故障复盘文章，含背景、症状与观测、排查顺序、根因、处置与验证、可复用清单、延伸阅读七部分[^gpu-util-drop-case]。
- 版本、作者、生效日期：原文未给出[^gpu-util-drop-case]。
- 涉及规模：64 张卡，8 台机器各 8 卡；并行切分为张量并行 8 路（跨两台机器、每机 4 卡）、流水并行 2 段、数据并行 4 路[^gpu-util-drop-case]。
- 数据侧形态：离线分片加在线预处理，语料按文档打包成二进制分片，训练时由若干 CPU 进程读盘、解码、拼成定长序列并生成掩码后送入显存；检查点每数百步落一次[^gpu-util-drop-case]。

# 覆盖范围

## 讲了什么

- 症状刻画：吞吐两天内降到原来的三分之一，step time 从一秒出头涨到三秒多且出现锯齿，利用率均值从九成掉到三成左右，显存占用未异常升高、无 OOM、无进程崩溃或重启，损失曲线仍按原趋势下降，属于「算得更慢」而非数值问题[^gpu-util-drop-case]。
- 观测方法：先对齐时间线（变化发生在一次例行维护窗口之后，模型、batch、驱动均未改动，唯一变动是那台机器的网络部件）；再看分布而非均值（p50 与 p99 同时上移且比值明显变大，说明是局部周期性等待）；再按机器拆（一台机器八张卡利用率普遍偏低，通信占比从两成多升到五成以上，加载等待未同步上涨但部分预处理进程 CPU 已打满）[^gpu-util-drop-case]。
- 排查顺序：按「先便宜后昂贵、先本机后集群」推进，每步要求能证伪一个假设——查数据加载与预处理、查通信与拓扑、查慢节点、查检查点与日志、查小消息放大[^gpu-util-drop-case]。
- 根因三条线叠加：一台机器网卡降速使跨机带宽掉到同批机器的几分之一（慢性故障，不报警、不影响正确性、只降性能）；切分把张量并行摆在跨机位置，把延迟敏感的密集小消息推到最慢链路；数据预处理把 CPU 打满，产出速率跟不上消费速率。任何一条单独出现大概只造成一到两成的损失[^gpu-util-drop-case]。
- 处置与验证：硬件上把降速机器下线更换并重跑带宽自检存成回归基线；切分上把张量并行收回单机内，跨机只走流水并行与数据并行；数据上把分词与拼接里最重的部分搬进 GPU 侧算子、加大预取深度、按长度分桶；检查点放宽到千步级并改为异步落盘。验证看 step time 的 p50 与 p99、通信占比（从五成以上回落到两成多）、加载等待（接近零）、连续跑满一个保存周期四项[^gpu-util-drop-case]。
- 可复用清单与延伸阅读：清单给出八条经验（分均匀与长尾、逐机逐卡看利用率、集合通信自检逐对跑、把切分画到拓扑上、算产出与消费速率比值、IO 单独测、小消息最吃亏、修复后固化四项监控）；延伸阅读列出 NVIDIA NCCL 文档、DeepSpeed 文档、Megatron-LM 两篇论文与 PyTorch 分布式性能调优指南[^gpu-util-drop-case]。

## 没讲什么

- 未给出具体的网卡协商速率数值、实测带宽数值与同批机器的对比倍数，只写「掉到低位」「几分之一」[^gpu-util-drop-case]。
- 未给出 step time 的绝对分位数数值、通信占比的具体百分比、检查点间隔的确切步数，只写「一秒出头」「三秒多」「两成多」「五成以上」「数百步」「千步级」[^gpu-util-drop-case]。
- 未给出机器型号、网卡型号、GPU 型号、框架版本与故障发生的具体日期[^gpu-util-drop-case]。

## 关联页面

- 该复盘的完整案例记录：[GPU 利用率从九成掉到三成：跨机训练排查案例](../case/gpu-utilization-drop-cross-machine.md)
- 故障模式总览：[分布式训练常见故障](../concept/distributed-training-failures.md)
- 切分与通信开销的关系：[3D 并行与通信开销](../concept/3d-parallelism-and-communication.md)
- 并行切分方式的选择：[并行切分策略](../concept/parallelism-strategies.md)
- 数据侧喂不饱的典型陷阱：[数据流水线常见陷阱](../concept/data-pipeline-pitfalls.md)
- 修复后的回归验证流程：[分布式训练冒烟自检流程](../procedure/distributed-training-smoke-test.md)

[^gpu-util-drop-case]: 86-case-gpu-utilization-drop.md（GPU 利用率从九成掉到三成：一次跨机训练的排查复盘）
