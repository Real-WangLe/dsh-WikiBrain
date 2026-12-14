---
type: Procedure
title: 架构层面判断的三个提问
description: 做架构选型判断时依次确认场景是长上下文还是低延迟、算力预算偏训练还是偏推理、团队能维护多复杂的 kernel，再决定注意力变体与稠密/稀疏。
tags:
  - 架构选型
  - 注意力机制
  - 推理优化
  - 排障思路
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:32:16+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:46:03+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:22+08:00
x-wiki-brain-content-hash: sha256:e97c1864fa32595e6513f7354a4ec3e2fe5971bac3e481cddcda9fca85546a65
sources:
  - id: attn-variants
    resource: /raw/02-arch-attention-variants.md
    title: 02-arch-attention-variants.md
  - id: transformer-arch
    resource: /raw/01-arch-transformer.md
    title: 01-arch-transformer.md
---

# 架构层面判断的三个提问

# 适用条件

当需要判断「某个模型为什么这样设计」、或在若干候选骨架之间做取舍时，先不要从具体部件（归一化、位置编码、注意力变体）入手，而是先回答三个前置问题：目标场景是长上下文还是低延迟；算力预算是训练为主还是推理为主；团队能维护多复杂的 kernel。原文把这三个问题作为架构层面判断的起点，答案会直接决定选 GQA 还是 MLA、选稠密还是稀疏[^transformer-arch]。

本页只覆盖「怎么问、问完怎么落到部件选择」这一层；具体部件的原理见 [现代 LLM 配方](../concept/modern-llm-recipe.md)，注意力变体本身的机制与成本见 [注意力变体：MHA/MQA/GQA/MLA](../concept/attention-variants.md)，缓存侧的账见 [KV cache](../concept/kv-cache.md)，资料出处见 [Transformer 架构：从自注意力到现代 LLM](../source/transformer-arch-2017-to-llm.md)[^transformer-arch]。

# 步骤

1. **问场景：长上下文还是低延迟。** 自注意力的核心是 n×n 的注意力分数矩阵，计算量随序列长度二次增长，这一条在长上下文场景会成为主要瓶颈；因此长上下文优先考虑压缩 KV cache 的注意力变体，低延迟则要关注串行开销[^transformer-arch]。
2. **问算力预算：训练为主还是推理为主。** 训练侧关心并行度与训练稳定性（例如归一化位置的选择会影响是否需要学习率预热），推理侧关心显存带宽与 KV cache 占用，两者的优化方向不同[^transformer-arch]。
3. **问团队能力：能维护多复杂的 kernel。** 越激进的注意力变体与稀疏化方案，对底层 kernel 实现与维护的要求越高；团队维护能力不足时，应退回更成熟、实现更简单的结构[^transformer-arch]。
4. **先算一遍 KV 成本的基线。** 四种注意力变体解决的是同一个矛盾：推理时 KV cache 既占显存又占带宽，而解码阶段是典型的访存瓶颈；它们改变的是 key/value 头的数量与组织方式，本质是在「表达质量」与「每 token 的访存量」之间做权衡[^attn-variants]。以 MHA 为基线估算：取 32 层、32 头、每头 128 维、FP16，单层单 token 约 16 KiB，整模型每 token 约 512 KiB；三万多 token 的上下文，单条请求的 KV cache 就到十几 GiB 量级[^attn-variants]。
5. **据答案选注意力变体。** 三个问题的答案直接决定选 GQA 还是 MLA：GQA 让多个 query 头共享一组 key/value 头，显著压缩 KV cache，是「Llama 式」解码器配方的组成部分[^transformer-arch]。按原文的经验判断：上下文长、并发高、以吞吐为目标时，GQA 是默认的安全选择；有专门 kernel 支持时 MLA 更省显存；模型小、头数少、延迟不敏感时，MHA 最省事；边缘部署可考虑 MQA，但要接受质量损失并做任务评测[^attn-variants]。
6. **据答案选稠密还是稀疏。** 稠密结构实现简单、生态成熟；稀疏结构在算力受限时更划算，但对 kernel 与工程配套要求更高[^transformer-arch]。
7. **评估候选架构时看真实任务表现。** 优先看它在真实任务上的表现，而不是只看论文里的困惑度曲线[^transformer-arch]。

# 注意

- 不要把参数量等同于能力：参数量只决定容量上限，实际水平还取决于数据质量与规模、训练 token 数、后训练配方、上下文长度和推理时计算[^transformer-arch]。相关误区汇总见 [常见误区：参数量与深度宽度](../concept/scaling-misconceptions.md)。
- 不要单独优化深度或宽度：加深提升抽象层级但增加串行延迟、更难训练；加宽提升并行度与单层表达力但更吃显存带宽；工程上通常先定总参数量与算力预算，再在深度与宽度之间取一个被验证过的比例[^transformer-arch]。
- 不要忽略「架构只占一小部分」：同一份骨架，配上不同的数据配比、分词器和后训练流程，最终表现可能差出一个档次[^transformer-arch]。
- 三个提问是选型入口而非结论本身；原文未给出各选项的具体阈值或量化判据，实际取舍需结合自身预算评估[^transformer-arch]。
- 不要以为「KV 头越少越好」：头太少会让不同语义子空间被迫共用同一组 KV，长文检索类任务最先退化，而且这种退化在短问答上往往看不出来[^attn-variants]。
- 不要忽略权重形状的对应关系：GQA 模型不能按 MHA 的方式加载，头数不匹配、权重形状也对不上；换推理框架时必须确认它读得懂配置里的 KV 头数[^attn-variants]。
- 不要把「KV cache 省了」直接等同于「上下文可以无限拉长」：省显存只是必要条件，位置外推能力、训练长度、有效检索能力是另外几件事[^attn-variants]。
- 不要不做端到端测量：论文里的带宽收益常被 kernel 实现细节和实际 batch 形状吃掉，务必在自己的服务链路上压测[^attn-variants]。
- 选 MLA 时注意工程代价：它需要把 K 拆成一小段携带 RoPE 的分量与一段不带位置信息的压缩分量（解耦 RoPE），且上投影矩阵的吸收要求推理框架专门支持，不支持的实现里额外矩阵乘会抵消省下的带宽收益[^attn-variants]。

[^transformer-arch]: 01-arch-transformer.md，「实践建议」「常见误区」「自注意力」「残差流与归一化位置」「现代 LLM 相对 2017 版的四处改动」各节。
[^attn-variants]: 02-arch-attention-variants.md，「标准多头注意力（MHA）的 KV 开销」「MQA」「GQA」「MLA」「选型权衡」「常见误区」各节。
