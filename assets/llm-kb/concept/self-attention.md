---
type: Concept
title: 自注意力（Self-Attention）
description: 用 Q/K/V 三组投影与 softmax(Q·Kᵀ/√d_k) 相似度矩阵让序列任意两位置直接交互，可整条序列并行计算，代价是计算量随序列长度二次增长；并补充标准实现显式构造 n×n 分数矩阵写回显存再读回，使瓶颈落在显存读写而非浮点运算。
tags:
  - Transformer
  - 自注意力
  - 架构原理
  - 长上下文
  - 注意力变体
  - KV缓存
  - IO感知
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:32:16+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:46:03+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:00:15+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:16+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:51+08:00
x-wiki-brain-content-hash: sha256:56e799602cfbb05be7687e8196717844ef7d11e01162cc42c4314cc0e8631bbc
sources:
  - id: flashattention-io-aware
    resource: /raw/83-entity-flashattention.md
    title: 83-entity-flashattention.md
  - id: attn-variants
    resource: /raw/02-arch-attention-variants.md
    title: 02-arch-attention-variants.md
  - id: transformer-arch
    resource: /raw/01-arch-transformer.md
    title: 01-arch-transformer.md
---

# 自注意力（Self-Attention）

## 现象

单头自注意力由三组线性投影加一次相似度归一化构成，可写成三行[^transformer-arch]：


Q = X·W_Q,  K = X·W_K,  V = X·W_V
S = softmax(Q·Kᵀ / sqrt(d_k))      # 形状 [n, n]
Y = S·V


其中 X 是长度为 n 的输入表示，核心是 S 这个 n×n 矩阵：每个位置对所有位置算一次相似度，再按相似度加权求和 value[^transformer-arch]。

由此可观察到两个直接后果：

- **全局交互、无跨时间步依赖**：与循环网络逐 token 递推不同，这里没有跨时间步的依赖，整条序列能放进一个矩阵乘法里并行算完，这是 Transformer 能在 GPU 上高效训练的根本原因[^transformer-arch]。
- **计算量随序列长度二次增长**：S 是 n×n 矩阵，序列变长时开销按平方上升，这一条在长上下文场景会成为主要瓶颈[^transformer-arch]。

第三个后果出现在推理阶段：解码是逐 token 生成的，生成第 t 个 token 时要读入全部历史 K/V，因此每层每 token 的缓存量约为 2 × n_h × d_head × 字节数[^attn-variants]。取 32 层、32 头、每头 128 维、FP16 估算，单层单 token 约 16 KiB，整模型每 token 约 512 KiB；三万多 token 的上下文，单条请求的 KV cache 就到十几 GiB 量级[^attn-variants]。更关键的是解码阶段算术强度很低，每读一个权重或缓存元素只做很少的乘加，时间主要花在把 KV 从显存搬到片上，因此减少 KV 的读写量往往比减少浮点运算数更能提升吞吐[^attn-variants]。这部分成本单独成页，见 [KV 缓存（KV Cache）](../concept/kv-cache.md)。

还有一层后果不在数学形式里，而在实现方式里：标准实现要显式构造 n×n 的分数矩阵，写回显存，再做 softmax，再读回来乘 V；这几步的显存访问量随序列长度平方增长，而加速卡的算力增长远快于带宽，于是算子长期处在「等数据」的状态[^flashattention-io-aware]。n 到几千以上时，这个矩阵本身就能吃掉大量显存，训练不得不靠梯度检查点或切分序列来绕开[^flashattention-io-aware]。也就是说，长序列下真正的瓶颈往往落在显存读写而不是浮点运算上，针对这一点的实现层方案见 [FlashAttention（IO 感知的精确注意力）](../concept/flash-attention.md)。

## 可能原因

自注意力之所以取代循环结构，是因为它让序列中任意两个位置直接交互，而不必经过逐步传递[^transformer-arch]。这一设计动机在不同使用方式下派生出两种注意力形态：

- **双向注意力**：编码器使用，每个位置能看到整句[^transformer-arch]。
- **因果注意力**：解码器使用，位置 i 只能看到不超过 i 的位置，实现方式是在 softmax 之前把上三角的分数置为负无穷[^transformer-arch]。详见 [因果解码器（Causal Decoder）](../concept/causal-decoder.md)。

今天的 LLM 绝大多数是纯解码器：训练时对整段文本做一次前向，用「预测下一个 token」的损失同时监督所有位置，因此长度为 n 的序列能提供 n 个训练信号，样本效率很高[^transformer-arch]。

在工程取舍上，注意力头部的组织方式也在演进：从多头（MHA）换成分组查询注意力（Grouped-Query Attention, GQA），多个 query 头共享一组 key/value 头，显著压缩 KV cache[^transformer-arch]。这类改动与归一化、位置编码、前馈结构的替换一起，构成常说的「Llama 式」解码器配方，见 [现代 LLM 配方](../concept/modern-llm-recipe.md)。

围绕 KV 成本的取舍进一步分化出四种注意力变体，它们改变的是 key/value 头的数量与组织方式，本质是在「表达质量」与「每 token 的访存量」之间做权衡[^attn-variants]：

- **MHA**：n_h 个独立头，每个头有自己的 Q/K/V 投影，质量作为基准，实现最简单[^attn-variants]。
- **MQA**：把 K/V 头数压到 1，所有 query 头共用同一组，KV cache 直接降到约 1/n_h，解码吞吐可提升数倍；代价是表达能力下降、质量通常有可感知的损失，训练也更易不稳定[^attn-variants]。
- **GQA**：把 n_h 个 query 头分成 G 组、每组共享一组 KV，即 n_kv = G；G = n_h 时退化为 MHA，G = 1 时退化为 MQA，常见取值是 n_h 的四分之一到八分之一[^attn-variants]。它还能从已训练好的 MHA 检查点继续训练得到：把同组 KV 头做平均池化作为初始化，再用少量 token 继续训练，成本远低于从头训练[^attn-variants]。
- **MLA**：不减头数，而把每层 K/V 联合投影到一个低维潜在向量 c，缓存里只存该潜向量与一小段携带位置信息的 key 分量，推理时再上投影还原；难点是 RoPE 会作用在 K 上，需要把 K 拆成携带 RoPE 的分量与不带位置信息的压缩分量（解耦 RoPE）[^attn-variants]。

四种变体的对照表与选型经验见 [注意力变体（MHA / MQA / GQA / MLA）](../concept/attention-variants.md)。

## 排查入口

判断某个模型为何这样设计时，可从以下入口进入：

1. **看注意力的可见范围**：是双向还是因果，决定了模型属于编码器路线还是解码器路线，入口见 [因果解码器（Causal Decoder）](../concept/causal-decoder.md)[^transformer-arch]。
2. **看注意力之外的部件替换**：归一化位置与类型、位置编码形式、前馈结构、注意力头共享方式，入口见 [现代 LLM 配方](../concept/modern-llm-recipe.md)[^transformer-arch]。
3. **看 KV 头数与组织方式**：n_kv 取 n_h、1、n_h 的四分之一到八分之一，还是改用潜在向量，直接决定长上下文与高并发的成本曲线，入口见 [注意力变体（MHA / MQA / GQA / MLA）](../concept/attention-variants.md)[^attn-variants]。
4. **看瓶颈落在数学形式还是实现层**：FlashAttention 一类方案算出的结果与标准缩放点积注意力一致，只是把「怎么算、按什么顺序算、中间结果放在哪」重新设计了一遍，替换的是注意力的实现层，不改动模型结构，因此迁移成本主要在编译与接口适配[^flashattention-io-aware]。入口见 [FlashAttention（IO 感知的精确注意力）](../concept/flash-attention.md)。
5. **回到原始骨架**：自注意力在 2017 年序列到序列结构中的位置与上下文，见 [Transformer 架构：从自注意力到现代 LLM](../source/transformer-arch-2017-to-llm.md)[^transformer-arch]。

做架构层面的判断时，原文建议先问三个问题：目标场景是长上下文还是低延迟；算力预算是训练为主还是推理为主；团队能维护多复杂的 kernel[^transformer-arch]。

换推理框架时还要核对权重形状的对应关系：GQA 模型不能按 MHA 的方式加载，头数不匹配、权重形状也对不上，必须确认框架读得懂配置里的 KV 头数[^attn-variants]。另外两点常见误判值得先排除：一是以为「KV 头越少越好」，头太少会让不同语义子空间被迫共用同一组 KV，长文检索类任务最先退化，且这种退化在短问答上往往看不出来；二是把「KV cache 省了」直接等同于「上下文可以无限拉长」，省显存只是必要条件，位置外推能力、训练长度、有效检索能力是另外几件事[^attn-variants]。

引入实现层优化时同样要先判断收益边界：收益最大的场景是长序列、训练与预填充阶段、以及较新的 NVIDIA 或 AMD 加速卡；老架构、极短序列、或已经被其他瓶颈卡住的负载，提升有限[^flashattention-io-aware]。限制也很实际：多数实现只支持半精度格式，对头维度有上限，特殊掩码（滑动窗口、注意力汇点、块稀疏）往往要单独的 kernel 变体；从源码编译耗时长，且与编译器、驱动版本强耦合，升级环境时容易成为最先坏掉的一环[^flashattention-io-aware]。

[^transformer-arch]: 01-arch-transformer.md，「自注意力：一次矩阵乘法完成全局交互」「编码器、解码器与因果掩码」「现代 LLM 相对 2017 版的四处改动」「实践建议」各节。
[^attn-variants]: 02-arch-attention-variants.md，「标准多头注意力（MHA）的 KV 开销」「MQA：全部 query 头共享一组 KV」「GQA：分组共享的折中」「MLA：低秩压缩 KV」「选型权衡」「常见误区」各节。
[^flashattention-io-aware]: 83-entity-flashattention.md，「瓶颈在搬数而不是算数」「典型用法与生态位置」「边界、代价与同类取舍」各节。
