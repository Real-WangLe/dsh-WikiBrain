---
type: Concept
title: 分布式并行切分方式：数据并行、张量并行与流水并行
description: DP 切 batch、TP 切层内矩阵乘、PP 切层；三者在通信频率、互联要求和气泡问题上的取舍；并指向序列并行（Ring Attention / Ulysses）作为长序列场景的补充切分维度；补充训练侧 TP 应尽量留在机内、跨机只走 PP 与 DP 的案例证据，以及推理侧 TP 不跨机、PP 拉长首 token 延迟、副本优先于切分。
tags:
  - 分布式训练
  - 并行策略
  - 数据并行
  - 张量并行
  - 流水并行
  - 通信瓶颈
  - 序列并行
  - 长上下文
  - 推理成本
  - 推理优化
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:50:24+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:14:48+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:12:01+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:08:56+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:13+08:00
  - by: human:reviewer
    at: 2026-12-14T13:57:37+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:46+08:00
x-wiki-brain-content-hash: sha256:43f87084263549a52b8f3d2f30ab0da267a64c0fbc56ee8613be0ec0486e618e
sources:
  - id: gpu-util-drop-case
    resource: /raw/86-case-gpu-utilization-drop.md
    title: 86-case-gpu-utilization-drop.md
  - id: infer-cost-latency
    resource: /raw/40-infer-cost-latency.md
    title: 40-infer-cost-latency.md
  - id: long-context-pretrain
    resource: /raw/19-pretrain-long-context-training.md
    title: 19-pretrain-long-context-training.md
  - id: dist-train
    resource: /raw/13-pretrain-distributed.md
    title: 13-pretrain-distributed.md
---

# 分布式并行切分方式：数据并行、张量并行与流水并行

## 现象

当模型参数、优化器状态与激活值加起来远超单卡显存时，训练必须拆到成百上千张加速卡上；此时要解决的不是「能不能跑」，而是「在给定互联带宽下，用尽量少的通信把算力吃满」[^dist-train]。

选错并行方式时，典型可观测现象是 GPU 利用率从一半掉到个位数[^dist-train]。另一个跨机案例里，利用率均值从九成掉到三成左右，step time 从一秒出头涨到三秒多，且不再平稳、出现锯齿，显存没有异常升高、也没有 OOM 或进程崩溃[^gpu-util-drop-case]。其他常见表象包括：同步步出现周期性卡顿（某张卡拖慢整个同步步的木桶效应）、显存 OOM、以及分片 checkpoint 恢复时读不出来导致 loss 跳变[^dist-train]。

## 可能原因

**切分维度选错。** 三种基本切分方式切的东西不同，代价也不同[^dist-train]：

- 数据并行（Data Parallel, DP）切的是 batch：每张卡持有完整模型副本、处理不同数据，反向传播后对梯度做 all-reduce 求平均；通信量适中、实现最简单，但要求单卡放得下完整模型状态[^dist-train]。
- 张量并行（Tensor Parallel, TP）切的是单层内部的矩阵乘：权重矩阵按列或按行切开，前向各卡算一部分，在层内做 all-reduce 或 all-gather；每层都要通信、通信频繁且延迟敏感，因此通常限制在单机内、跑在 NVLink 这类高带宽互联上，跨机做 TP 往往得不偿失[^dist-train]。
- 流水并行（Pipeline Parallel, PP）切的是层：连续层分到不同卡上，相邻阶段之间只传激活值（点对点通信）；问题是同一时刻只有部分卡在算，形成「气泡」（bubble）[^dist-train]。

**气泡没有被 micro-batch 摊薄。** 缓解 PP 气泡的手段是把一个 batch 切成多个 micro-batch，用 1F1B 一类调度让前后阶段重叠；气泡比例大致与「流水段数减一」除以「micro-batch 数」相关，所以 micro-batch 越多、气泡越小[^dist-train]。

**冗余状态没有切开。** 纯 DP 的问题是冗余：每张卡都存一份参数、梯度和优化器状态。ZeRO 分三阶段逐步消除冗余——第一阶段切优化器状态，第二阶段再切梯度，第三阶段连参数一起切；前两阶段通信模式与 DP 接近，第三阶段每步都要 all-gather 参数、用完即弃，通信量明显上升。PyTorch 的完全分片数据并行（Fully Sharded Data Parallel, FSDP）大体对应 ZeRO-3 的思路：参数分片存放，前向和反向时按需 all-gather，反向结束后用 reduce-scatter 归还梯度[^dist-train]。

**并行度组合与模型形状不匹配。** 实践中常见的是组合：机内做 TP（吃 NVLink 带宽），跨机做 PP（点对点、对带宽要求低），最外层再做 DP；DP 的规模受全局 batch 与收敛性质限制——数据并行度越高，等效 batch 越大，可能需要相应调大学习率或做梯度累积的反向权衡[^dist-train]。瓶颈通常出现在两处：一是集合通信的规模效应，all-reduce 的耗时随参与者数量增长，跨机 IB 网络的带宽比 NVLink 低一个数量级左右；二是并行度组合与模型形状不匹配，出现「切不干净」的余数或负载不均[^dist-train]。

**张量并行跨了机。** 一个 64 卡（8 台机器各 8 卡）的预训练任务把张量并行设成 8 路、跨两台机器（每机 4 卡），流水并行 2 段、数据并行 4 路；一台机器网卡协商速率掉到低位后，跨机的密集小消息被放大，通信占比从两成多升到五成以上，step time 从一秒出头涨到三秒多，利用率均值从九成掉到三成左右[^gpu-util-drop-case]。根因是三条线叠加：网卡降速、切分把延迟敏感的张量并行摆到跨机位置、数据预处理把 CPU 打满导致产出速率跟不上消费速率；任何一条单独出现大概只造成一到两成的损失[^gpu-util-drop-case]。处置时把张量并行收回单机内，跨机只走流水并行与数据并行，让高延迟链路只承载点对点激活与低频梯度归约[^gpu-util-drop-case]。这说明训练侧同样适用「TP 尽量留在机内」的原则，与推理侧「张量并行不跨机」的经验一致[^infer-cost-latency][^gpu-util-drop-case]。

**长序列场景下切分维度不够。** 把上下文从 4K 扩到 128K 甚至更长时，只靠 DP/TP/PP 切不动长序列的激活与注意力开销，标准做法是把张量并行与序列并行结合：序列并行（sequence parallel）在 LayerNorm、Dropout 等处沿序列维切分，而注意力本身仍需要整段序列，于是分成两类方案——Ring Attention 让各卡持有 KV 的一个分块，沿环依次传递块做注意力计算，通信与计算重叠；DeepSpeed-Ulysses 则用 all-to-all 把序列维与头维互换，使每个注意力头看到完整序列[^long-context-pretrain]。长序列的显存压力主要在注意力：不做优化时中间矩阵随长度平方增长，FlashAttention 一类 IO 感知实现把显存降到线性，但计算量仍是平方级，因此长上下文训练通常是「显存能省、算力省不了」，预算要按序列长度的平方重新估[^long-context-pretrain]。

**通信没有藏进计算里。** 并行策略定下来之后，剩下的吞吐几乎全靠把通信藏进计算：反向传播时梯度分桶、算完一层就发一层，让 all-reduce 与后续层的反向重叠；FSDP 的参数预取，提前 all-gather 下一层权重；PP 的 1F1B 调度本身就带有重叠语义[^dist-train]。专家并行（Expert Parallel）是另一类切分，用于混合专家（Mixture of Experts, MoE）模型：把不同专家放到不同卡上，靠 all-to-all 把 token 路由过去，通信量随路由比例与专家数上升，是 MoE 训练的主要瓶颈之一[^dist-train]。

**推理侧的取舍与训练不同。** 张量并行切层内矩阵，每层需要一到两次 all-reduce；它同时降低单卡显存和单步延迟，但强依赖高带宽互联：同一台机器内效率高，跨机走普通网络后收益骤降，甚至不如单卡开大批，经验法则是张量并行不跨机[^infer-cost-latency]。流水并行切层，天然有气泡，主要用于训练；推理里它会拉长首 token 延迟，要等前几段都算完，一般只在模型大到单机放不下时才考虑[^infer-cost-latency]。专家并行是 MoE 专用，代价是 all-to-all，对互联更敏感[^infer-cost-latency]。副本是最「无聊」也最有效的扩展方式：多开几个完整副本，前面做负载均衡，延迟不退化、故障域独立、扩缩容简单；能复制就先复制，是容量规划的第一原则[^infer-cost-latency]。

**故障类原因。** straggler 指某张卡因降频、显存换页或数据加载慢而拖慢整个同步步，木桶效应直接吃掉吞吐，表现为周期性卡顿；OOM 往往不是模型太大，而是序列变长、micro-batch 变大或激活未重计算；checkpoint 一致性方面，分片保存必须与并行拓扑严格对应，恢复时 TP/PP 布局变了就读不出来，需要专门的 reshard 工具，同时要保存优化器状态与数据加载器位置，否则恢复后 loss 会跳变[^dist-train]。

## 排查入口

- 冗余状态与分片：见 [ZeRO 与 FSDP](../concept/zero-fsdp.md)，对应 ZeRO 三阶段与 FSDP 的 all-gather / reduce-scatter 行为。
- 组合方式与通信瓶颈：见 [3D 并行与通信瓶颈](../concept/3d-parallelism-and-communication.md)，对应机内 TP + 跨机 PP + 最外层 DP 的组合与集合通信规模效应。
- 把通信藏进计算：见 [通信与计算重叠](../concept/communication-computation-overlap.md)，对应梯度分桶、FSDP 参数预取与 1F1B 调度。
- 长序列的补充切分维度：见 [序列并行与长序列切分](../concept/sequence-parallelism.md)，对应 Ring Attention 与 DeepSpeed-Ulysses 两条路线，以及「显存线性、算力平方」的预算口径。
- 长上下文预训练的数据与课程：见 [长上下文预训练：数据配比与并行策略](../source/long-context-pretraining.md)，对应长文档打包、长度课程与有效长度验证。
- 推理侧并行取舍与硬件选择：见 [推理硬件选择](../concept/hardware-selection-for-inference.md)，对应显存容量、显存带宽、互联三个维度按顺序看，以及「互联决定能不能切」的判断口径。
- 批大小与成本曲线：见 [批大小经济性](../concept/batch-size-economics.md)，对应带宽受限区、计算受限区与「经济批大小」的实测口径。
- MoE 的专家并行：见 [MoE 专家并行](../concept/moe-expert-parallelism.md)，对应 all-to-all 路由代价与对互联的敏感性。
- 训练侧并行切分与机器拓扑对齐的完整案例：见 [GPU 利用率从九成掉到三成：一次跨机训练的排查复盘](../case/gpu-utilization-drop-cross-machine.md)，对应 TP 跨机、网卡降速与数据预处理 CPU 打满三条线叠加，以及「先分清均匀降速还是长尾、再逐机逐卡定位」的排查顺序。
- 分布式训练的故障清单：见 [分布式训练常见故障](../concept/distributed-training-failures.md)，对应 straggler、OOM、checkpoint 一致性等故障类原因的展开。

实践建议：先用小规模跑通「保存—杀进程—恢复—loss 连续」这条链路，再放大规模；把每一步的通信时间、显存峰值、模型浮点利用率（Model FLOPs Utilization, MFU）打进监控，比事后猜瓶颈有效得多[^dist-train]。跨机案例的收尾同样强调把带宽基线、step time 分位数、通信占比、加载等待四项固化成常态监控[^gpu-util-drop-case]。

[^dist-train]: 13-pretrain-distributed.md，《分布式训练：数据/张量/流水并行与 ZeRO、FSDP》全文（三种切分方式、ZeRO 与 FSDP、3D 并行与通信瓶颈、通信与计算的重叠、常见故障各节）。
[^long-context-pretrain]: 19-pretrain-long-context-training.md，《长上下文预训练：数据配比与并行策略》「序列并行与长序列显存」一节。
[^infer-cost-latency]: 40-infer-cost-latency.md，《成本与延迟优化：批大小、并行与硬件选择》「并行策略的取舍」一节。
[^gpu-util-drop-case]: 86-case-gpu-utilization-drop.md，《GPU 利用率从九成掉到三成：一次跨机训练的排查复盘》「背景」「症状与观测」「根因」「处置与验证」「可复用清单」各节。
