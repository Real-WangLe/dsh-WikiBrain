---
type: Concept
title: 3D 并行组合与通信瓶颈
description: 机内 TP、跨机 PP、最外层 DP 的常见组合，以及集合通信规模效应和并行度与模型形状不匹配两类瓶颈；补充网卡降速时 TP 跨机会放大延迟敏感小消息的案例证据。
tags:
  - 分布式训练
  - 并行策略
  - 通信瓶颈
  - 3D并行
  - 网卡降速
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:50:24+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:08:56+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:57:57+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:15+08:00
x-wiki-brain-content-hash: sha256:8d5711f8de4f675820656e07bab681ba703e8413bb93d6039a30ce740a856fbc
sources:
  - id: gpu-util-drop-case
    resource: /raw/86-case-gpu-utilization-drop.md
    title: 86-case-gpu-utilization-drop.md
  - id: dist-train
    resource: /raw/13-pretrain-distributed.md
    title: 13-pretrain-distributed.md
---

# 3D 并行组合与通信瓶颈

## 现象

- 选错并行方式时，GPU 利用率可能从一半掉到个位数，而不是「跑不起来」这种显性失败[^dist-train]。
- 集合通信的耗时随参与者数量增长，规模越大单步通信开销越显著[^dist-train]。
- 并行度组合与模型形状不匹配时，会出现「切不干净」的余数或各卡负载不均[^dist-train]。
- 表现为周期性卡顿：某张卡拖慢整个同步步，木桶效应直接吃掉吞吐[^dist-train]。
- 现场案例：一个 64 卡、8 台机器各 8 卡的预训练任务，切分为张量并行 8 路（跨两台机器、每机 4 卡）、流水并行 2 段、数据并行 4 路；吞吐两天内降到原来的三分之一，step time 从一秒出头涨到三秒多且出现锯齿，利用率均值从九成掉到三成左右，采样时常看到卡在空转而非在算，显存占用没有异常升高，也没有 OOM 与进程崩溃[^gpu-util-drop-case]。
- 该案例中 step time 的 p50 与 p99 同时上移，且 p99 与 p50 的比值明显变大，说明不是均匀降速，而是有局部在周期性等待；按机器拆开后只有一台机器的八张卡利用率普遍偏低，通信占比从两成多升到五成以上[^gpu-util-drop-case]。

## 可能原因

**组合方式本身**：实践中常见的是机内做 TP（吃 NVLink 带宽）、跨机做 PP（点对点、对带宽要求低）、最外层再做 DP[^dist-train]。三种切分各自的通信特征不同——TP 每层都要通信、延迟敏感，通常限制在单机内，跨机做 TP 往往得不偿失；PP 相邻阶段之间只传激活值，是点对点通信；DP 反向传播后对梯度做 all-reduce 求平均[^dist-train]。各切分方式的细节见 [并行策略总览](../concept/parallelism-strategies.md)。

**DP 规模受限**：DP 的规模受全局 batch 与收敛性质限制——数据并行度越高，等效 batch 越大，可能需要相应调大学习率或做梯度累积的反向权衡[^dist-train]。

**集合通信的规模效应**：all-reduce 的耗时随参与者数量增长，而跨机 IB 网络的带宽比 NVLink 低一个数量级左右[^dist-train]。这是把 TP 压在机内的直接理由。

**并行度与模型形状不匹配**：层数、注意力头数等维度不能被并行度整除时，会出现余数或负载不均[^dist-train]。

**冗余状态带来的额外通信**：纯 DP 每张卡都存一份参数、梯度和优化器状态；ZeRO 第三阶段每步都要 all-gather 参数、用完即弃，通信量明显上升[^dist-train]。FSDP 大体对应 ZeRO-3 的思路，前向和反向时按需 all-gather，反向结束后用 reduce-scatter 归还梯度[^dist-train]。详见 [ZeRO 与 FSDP](../concept/zero-fsdp.md)。

**专家并行的 all-to-all**：MoE 模型把不同专家放到不同卡上，靠 all-to-all 把 token 路由过去，通信量随路由比例与专家数上升，是 MoE 训练的主要瓶颈之一[^dist-train]。

**链路降速与切分位置叠加**：案例中三条线叠加才把利用率从九成压到三成——其一，一台机器网卡协商速率掉到低位，实测带宽只有同批机器的几分之一，属于不报警、不影响正确性、只降性能的慢性故障；其二，切分把张量并行摆在跨机位置，把本该留在机内的、延迟敏感的密集小消息推到最慢的链路上，放大了第一条的影响；其三，数据预处理把 CPU 打满，产出速率跟不上消费速率，显存没满卡却在等数据[^gpu-util-drop-case]。原文判断任何一条单独出现大概只造成一到两成的损失[^gpu-util-drop-case]。

**小消息放大效应**：张量并行的集合通信消息小、频次高、对延迟敏感；跨机后有效带宽下降，这部分开销会被放大成主要矛盾，消息越小越明显[^gpu-util-drop-case]。

## 排查入口

1. **先确认组合是否合理**：机内 TP、跨机 PP、最外层 DP 是常见组合；若把 TP 跨机部署，先怀疑带宽不匹配[^dist-train]。
2. **核对并行度与模型形状**：检查是否存在切不干净的余数与负载不均[^dist-train]。
3. **把通信藏进计算里**：并行策略定下来之后，剩下的吞吐几乎全靠通信与计算的重叠——反向传播时梯度分桶、算完一层就发一层；FSDP 的参数预取，提前 all-gather 下一层权重；PP 的 1F1B 调度本身就带有重叠语义[^dist-train]。具体手段见 [通信与计算重叠](../concept/communication-computation-overlap.md)。
4. **看监控而不是猜**：把每一步的通信时间、显存峰值、模型浮点利用率（MFU）打进监控，比事后猜瓶颈有效得多[^dist-train]。
5. **排除 straggler**：某张卡因降频、显存换页或数据加载慢而拖慢整个同步步，会表现为周期性卡顿[^dist-train]。
6. **先分清均匀变慢还是长尾**：拉 step time 的 p50 与 p99，长尾通常指向单机或单链路；再逐机逐卡看利用率，先定位「哪一台」，再问「为什么」[^gpu-util-drop-case]。
7. **集合通信自检要逐对跑**：协商速率与实测带宽都要看，网卡降速不会自己报警；案例正是靠逐对测带宽发现那台机器带宽只有同批机器的几分之一[^gpu-util-drop-case]。
8. **把并行切分画到机器拓扑上**：检查延迟敏感的张量并行是否跨了机；案例的处置就是把张量并行收回单机内，跨机只走流水并行与数据并行，让高延迟链路只承载点对点激活与低频梯度归约[^gpu-util-drop-case]。
9. **数据侧算产出与消费速率之比**：再看 CPU 是否饱和，显存不满不代表卡在算；检查点与日志的 IO 单独测，用拉长间隔判断它是主因还是叠加项[^gpu-util-drop-case]。

相关故障的横向索引见 [分布式训练故障](../concept/distributed-training-failures.md)，完整案例见 [GPU 利用率从九成掉到三成：一次跨机训练的排查复盘](../case/gpu-utilization-drop-cross-machine.md)。

[^dist-train]: 13-pretrain-distributed.md，「3D 并行与通信瓶颈」「通信与计算的重叠」「常见故障」等节
[^gpu-util-drop-case]: 86-case-gpu-utilization-drop.md，「背景」「症状与观测」「排查顺序」「根因」「处置与验证」「可复用清单」等节
