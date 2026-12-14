---
type: Source
title: MoE 推理：专家并行、all-to-all 与尾延迟（资料摘要）
description: 一份讲 MoE 推理系统侧代价的资料：专家并行与每层两次 all-to-all、批内路由不均导致的尾延迟、专家卸载与分层放置、容量因子与丢弃策略，以及选型压测和常见误区。
tags:
  - MoE
  - 推理服务
  - 专家并行
  - 尾延迟
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:04:46+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:42+08:00
x-wiki-brain-content-hash: sha256:486b6fd928aea418ac5512203eb8d117df86aa622e61490b0187d369f90b5567
sources:
  - id: moe-inference-serving
    resource: /raw/36-infer-moe-serving.md
    title: 36-infer-moe-serving.md
---

# MoE 推理：专家并行、all-to-all 与尾延迟（资料摘要）

## 资料信息

- 原始文件：`/raw/36-infer-moe-serving.md`
- 标题：MoE 推理：专家并行、all-to-all 与尾延迟
- 版本、作者、生效日期：原文未给出
- 性质：面向推理系统侧的综述性笔记，围绕「代价全部落在系统侧」这一主线展开，不含具体基准数据与实现代码[^moe-inference-serving]

## 覆盖范围

**讲了什么**

- 基本设定：MoE 把前馈层拆成许多专家，每个 token 只走其中 top-k 个；总参数量可以做得很大，而单 token 的计算量与显存带宽开销只对应一小部分权重，代价全部落在系统侧（专家放不下单卡、路由在批内极不均匀、通信成为新瓶颈）[^moe-inference-serving]。概念层面的展开见 [混合专家（MoE）](../concept/mixture-of-experts.md)。
- 切分与通信：专家并行（EP）按专家切分，每张卡放一部分专家，天然要求 all-to-all——任何一张卡上的 token 都可能要去任意一张卡上的专家；每个 MoE 层两次 all-to-all（分发、回收），层数越多通信量越大[^moe-inference-serving]。详见 [专家并行与 all-to-all](../concept/moe-expert-parallelism.md)。
- 与张量并行的对比：张量并行切的是同一个矩阵，每层一到两次 all-reduce，通信量与隐藏维度成正比；EP 的 all-to-all 通信量与「token 数 × top-k × 隐藏维度」成正比，且分布不规则、更难打满带宽；同一台机器内的 NVLink 域与跨机网络效率差一个量级[^moe-inference-serving]。这类取舍归入 [稠密与稀疏的取舍](../concept/dense-vs-sparse-tradeoffs.md)。
- 工程手段：把 all-to-all 与专家计算分块流水（先算已到达的块）、双缓冲、把通信拆成更细的粒度；另一条路是拓扑感知路由，让 top-k 专家尽量落在同一台机器内，降低跨机通信[^moe-inference-serving]。
- 批内路由不均与尾延迟：训练时的辅助负载均衡损失只保证长期平均均衡，单个 batch 内仍可能严重倾斜（例如一批请求里突然来了大量代码或中文），MoE 层的完成时间由最热的专家决定，于是平均利用率看起来不错、P99 却很难看；另有木桶效应——一张卡上有热专家，整层的 all-to-all 都要等它[^moe-inference-serving]。缓解手段分四类：容量因子、专家复制、动态路由、请求级调度，见 [MoE 批内负载均衡](../concept/moe-load-balancing.md)。
- 卸载与分层放置：专家总数乘以单个专家的参数量常常超过单机显存，常见做法是热专家常驻 GPU、冷专家放主机内存甚至本地盘按需换入，部分推理框架支持把若干专家留在 CPU 上计算；代价是换入延迟与 PCIe 带宽，在线高并发下必须靠预取（按上一层的路由预测下一层需要哪些专家）与热度缓存，否则换入会成为主导延迟；另一类方案是只用一部分专家做近似，用质量换显存[^moe-inference-serving]。
- 容量因子与丢弃：容量因子是「每个专家最多处理 容量因子 × 平均 token 数」的上限；训练时丢弃是常规操作（为固定形状），推理时却要谨慎，被丢弃的 token 少算了一部分专家、输出质量下降，长尾输入受影响最大；在线服务建议优先不丢弃（动态容量、溢出到次优专家、或允许专家队列变长），离线批处理可以用丢弃换吞吐与显存稳定；无论哪种策略都要监控丢弃率，它是最直接的质量风险指标，也是唯一能在线上看到的路由异常信号[^moe-inference-serving]。
- 实践建议：选型时先算「专家总参数量 ÷ 单卡显存」决定需不需要卸载，再看互联带宽能否撑住 EP 的 all-to-all，最后按 P99 而不是均值定批上限；压测必须用真实领域混合的流量，纯英文通用语料会把路由不均的问题完全掩盖[^moe-inference-serving]。可操作化的清单见 [MoE 选型与压测清单](../procedure/moe-adoption-checklist.md)。
- 常见误区：把 MoE 当成「同样显存下更快的稠密模型」——它省的只是每 token 的计算量与权重读取量，不是显存，静态权重总量比同激活参数的稠密模型更大，还要额外留出 all-to-all 的通信缓冲，加上通信开销高、批内路由不均导致尾延迟差，低并发下未必更快；另一个误区是只看训练时的均衡损失，而推理的批内分布与训练分布并不一致[^moe-inference-serving]。
- 延伸阅读：原文列出 GShard、Switch Transformers、DeepSpeed-MoE、DeepSeek-V2 四篇文献[^moe-inference-serving]。

**没讲什么**

- 未给出任何具体数值：容量因子取值、互联带宽、显存容量、P99 目标、批大小上限均为定性描述，原文未给出具体数字[^moe-inference-serving]。
- 未涉及具体框架的配置项与代码实现，也未给出压测结果或对比基准数据[^moe-inference-serving]。
- 未展开训练侧的路由算法与辅助损失公式细节，只提到其「只保证长期平均均衡」这一性质[^moe-inference-serving]。

[^moe-inference-serving]: 36-infer-moe-serving.md，《MoE 推理：专家并行、all-to-all 与尾延迟》
