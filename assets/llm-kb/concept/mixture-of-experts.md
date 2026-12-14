---
type: Concept
title: 混合专家（MoE）与稀疏激活
description: 把前馈层换成多个专家 FFN 并由路由器为每个 token 选择 top-k 个，从而在总参数量很大时只激活一小部分参数；总参数决定显存占用，激活参数决定每 token 计算量。
tags:
  - MoE
  - 稀疏激活
  - 路由
  - 模型架构
  - 负载均衡
  - 成本取舍
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:47:47+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:50:02+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:10+08:00
x-wiki-brain-content-hash: sha256:f0c0f6641d363db505cb4c0f9d17bfaeeb337ada6f1a43a31077a9ccb4085e42
sources:
  - id: dense-vs-sparse
    resource: /raw/04-arch-dense-vs-sparse.md
    title: 04-arch-dense-vs-sparse.md
  - id: moe-sparse-activation
    resource: /raw/03-arch-moe.md
    title: 03-arch-moe.md
---

# 混合专家（MoE）与稀疏激活

## 现象

MoE 把 Transformer 前馈层里的一个大 FFN 换成多个并行的「专家」小 FFN，再由一个路由器为每个 token 选择其中少数几个；这样模型的总参数量可以做得很大，但每个 token 实际参与计算的参数只有一小部分[^moe-sparse-activation]。

一个 MoE 层包含 N 个专家（每个就是一个独立的前馈网络）和一个路由器（router，也叫 gate）。路由器是一个小线性层，输出 N 个分数，经 softmax 后取 top-k 个专家，按归一化后的门控权重对各专家输出加权求和[^moe-sparse-activation]。常见设置是 k = 1 或 2；也有模型额外配置若干「共享专家」，对所有 token 都激活，用来承载通用知识、减少专家之间的冗余[^moe-sparse-activation]。专家的粒度是设计变量：专家越多、每个越小，组合空间越大，但路由也越难学好[^moe-sparse-activation]。

稀疏激活带来的直接表现是「大参数量、小计算量」：若 N = 64、k = 2，每个 token 的非嵌入计算量大约只有同总参数量稠密模型的几十分之一，于是可以在同样的算力预算下把总参数放大一到两个数量级，用容量换质量[^moe-sparse-activation]。省的是每 token 的计算量与权重读取量，不是静态的权重占用——显存始终要看总参数[^moe-sparse-activation]。

「稠密」与「稀疏」描述的是每个 token 参与多少参数的计算：稠密模型处理每个 token 都要过全部参数，MoE 只激活其中一小部分。两者不是先进与落后的关系，而是对应不同的成本曲线——稠密把成本压在每 token 计算上，稀疏把成本转移到显存容量和通信上[^dense-vs-sparse]。

这里有三个容易被混淆的量：总参数（total parameters）决定权重文件大小与加载所需显存/内存；激活参数（active parameters）是单个 token 前向时真正参与计算的参数，决定每 token 的浮点运算量；每 token 计算量约等于 2 × 激活参数（前向），训练时再加约两倍用于反向。稠密模型这三个量基本一致，MoE 的总参数可能是激活参数的数倍到数十倍，所以看到「某模型有几百 B 参数」时必须先问是总参数还是激活参数，否则算力和显存估算会错一个数量级[^dense-vs-sparse]。

## 可能原因

### 容量因子与 token 丢弃

训练时每个专家能处理的 token 数由容量因子（capacity factor）决定：容量 ≈ 容量因子 × 总 token 数 / 专家数；超出容量的 token 会被丢弃（token dropping），直接走残差绕过该层。容量因子主要是为了固定张量形状、便于批量计算；主流推理引擎在解码时按实际路由计算，一般不设固定容量、也不丢 token[^moe-sparse-activation]。

### 负载不均与「赢者通吃」

如果路由器把大部分 token 都发给少数几个专家，热门专家过载丢 token、冷门专家几乎不更新，训练效率就会崩掉。常用对策有三类：负载均衡损失（把各专家实际收到 token 的比例与路由器给出的平均概率做点积，作为辅助损失）、路由器 z-loss（惩罚 `log(Σexp(logits))²`，抑制路由分数漂移与数值膨胀）、容量与路由策略调整（提高容量因子、改用专家选择路由、加入随机抖动）[^moe-sparse-activation]。这些辅助损失有副作用：权重太大时路由会被强行摊平，专家失去专业化，模型退化成「多个小 FFN 的平均」[^moe-sparse-activation]。

### 同等算力下的容量差异

在固定训练算力（固定每 token 计算量）下，MoE 可以把总参数堆得更大，因而有更大的「记忆容量」去容纳知识。多数公开实验的定性结论是：在较大规模上，同等计算预算的稀疏模型优于稠密模型，且规模越大优势越明显；但在小规模、低算力区间，稀疏化的收益不明显，甚至因为路由学不好而更差。这类对比对数据、训练配方、路由超参非常敏感，不能简单外推成「MoE 一定更强」；更稳妥的说法是 MoE 提供了一条「用显存换质量」的路径，是否划算取决于显存是否富余[^dense-vs-sparse]。

### 工程侧难点

专家并行把不同专家放在不同设备上，token 需要经网络发送到对应设备再取回，形成 all-to-all 通信；通信量与「每 token 选中的专家数 × hidden 维度」成正比，跨节点时会成为瓶颈[^moe-sparse-activation]。尾延迟方面，一个 batch 里只要有一个专家过载，整批就要等它，负载不均直接表现为长尾延迟，而平均值看起来正常[^moe-sparse-activation]。训练不稳定方面，路由是离散选择，梯度只能通过被选中专家的门控权重回传，加上辅助损失、容量截断和混合精度，MoE 对超参比稠密模型敏感得多，多数实现会用 FP32 计算路由分数[^moe-sparse-activation]。显存与检查点方面，所有专家都必须常驻显存或可快速换入，checkpoint 体积按总参数量算，微调与量化工具链对 MoE 的支持常落后于稠密模型[^moe-sparse-activation]。

### 显存与通信：MoE 未必更便宜

推理时 MoE 只读激活的专家，所以解码的理论访存量低于同总参数的稠密模型，单位算力的吞吐更高，但有两个前提常被忽略：一是所有专家都得能被访问到，总参数装不进显存时就要做专家卸载（offloading），跨 PCIe 或网络搬运权重的延迟往往吃掉全部收益；二是分布式部署需要 all-to-all 通信，专家并行把不同专家放在不同设备上，token 要发送到对应设备再取回，跨节点时这部分通信可能成为新的瓶颈，而稠密模型只需 all-reduce 梯度或激活。训练侧同理：MoE 的显存峰值按总参数算，通信按 token 路由算，二者都比同激活参数的稠密模型高[^dense-vs-sparse]。

## 排查入口

- 路由塌缩、热门专家过载、辅助损失权重取舍：[MoE 负载均衡](../concept/moe-load-balancing.md)
- 专家放置、all-to-all 通信与跨节点瓶颈：[MoE 专家并行](../concept/moe-expert-parallelism.md)
- 稠密与稀疏两条成本曲线的逐项对比与选型：[稠密与稀疏的取舍](../concept/dense-vs-sparse-tradeoffs.md)
- 与数据并行、张量并行、流水并行的组合方式：[并行策略](../concept/parallelism-strategies.md)
- 用计算掩盖通信开销：[通信与计算重叠](../concept/communication-computation-overlap.md)
- 选型与落地前的逐项核对：[MoE 采用检查清单](../procedure/moe-adoption-checklist.md)
- 本页容量/成本结论的原始出处：[稠密模型 vs 稀疏专家模型：容量、成本与取舍](../source/dense-vs-sparse-moe.md)

判断一个 MoE 模型是否适合，先看三件事：并发是否足够大（batch 小的时候专家利用率低，稀疏化收益打折）、显存能否装下总参数（装不下就得走专家卸载，延迟不可控）、推理框架是否支持专家并行与 all-to-all[^moe-sparse-activation]。按部署场景可以再细分：高吞吐、批量大、显存充足时 MoE 更划算，大批量能把专家喂满、摊薄路由开销，单位 token 成本低；低延迟、单请求、边缘设备更适合稠密模型，MoE 的路由与 all-to-all 会引入额外延迟抖动，小 batch 下专家利用率低；显存卡死在某个上限时，宁可要一个能装下的稠密模型，也不要一个要卸载的 MoE；需要频繁微调时，稠密模型的工具链成熟得多，低秩适配（Low-Rank Adaptation, LoRA）、量化、蒸馏的支持都更完整[^dense-vs-sparse]。

最常见的误区是把「总参数」当成「激活参数」来估算算力和显存：算力看激活参数，显存看总参数；另一个误区是认为 MoE 一定比稠密模型便宜——它省计算但更吃显存和通信[^moe-sparse-activation]。对标能力时也要注意：合理的对标是「同等激活参数（同等算力）下的质量」以及「同等显存占用下的质量」，两个维度的结论可能相反；同时不能忽略批大小，MoE 的经济性高度依赖 batch 把专家填满，在线服务里请求稀疏、长短不一，实际收益常低于 benchmark 数字[^dense-vs-sparse]。

[^moe-sparse-activation]: 03-arch-moe.md《混合专家（MoE）：稀疏激活、路由与负载均衡》——MoE 层结构、容量因子与负载均衡、稀疏激活的计算收益、工程难点与实践建议各节。
[^dense-vs-sparse]: 04-arch-dense-vs-sparse.md《稠密模型 vs 稀疏专家模型：容量、成本与取舍》——三个容易被混淆的量、同等算力下的容量差异、显存与通信、部署侧判断与常见误区各节。
