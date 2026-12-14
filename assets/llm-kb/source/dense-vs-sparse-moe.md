---
type: Source
title: 稠密模型 vs 稀疏专家模型：容量、成本与取舍（资料摘要）
description: 一份讲稠密与稀疏（MoE）模型成本曲线差异的资料：总参数/激活参数/每 token 计算量三个量、同等算力下的容量差异、显存与通信代价、部署侧判断与三个常见误区。
tags:
  - MoE
  - 稠密模型
  - 推理成本
  - 显存
  - 选型
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:50:02+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:27+08:00
x-wiki-brain-content-hash: sha256:541029770b557edd6984e85f528c27481cc4599917e80f8e03f0941ef1557fa9
sources:
  - id: dense-vs-sparse
    resource: /raw/04-arch-dense-vs-sparse.md
    title: 04-arch-dense-vs-sparse.md
---

# 稠密模型 vs 稀疏专家模型：容量、成本与取舍（资料摘要）

# 资料信息

- 原始文件：`/raw/04-arch-dense-vs-sparse.md`，标题《稠密模型 vs 稀疏专家模型：容量、成本与取舍》[^dense-vs-sparse]
- 版本、作者、生效日期：原文未给出[^dense-vs-sparse]
- 资料性质：架构选型的定性说明，不含具体基准测试数字[^dense-vs-sparse]

# 覆盖范围

**讲了什么**

- 基本分界：稠密模型处理每个 token 都要过全部参数，稀疏专家模型（Mixture of Experts, MoE）只激活其中一小部分；两者不是先进与落后的关系，而是对应不同的成本曲线——稠密把成本压在每 token 计算上，稀疏把成本转移到显存容量和通信上[^dense-vs-sparse]。相关原理见 [混合专家模型](../concept/mixture-of-experts.md)。
- 三个容易被混淆的量：总参数（决定加载需要多少显存/内存）、激活参数（决定每 token 的浮点运算量）、每 token 计算量（前向约等于 2 × 激活参数，训练时再加约两倍用于反向）；稠密模型这三个量基本一致，MoE 的总参数可能是激活参数的数倍到数十倍[^dense-vs-sparse]。
- 同等算力下的容量差异：固定每 token 计算量时，MoE 可以把总参数堆得更大，因而有更大的记忆容量；多数公开实验的定性结论是较大规模上同等计算预算的稀疏模型优于稠密模型，且规模越大优势越明显，但在小规模、低算力区间收益不明显，甚至因为路由学不好而更差[^dense-vs-sparse]。
- 显存与通信代价：推理时 MoE 只读激活的专家，解码的理论访存量低于同总参数的稠密模型、单位算力吞吐更高，但前提是所有专家都能被访问到（装不下就要做专家卸载 offloading，跨 PCIe 或网络搬运权重的延迟往往吃掉全部收益），且分布式部署需要 all-to-all 通信[^dense-vs-sparse]。相关部署形态见 [MoE 专家并行](../concept/moe-expert-parallelism.md)。
- 部署侧判断：高吞吐、批量大、显存充足时 MoE 更划算；低延迟、单请求、边缘设备更适合稠密；显存卡死在某个上限时宁可要一个能装下的稠密模型；需要频繁微调时稠密模型的工具链（LoRA、量化、蒸馏）成熟得多[^dense-vs-sparse]。取舍逻辑汇总见 [稠密与稀疏的取舍](../concept/dense-vs-sparse-tradeoffs.md)。
- 三个常见误区：把 MoE 当成免费扩容（它省的是计算，不是显存）、用总参数去对标稠密模型的能力、忽略批大小对 MoE 经济性的影响[^dense-vs-sparse]。
- 实践建议：选型时先列显存上限、目标并发、可接受的尾延迟、是否需要微调、推理框架支持情况，先做容量可行性筛选（能不能装下），再做成本估算（每百万 token 的显存占用与通信开销），最后才比质量[^dense-vs-sparse]。可操作化步骤见 [MoE 落地检查清单](../procedure/moe-adoption-checklist.md)。

**没讲什么**

- 没有给出任何具体模型的参数量、显存占用、吞吐或延迟数值，也没有给出基准测试结果；文中只有「2 × 激活参数」「数倍到数十倍」「每百万 token」这类量级或口径描述[^dense-vs-sparse]。
- 没有给出专家并行的具体并行度配置、通信量公式或框架参数[^dense-vs-sparse]。
- 没有给出路由超参、训练配方的具体取值，只强调这类对比对数据、训练配方、路由超参非常敏感，不能外推成「MoE 一定更强」[^dense-vs-sparse]。
- 延伸阅读仅列出文献名（Scaling Laws for Neural Language Models、Unified Scaling Laws for Routed Language Models、Switch Transformers、Mixtral of Experts、DeepSeekMoE），未给出链接或结论摘录[^dense-vs-sparse]。

[^dense-vs-sparse]: 04-arch-dense-vs-sparse.md《稠密模型 vs 稀疏专家模型：容量、成本与取舍》
