---
type: Concept
title: 稠密与稀疏模型的成本曲线与取舍
description: 稠密把成本压在每 token 计算上，稀疏把成本转移到显存容量与通信上；含总参数/激活参数/每 token 计算量三个量、同等算力下的容量差异与部署侧判断；补充 MoE 省的是每 token 计算与权重读取而非显存，静态权重更大且需通信缓冲，低并发下未必更快。
tags:
  - MoE
  - 稠密模型
  - 成本权衡
  - 显存
  - 选型
  - 尾延迟
  - 专家并行
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:50:02+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:04:46+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:05+08:00
  - by: human:reviewer
    at: 2026-12-14T13:55:33+08:00
x-wiki-brain-content-hash: sha256:bccfba5260a2cb9c116a67fcdb14ae7225d172a11db48d754024ecea4843b6be
sources:
  - id: moe-inference-serving
    resource: /raw/36-infer-moe-serving.md
    title: 36-infer-moe-serving.md
  - id: dense-vs-sparse
    resource: /raw/04-arch-dense-vs-sparse.md
    title: 04-arch-dense-vs-sparse.md
---

# 稠密与稀疏模型的成本曲线与取舍

「稠密」与「稀疏」描述的是每个 token 参与多少参数的计算：稠密模型处理每个 token 都要过全部参数，稀疏专家模型（Mixture of Experts, MoE）只激活其中一小部分。两者不是先进与落后的关系，而是对应不同的成本曲线——稠密把成本压在每 token 计算上，稀疏把成本转移到显存容量和通信上[^dense-vs-sparse]。更准确地说，MoE 省的只是每 token 的计算量与权重读取量，不是显存[^moe-inference-serving]。

# 现象

## 三个容易被混淆的量

- 总参数（total parameters）：权重文件的大小，决定加载需要多少显存/内存。
- 激活参数（active parameters）：单个 token 前向时真正参与计算的参数，决定每 token 的浮点运算量。
- 每 token 计算量：约等于 2 × 激活参数（前向），训练时再加约两倍用于反向[^dense-vs-sparse]。

稠密模型这三个量基本一致；MoE 的总参数可能是激活参数的数倍到数十倍。看到「某模型有几百 B 参数」时，必须先问是总参数还是激活参数，否则算力和显存估算会错一个数量级[^dense-vs-sparse]。

## 同等算力下的容量差异

在固定训练算力（固定每 token 计算量）下，MoE 可以把总参数堆得更大，因而有更大的「记忆容量」去容纳知识。多数公开实验的定性结论是：在较大规模上，同等计算预算的稀疏模型优于稠密模型，且规模越大优势越明显；但在小规模、低算力区间，稀疏化的收益不明显，甚至因为路由学不好而更差[^dense-vs-sparse]。

这类对比对数据、训练配方、路由超参非常敏感，不能简单外推成「MoE 一定更强」。更稳妥的说法是：MoE 提供了一条「用显存换质量」的路径，是否划算取决于显存是否富余[^dense-vs-sparse]。

## 显存与通信：MoE 未必更便宜

推理时 MoE 只读激活的专家，所以解码的理论访存量低于同总参数的稠密模型，单位算力的吞吐更高。但有两个前提常被忽略[^dense-vs-sparse]：

1. 所有专家都得能被访问到。总参数装不进显存时，就要做专家卸载（offloading），跨 PCIe 或网络搬运权重的延迟往往吃掉全部收益。
2. 分布式部署需要 all-to-all 通信。专家并行把不同专家放在不同设备上，token 要发送到对应设备再取回；跨节点时这部分通信可能成为新的瓶颈，而稠密模型只需 all-reduce 梯度或激活。

训练侧同理：MoE 的显存峰值按总参数算，通信按 token 路由算，二者都比同激活参数的稠密模型高[^dense-vs-sparse]。

从静态占用看，MoE 的权重总量比同激活参数的稠密模型更大，还要额外留出 all-to-all 的通信缓冲；加上通信开销高、批内路由不均导致尾延迟差，低并发下未必更快[^moe-inference-serving]。

## 系统侧的三处代价

MoE 的代价全部落在系统侧：专家放不下单卡、路由在批内极不均匀、通信成了新的瓶颈[^moe-inference-serving]。专家并行（Expert Parallelism, EP）按专家切分，每张卡放一部分专家，天然要求 all-to-all——任何一张卡上的 token 都可能要去任意一张卡上的专家；每个 MoE 层两次 all-to-all（分发、回收），层数越多通信量越大[^moe-inference-serving]。

与张量并行对比：张量并行切的是同一个矩阵，每层一到两次 all-reduce，通信量与隐藏维度成正比；EP 的 all-to-all 通信量与「token 数 × top-k × 隐藏维度」成正比，而且分布不规则、更难打满带宽。这是 MoE 推理对互联极度敏感的原因：同一台机器内的 NVLink 域与跨机网络，效率差一个量级[^moe-inference-serving]。

## 批内路由不均与尾延迟

训练时有辅助负载均衡损失，但它只保证长期平均均衡，单个 batch 内仍可能严重倾斜：一批请求里突然来了大量代码或中文，对应专家被打爆，其余专家闲置[^moe-inference-serving]。MoE 层的完成时间由最热的专家决定，于是平均利用率看起来不错，P99 却很难看[^moe-inference-serving]。尾延迟还有一个来源是木桶效应：一张卡上有热专家，整层的 all-to-all 都要等它，即使别的卡很闲[^moe-inference-serving]。

缓解手段有四类：容量因子、专家复制、动态路由、请求级调度[^moe-inference-serving]。其中容量因子是「每个专家最多处理 容量因子 × 平均 token 数」的上限；训练时丢弃是常规操作，为的是固定形状，推理时却要谨慎——被丢弃的 token 少算了一部分专家，输出质量下降，长尾输入受影响最大。在线服务建议优先不丢弃，离线批处理可以用丢弃换吞吐与显存稳定，无论哪种策略都要监控丢弃率[^moe-inference-serving]。

## 卸载与分层放置

专家总数乘以单个专家的参数量，常常超过单机显存。常见做法是分层：热专家常驻 GPU，冷专家放主机内存甚至本地盘，按路由需要换入；部分推理框架支持把若干专家留在 CPU 上计算[^moe-inference-serving]。代价是换入延迟与 PCIe 带宽：低 QPS、离线批处理能接受；在线高并发下必须靠预取（按上一层的路由预测下一层需要哪些专家）与热度缓存，否则换入会成为主导延迟[^moe-inference-serving]。

# 可能原因

上述成本差异的根源在于参数参与方式不同：稠密模型每个 token 都过全部参数，成本随参数量线性落在计算上；MoE 通过路由只激活部分专家，把「参数总量」与「每 token 计算量」解耦，于是省下的是计算而不是显存——参数还是要存、还是要读，只是读得少一些[^dense-vs-sparse]。

由此派生出两个结构性代价：一是容量必须整体可访问，装不下就要卸载；二是专家分散在设备上，token 必须被搬运，通信量随路由走[^dense-vs-sparse]。因此 MoE 的收益与代价并不对称：省下的是每 token 计算与权重读取，付出的是更大的静态权重、额外的通信缓冲与更难的批内均衡[^moe-inference-serving]。

# 排查入口

选型时先列一张表：显存上限、目标并发、可接受的尾延迟、是否需要微调、推理框架支持情况；把候选的稠密模型与 MoE 模型分别填入，先做容量可行性筛选（能不能装下），再做成本估算（每百万 token 的显存占用与通信开销），最后才比质量。顺序反了，很容易被榜单分数带偏[^dense-vs-sparse]。

工程上可以按三步走：先算「专家总参数量 ÷ 单卡显存」，决定需不需要卸载；再看互联带宽能否撑住 EP 的 all-to-all；最后按 P99 而不是均值定批上限[^moe-inference-serving]。压测必须用真实领域混合的流量，纯英文通用语料会把路由不均的问题完全掩盖，上线后遇到第一个专业领域查询密集的时段就会暴露[^moe-inference-serving]。

按场景的初步判断[^dense-vs-sparse]：

- 高吞吐、批量大、显存充足：MoE 更划算。大批量能把专家喂满，摊薄路由开销，单位 token 成本低。
- 低延迟、单请求、边缘设备：稠密更合适。MoE 的路由与 all-to-all 引入额外延迟抖动，小 batch 下专家利用率低。
- 显存卡死在某个上限：宁可要一个能装下的稠密模型，也不要一个要卸载的 MoE。
- 需要频繁微调：稠密模型的工具链成熟得多，低秩适配（Low-Rank Adaptation, LoRA）、量化、蒸馏的支持都更完整。

相关页面：[MoE 混合专家架构](../concept/mixture-of-experts.md)、[专家并行](../concept/moe-expert-parallelism.md)、[MoE 负载均衡](../concept/moe-load-balancing.md)、[MoE 推理服务资料摘要](../source/moe-inference-serving.md)、[扩展定律的常见误解](../concept/scaling-misconceptions.md)、[MoE 选型检查清单](../procedure/moe-adoption-checklist.md)、[稠密与稀疏 MoE 资料摘要](../source/dense-vs-sparse-moe.md)。

# 常见误区

- 误区一：把 MoE 当成「免费扩容」。它省的是计算，不是显存[^dense-vs-sparse]。
- 误区二：用总参数去对标稠密模型的能力。合理的对标是「同等激活参数（同等算力）下的质量」以及「同等显存占用下的质量」，两个维度结论可能相反[^dense-vs-sparse]。
- 误区三：忽略批大小。MoE 的经济性高度依赖 batch 把专家填满；在线服务里请求稀疏、长短不一，实际收益常低于 benchmark 数字[^dense-vs-sparse]。
- 误区四：把 MoE 当成「同样显存下更快的稠密模型」。它省的只是每 token 的计算量与权重读取量，不是显存——静态权重总量比同激活参数的稠密模型更大，还要额外留出 all-to-all 的通信缓冲；加上通信开销高、批内路由不均导致尾延迟差，低并发下未必更快[^moe-inference-serving]。
- 误区五：只看训练时的均衡损失。推理的批内分布与训练分布并不一致，训练指标好看不代表线上尾延迟可控[^moe-inference-serving]。

[^dense-vs-sparse]: 04-arch-dense-vs-sparse.md《稠密模型 vs 稀疏专家模型：容量、成本与取舍》
[^moe-inference-serving]: 36-infer-moe-serving.md《MoE 推理：专家并行、all-to-all 与尾延迟》
