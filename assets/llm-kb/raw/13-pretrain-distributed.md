# 分布式训练：数据/张量/流水并行与 ZeRO、FSDP

当模型参数、优化器状态与激活值加起来远超单卡显存时，就必须把训练拆到成百上千张加速卡上。分布式训练要解决的不是「能不能跑」，而是「在给定互联带宽下，用尽量少的通信把算力吃满」。选错并行方式，GPU 利用率可能从一半掉到个位数。

## 三种切分方式

数据并行（Data Parallel, DP）切的是 batch：每张卡持有完整模型副本，处理不同数据，反向传播后对梯度做 all-reduce 求平均。它通信量适中、实现最简单，但要求单卡放得下完整模型状态。

张量并行（Tensor Parallel, TP）切的是单层内部的矩阵乘：把权重矩阵按列或按行切开，前向各卡算一部分，在层内做 all-reduce 或 all-gather。TP 每层都要通信，通信频繁、延迟敏感，因此通常限制在单机内、跑在 NVLink 这类高带宽互联上；跨机做 TP 往往得不偿失。

流水并行（Pipeline Parallel, PP）切的是层：把连续的层分到不同卡上，相邻阶段之间只传激活值（点对点通信）。问题是同一时刻只有部分卡在算，形成「气泡」（bubble）。缓解手段是把一个 batch 切成多个 micro-batch，用 1F1B 一类调度让前后阶段重叠起来；气泡比例大致与「流水段数减一」除以「micro-batch 数」相关，所以 micro-batch 越多、气泡越小。

## ZeRO 与 FSDP：把冗余状态切开

纯 DP 的问题是冗余：每张卡都存一份参数、梯度和优化器状态。ZeRO 分三阶段逐步消除冗余——第一阶段切优化器状态，第二阶段再切梯度，第三阶段连参数一起切。前两阶段通信模式与 DP 接近，第三阶段每步都要 all-gather 参数、用完即弃，通信量明显上升。PyTorch 的完全分片数据并行（Fully Sharded Data Parallel, FSDP）大体对应 ZeRO-3 的思路：参数分片存放，前向和反向时按需 all-gather，反向结束后用 reduce-scatter 归还梯度。

## 3D 并行与通信瓶颈

实践中常见的是组合：机内做 TP（吃 NVLink 带宽），跨机做 PP（点对点、对带宽要求低），最外层再做 DP。DP 的规模受全局 batch 与收敛性质限制——数据并行度越高，等效 batch 越大，可能需要相应调大学习率或做梯度累积的反向权衡。

瓶颈通常出现在两处：一是集合通信的规模效应，all-reduce 的耗时随参与者数量增长，跨机 IB 网络的带宽比 NVLink 低一个数量级左右；二是并行度组合与模型形状不匹配，出现「切不干净」的余数或负载不均。

## 通信与计算的重叠

并行策略定下来之后，剩下的吞吐几乎全靠「把通信藏进计算里」。常见手段有：反向传播时梯度分桶、算完一层就发一层，让 all-reduce 与后续层的反向重叠；FSDP 的参数预取，提前 all-gather 下一层权重；PP 的 1F1B 调度本身就带有重叠语义。专家并行（Expert Parallel）是另一类切分，用于混合专家（Mixture of Experts, MoE）模型：把不同专家放到不同卡上，靠 all-to-all 把 token 路由过去，通信量随路由比例与专家数上升，是 MoE 训练的主要瓶颈之一。

## 常见故障

straggler：某张卡因降频、显存换页或数据加载慢而拖慢整个同步步，木桶效应直接吃掉吞吐，表现为周期性卡顿。OOM：往往不是模型太大，而是序列变长、micro-batch 变大或激活未重计算。checkpoint 一致性：分片保存必须与并行拓扑严格对应，恢复时 TP/PP 布局变了就读不出来，需要专门的 reshard 工具；同时要保存优化器状态与数据加载器位置，否则恢复后 loss 会跳变。

实践建议：先用小规模跑通「保存—杀进程—恢复—loss 连续」这条链路，再放大规模；把每一步的通信时间、显存峰值、模型浮点利用率（Model FLOPs Utilization, MFU）打进监控，比事后猜瓶颈有效得多。

## 延伸阅读

- ZeRO: Memory Optimizations Toward Training Trillion Parameter Models
- PyTorch Fully Sharded Data Parallel（FSDP）官方文档
- Megatron-LM: Training Multi-Billion Parameter Language Models Using Model Parallelism — 张量并行的工程实现
- Efficient Large-Scale Language Model Training on GPU Clusters Using Megatron-LM — 3D 并行的组合分析
