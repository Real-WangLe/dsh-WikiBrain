---
type: Concept
title: 通信与计算重叠
description: 用梯度分桶、FSDP 参数预取和 PP 的 1F1B 调度把通信藏进计算；专家并行靠 all-to-all 路由 token，是 MoE 训练的主要瓶颈之一。
tags:
  - 分布式训练
  - 通信
  - 并行策略
  - MoE
  - all-to-all
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:50:24+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:47:47+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:03+08:00
x-wiki-brain-content-hash: sha256:1b2b21094e08e90850c8eda1c492e82083697a8d84e96384920c9762e94c12f3
sources:
  - id: moe-sparse-activation
    resource: /raw/03-arch-moe.md
    title: 03-arch-moe.md
  - id: dist-train
    resource: /raw/13-pretrain-distributed.md
    title: 13-pretrain-distributed.md
---

# 通信与计算重叠

并行策略（DP / TP / PP / ZeRO-FSDP）定下来之后，剩下的吞吐几乎全靠「把通信藏进计算里」[^dist-train]。MoE 训练还多出一层专家并行的 all-to-all，这部分通信能否被计算掩盖，直接决定整体吞吐[^moe-sparse-activation]。

# 现象

- 并行度、模型形状都没问题，但 GPU 利用率上不去，算力被集合通信的等待时间吃掉；原文的说法是选错并行方式时「GPU 利用率可能从一半掉到个位数」[^dist-train]。
- 瓶颈通常出现在两处：一是集合通信的规模效应，all-reduce 耗时随参与者数量增长，跨机 IB 带宽比 NVLink 低一个数量级左右；二是并行度组合与模型形状不匹配，出现「切不干净」的余数或负载不均[^dist-train]。
- 专家并行（Expert Parallel）场景下，通信量随路由比例与专家数上升，是 MoE 训练的主要瓶颈之一[^dist-train]。
- 专家并行的具体形态是：不同专家放在不同设备上，token 需要通过网络发送到对应设备再取回，形成 all-to-all 通信；通信量与「每 token 选中的专家数 × hidden 维度」成正比，跨节点时会成为瓶颈[^moe-sparse-activation]。
- 尾延迟是 MoE 特有的表现：一个 batch 里只要有一个专家过载，整批就要等它，负载不均直接表现为长尾延迟，而平均值看起来正常[^moe-sparse-activation]。
- 与之容易混淆的另一类现象是 straggler：某张卡因降频、显存换页或数据加载慢拖慢整个同步步，表现为周期性卡顿，属于木桶效应而非重叠不足[^dist-train]。

# 可能原因

- 反向传播没有做梯度分桶：应当算完一层就发一层，让 all-reduce 与后续层的反向重叠[^dist-train]。
- FSDP 没有启用参数预取：参数分片存放、前向和反向按需 all-gather，可以提前 all-gather 下一层权重来掩盖通信[^dist-train]。
- PP 未使用带重叠语义的调度：把一个 batch 切成多个 micro-batch，用 1F1B 一类调度让前后阶段重叠；气泡比例大致与「流水段数减一」除以「micro-batch 数」相关，micro-batch 越多气泡越小[^dist-train]。
- 切分方式与互联拓扑不匹配：TP 每层都要通信、延迟敏感，通常限制在单机内跑 NVLink，跨机做 TP 往往得不偿失；跨机更适合点对点、对带宽要求低的 PP[^dist-train]。
- ZeRO 阶段选择带来的通信上升：第三阶段每步都要 all-gather 参数、用完即弃，通信量明显上升；前两阶段通信模式与 DP 接近[^dist-train]。
- MoE 的 all-to-all 路由本身：把不同专家放到不同卡上，靠 all-to-all 把 token 路由过去，通信量随路由比例与专家数上升[^dist-train]。
- 路由的 top-k 取值直接放大通信量：常见设置是 k = 1 或 2，每 token 选中的专家数越多，all-to-all 搬运的数据量越大[^moe-sparse-activation]。
- 容量因子与 token 丢弃：训练时每个专家能处理的 token 数由容量因子决定，容量 ≈ 容量因子 × 总 token 数 / 专家数，超出容量的 token 会被丢弃、直接走残差绕过该层；容量因子主要是为了固定张量形状、便于批量计算[^moe-sparse-activation]。
- 路由「赢者通吃」：路由器把大部分 token 发给少数几个专家时，热门专家过载丢 token、冷门专家几乎不更新，训练效率崩掉；常用对策是负载均衡损失、路由器 z-loss、提高容量因子或改用专家选择路由[^moe-sparse-activation]。

# 排查入口

1. 先确认并行策略组合是否合理，见 [并行策略](../concept/parallelism-strategies.md) 与 [3D 并行与通信瓶颈](../concept/3d-parallelism-and-communication.md)[^dist-train]。
2. 检查分片状态与 all-gather / reduce-scatter 的时机，见 [ZeRO 与 FSDP](../concept/zero-fsdp.md)[^dist-train]。
3. 把每一步的通信时间、显存峰值、模型浮点利用率（MFU）打进监控，比事后猜瓶颈有效得多[^dist-train]。
4. 若表现为周期性卡顿而非整体利用率偏低，转向 straggler 方向排查（降频、显存换页、数据加载慢）[^dist-train]。
5. MoE 场景先看路由是否均衡、top-k 与容量因子怎么设，见 [混合专家（MoE）](../concept/mixture-of-experts.md) 与 [MoE 专家并行](../concept/moe-expert-parallelism.md)[^moe-sparse-activation]。
6. 调大负载均衡损失权重时注意副作用：权重太大时路由会被强行摊平，专家失去专业化，模型退化成「多个小 FFN 的平均」[^moe-sparse-activation]。

[^dist-train]: 13-pretrain-distributed.md，「通信与计算的重叠」「3D 并行与通信瓶颈」「常见故障」小节
[^moe-sparse-activation]: 03-arch-moe.md，「MoE 层的结构」「容量因子、token 丢弃与负载均衡」「工程难点」小节
