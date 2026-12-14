---
type: Concept
title: FlashAttention：分块、在线 softmax 与重计算
description: 用分块把 Q/K/V 放进片上高速缓存、以 online softmax 逐块累加、反向重算避免保存 n×n 分数矩阵，把注意力显存从平方级降到线性且不改变计算量；并补充三个版本「算法可行—调度合理—贴合硬件」的演进、与变长序列/GQA/分页缓存的配合、收益边界与 xFormers 等同类取舍。
tags:
  - 注意力机制
  - 长上下文
  - 显存优化
  - FlashAttention
  - IO瓶颈
  - 分块
  - 在线softmax
  - 重计算
  - 推理优化
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:02:00+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:00:15+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T13:55:58+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:27+08:00
x-wiki-brain-content-hash: sha256:5c9724d291c8ec7d6bf3445ae4bcaa513135a6df0d82d9afee79ed455b0baa43
sources:
  - id: flashattention-io-aware
    resource: /raw/83-entity-flashattention.md
    title: 83-entity-flashattention.md
  - id: arch-long-context
    resource: /raw/08-arch-long-context.md
    title: 08-arch-long-context.md
---

# FlashAttention：分块、在线 softmax 与重计算

FlashAttention 是一种 IO 感知的精确注意力实现：它不改变注意力的数学结果，而是改变「数据放在哪里、搬多少次」。它算出的结果与标准缩放点积注意力一致，只是把「怎么算、按什么顺序算、中间结果放在哪」重新设计了一遍，由研究者在大约 2022 年提出[^flashattention-io-aware]。理解它的关键是把「算力上算得动」「显存上装得下」「能力上真的用得上」三件事拆开——FlashAttention 只解决前两件的一部分[^arch-long-context]。

# 现象

- 标准注意力要显式构造 n×n 的分数矩阵 S，计算量随 n² 增长，S 的显存也随 n² 增长；序列从 8K 拉到 128K，n² 项涨 256 倍，显存直接爆掉[^arch-long-context]。
- 标准实现的具体动作是：构造 n×n 分数矩阵、写回显存、做 softmax、再读回来乘 V；这几步的显存访问量随序列长度平方增长，n 到几千以上时矩阵本身就能吃掉大量显存，训练不得不靠梯度检查点或切分序列来绕开[^flashattention-io-aware]。
- 真正的瓶颈往往不是浮点运算，而是显存带宽：注意力的每一步都要把大矩阵在 HBM 与片上 SRAM 之间搬来搬去，搬运时间远超计算时间；加速卡的算力增长远快于带宽，算子长期处在「等数据」的状态[^arch-long-context][^flashattention-io-aware]。
- 即使已经用了 FlashAttention，注意力仍需要片上暂存和部分中间结果，这部分工作区不会消失[^arch-long-context]。
- 因此「窗口 128K」这类宣传数字在实际服务里常被显存卡住，而不是被注意力算法本身卡住[^arch-long-context]。

# 可能原因

**原因一：显式物化 n×n 分数矩阵。** 标准注意力把整张 S 写回 HBM，显存占用与序列长度的平方成正比，长序列下这一项直接压垮显存[^arch-long-context]。

**原因二：IO 瓶颈而非算力瓶颈。** GPU 的算力增长快于带宽增长，注意力的优化目标不是少做乘加，而是少读写——把大矩阵在 HBM 与片上 SRAM 之间搬运的次数降下来[^arch-long-context]。

**FlashAttention 的应对：分块 + 在线 softmax + 反向重计算。**

- 分块：把 Q、K、V 切成能放进片上 SRAM 的小块，外层循环遍历 Q 块，内层遍历 K/V 块，逐块累加输出[^arch-long-context]。
- 在线 softmax：softmax 需要全局最大值与归一化因子，无法一次算完，于是维护运行最大值与运行和，边算边修正已有结果[^arch-long-context]。
- 不物化 S：全程不把 n×n 的 S 写回 HBM，显存从 O(n²) 降到 O(n)[^arch-long-context]。
- 反向重计算：反向传播时不保存 S，而是用保存的统计量重新计算，用计算换显存[^arch-long-context]。

分块循环的骨架如下，n×n 矩阵从不落到显存，只是循环里的一个临时块[^flashattention-io-aware]：


for 每个 K/V 分块 j:
    S = Q_blk · K_jᵀ              # 只在片上
    m_new = max(m, rowmax(S))
    P = exp(S - m_new)
    l = l · exp(m - m_new) + rowsum(P)
    O = O · exp(m - m_new) + P · V_j
O = O / l


关键工具是 online softmax：把 softmax 拆成「运行最大值」「运行指数和」「运行加权和」三个可增量更新的量，每来一个新块就重标定一次，因此不需要看到整行就能得到正确结果[^flashattention-io-aware]。显存于是从平方级降到线性级，显存读写次数大幅减少；分块后的运算仍是稠密矩阵乘，硬件利用率反而更高[^flashattention-io-aware]。

反向重算这条取舍成立的前提是「算力相对带宽更便宜」——在现代加速卡上通常成立，但序列很短、算力已经打满时，重算就成了净开销[^flashattention-io-aware]。

结果是同样的注意力数学、显存大幅下降、速度提升，且是精确计算而非近似[^arch-long-context]。

**三个版本各自往哪走。** 第一版确立分块与重算的基本框架，把注意力的显存占用降到线性，并靠减少显存访问拿到明显加速；第二版主要改工作划分，调整线程块之间的任务分配、减少非矩阵乘的浮点操作、在序列维度上增加并行度，让硬件占用率更满；第三版针对新一代硬件的特性做深度适配，用异步的矩阵乘指令、异步拷贝与生产者消费者式的线程分工，把 softmax 与矩阵乘的计算重叠起来，并向低精度格式延伸。三版的方向依次是「算法可行」「调度合理」「贴合硬件」[^flashattention-io-aware]。

**生态位置与典型用法。** 主流训练框架与推理引擎大多已把它作为默认注意力后端，通常以编译好的扩展形式提供，按加速卡架构选择对应 kernel。工程上常见的三件事：一是变长序列，用累积长度数组把多条短序列打包成一次调用，避免补齐浪费；二是与分组查询注意力配合，多个查询头共享键值头时不需要复制键值；三是与分页缓存配合，由推理引擎把不连续的缓存块拼成逻辑连续的视图，再交给注意力 kernel。它替换的是注意力的实现层，不改动模型结构，因此迁移成本主要在编译与接口适配[^flashattention-io-aware]。

**边界与代价。** 收益最大的场景是长序列、训练与预填充阶段、以及较新的 NVIDIA 或 AMD 加速卡；老架构、极短序列、或已经被其他瓶颈卡住的负载，提升有限。限制也很实际：多数实现只支持半精度格式，对头维度有上限，特殊掩码（滑动窗口、注意力汇点、块稀疏）往往要单独的 kernel 变体；从源码编译耗时长，且与编译器、驱动版本强耦合，升级环境时容易成为最先坏掉的一环[^flashattention-io-aware]。

**同类取舍。** xFormers 的内存高效注意力走的是另一条路——它不追求逐位等价的重算，而是用近似或分块计算降低显存，接口更宽松、覆盖的掩码形态更多；线性注意力与稀疏注意力则直接改动数学形式，用效果换复杂度。判断标准很朴素：需要严格等价的注意力、序列又长，选 FlashAttention 一类；需要奇特掩码或非标准结构，选更通用的库；能接受近似且序列极长，才考虑改变数学形式的方案[^flashattention-io-aware]。

**它不解决的问题。** FlashAttention 没有改变 O(n²) 的计算量本身——序列再长，算力仍按平方增长[^arch-long-context]。它也不改变长上下文推理的显存构成：解码阶段的最大项通常是随序列长度与并发线性增长的 KV cache，而不是注意力分数矩阵[^arch-long-context]。至于模型在长文上「记不记得住」，属于位置外推与有效上下文长度的问题，与 FlashAttention 无关[^arch-long-context]。

# 排查入口

1. 先分清三层：算力上算得动、显存上装得下、能力上真的用得上；窗口数字只描述第二层的一部分[^arch-long-context]。
2. 若长序列 OOM，先核算显存构成（KV cache、激活与中间张量、注意力工作区、权重与框架开销），确认瓶颈是否真在注意力分数矩阵，参见 [KV Cache](../concept/kv-cache.md) 与 [长上下文服务的显存构成](../concept/long-context-serving-memory.md)。
3. 若关注注意力本身的数学与复杂度来源，参见 [自注意力](../concept/self-attention.md)。
4. 若在决定是否引入、或升级环境后注意力 kernel 报错，按 [FlashAttention 引入评估清单](../procedure/flash-attention-adoption-checklist.md) 逐项核对精度格式、头维度上限、掩码形态与编译/驱动版本耦合[^flashattention-io-aware]。
5. 若问题出在解码阶段的缓存组织（不连续缓存块拼成逻辑连续视图），参见 [分页注意力](../concept/paged-attention.md)[^flashattention-io-aware]。
6. 若在比较线性注意力、稀疏注意力、xFormers 等替代路线，参见 [注意力变体](../concept/attention-variants.md)[^flashattention-io-aware]。
7. 若关注「窗口大 ≠ 记得住」、位置外推与有效长度的测量，参见资料页 [长上下文：FlashAttention、分块与位置外推](../source/flash-attention-long-context.md)。
8. 本页新增内容的原始出处见资料页 [FlashAttention：IO 感知的精确注意力](../source/flashattention-io-aware.md)。

[^arch-long-context]: 08-arch-long-context.md，《长上下文：FlashAttention、分块与位置外推》——「复杂度与 IO 瓶颈」「FlashAttention 的分块与重计算」「长上下文的显存构成」「常见误解：窗口大 ≠ 记得住」各节。

[^flashattention-io-aware]: 83-entity-flashattention.md，《FlashAttention：IO 感知的精确注意力》——「瓶颈在搬数而不是算数」「分块与 online softmax」「反向传播用重算替代存储」「三个版本各自往哪走」「典型用法与生态位置」「边界、代价与同类取舍」各节。
