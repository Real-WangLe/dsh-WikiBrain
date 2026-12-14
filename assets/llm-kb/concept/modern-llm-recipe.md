---
type: Concept
title: 现代 LLM 相对 2017 版的四处改动
description: LayerNorm 换 RMSNorm、正弦绝对位置编码换 RoPE、ReLU 前馈换 SwiGLU、多头注意力换 GQA，四点合起来即常说的「Llama 式」解码器配方；本页补充 RMSNorm 与门控激活的取舍入口。
tags:
  - Transformer
  - 架构
  - LLM
  - 归一化
  - 位置编码
  - 注意力
  - KV cache
  - 长上下文
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:32:16+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:46:03+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:51:51+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:44:14+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:11+08:00
  - by: human:reviewer
    at: 2026-12-14T13:57:09+08:00
x-wiki-brain-content-hash: sha256:406faf2341ef6c6060b84f3ac1102314a2149c5323a4bf7cbda0d37a061d6e0a
sources:
  - id: arch-norm-activation
    resource: /raw/06-arch-normalization-activation.md
    title: 06-arch-normalization-activation.md
  - id: arch-position-encoding
    resource: /raw/05-arch-position-encoding.md
    title: 05-arch-position-encoding.md
  - id: attn-variants
    resource: /raw/02-arch-attention-variants.md
    title: 02-arch-attention-variants.md
  - id: transformer-arch
    resource: /raw/01-arch-transformer.md
    title: 01-arch-transformer.md
---

# 现代 LLM 相对 2017 版的四处改动

2017 年 Transformer 的自注意力、因果掩码、残差流加归一化骨架今天仍在沿用，但其中若干部件已换成更适合大规模训练与推理的版本。这些替换集中在四处，合起来就是常说的「Llama 式」解码器配方[^transformer-arch]。

# 现象

对照 2017 年原始结构，现代解码器在四个位置上有稳定差异[^transformer-arch]：

1. **归一化**：LayerNorm 换成 RMSNorm，去掉均值中心化，只做均方根缩放。
2. **位置编码**：正弦绝对编码换成旋转位置编码（RoPE），以旋转形式把位置信息注入 query/key。
3. **前馈网络**：线性-ReLU-线性换成门控结构 SwiGLU。
4. **注意力**：多头注意力（MHA）换成分组查询注意力（GQA），多个 query 头共享一组 key/value 头。

骨架本身没有变：仍是 [自注意力](../concept/self-attention.md) 完成全局交互、[因果掩码](../concept/causal-decoder.md) 保证位置 i 只能看到不超过 i 的位置、[残差流](../concept/residual-stream-normalization.md) 作为各层共享的信息通道，且归一化位置默认取 Pre-LN[^transformer-arch]。

第 4 条的具体形态是：把 n_h 个 query 头分成 G 组，每组共享一组 KV，即 n_kv = G；G = n_h 时退化为 MHA，G = 1 时退化为 MQA，常见取值是 n_h 的四分之一到八分之一[^attn-variants]。

第 2 条之所以要换，是因为注意力本身对顺序不敏感：把输入序列打乱，每个位置的输出只跟着自己的 query 走，模型无法区分「猫追狗」和「狗追猫」，位置编码就是把顺序信息注入注意力计算的那个部件[^arch-position-encoding]。RoPE 不改变 q/k 的数值范围，而是把每对维度看作二维平面上的向量，按位置乘以旋转矩阵，即 q_m = R(mθ)·q、k_n = R(nθ)·k，两者内积只依赖夹角差 (m−n)θ；位置信息以相对相位进入注意力分数，不增加参数量，θ 是一组不同频率，形成多尺度表示[^arch-position-encoding]。

# 可能原因

四处改动各自对应明确的工程动机[^transformer-arch]：

- **RMSNorm**：计算更省而效果相当，省掉均值中心化这一步，收益在层数多、训练规模大时被放大。
- **RoPE**：以旋转形式注入位置信息，天然表达相对位置，不必像正弦绝对编码那样依赖外推技巧。
- **SwiGLU**：门控结构在同等参数量下效果更好。
- **GQA**：多个 query 头共享一组 key/value 头，显著压缩 KV cache，直接缓解推理侧显存与带宽压力。

归一化放在哪里同样关键。LayerNorm 对单个 token 的隐向量做标准化：减均值、除标准差，再乘可学习缩放、加偏置；Post-LN 把归一化放在残差相加之后，即 x = Norm(x + Sublayer(x))，深层堆叠时梯度容易剧烈变化，训练早期尤其脆弱，通常依赖学习率预热和谨慎初始化；Pre-LN 把归一化放在子层之前，即 x = x + Sublayer(Norm(x))，残差路径上没有归一化，形成一条干净的梯度通道，深层训练稳定得多，几乎成了现代解码器的默认，代价是输出端数值随层数累积放大，因此通常在最后一层之后再加一次归一化[^arch-norm-activation]。归一化不只是数值稳定技巧，它决定可训练深度，进而影响容量[^arch-norm-activation]。

RMSNorm 只做均方根缩放，不减均值、不加偏置，因此比 LayerNorm 少一次均值中心化，深层大模型里这一步的节省会被放大；具体实现与取舍见 [RMSNorm](../concept/rmsnorm.md)[^arch-norm-activation]。前馈侧的门控结构见 [门控激活与 SwiGLU](../concept/gated-activations-swiglu.md)，它替代的是原始 Transformer 的 ReLU 前馈[^transformer-arch]。

GQA 的收益可以直接量化：MHA 每层每 token 的 KV 缓存量约为 2 × n_h × d_head × 字节数；取 32 层、32 头、每头 128 维、FP16 时，单层单 token 约 16 KiB，整模型每 token 约 512 KiB，三万多 token 的上下文单条请求的 KV cache 就到十几 GiB 量级[^attn-variants]。解码阶段算术强度很低，时间主要花在把 KV 从显存搬到片上，因此减少 KV 读写量往往比减少浮点运算数更能提升吞吐[^attn-variants]。GQA 还能从已训练好的 MHA 检查点继续训练得到：把同组 KV 头做平均池化作为初始化，再用少量 token 继续训练，成本远低于从头训练[^attn-variants]。更激进的压缩有 MQA（K/V 头数压到 1，KV cache 降到约 1/n_h，代价是表达能力下降、训练更易不稳定）与 MLA（把每层 K/V 联合投影到低维潜在向量，缓存只存该潜向量与一小段携带 RoPE 的 key 分量，代价是需要推理框架专门支持上投影吸收）[^attn-variants]。

RoPE 这一侧的动机落在长上下文上：RoPE 的频率基底（base，常见取 10000）决定「多远算远」；训练长度固定时，超出训练长度的位置会落到模型没见过的相位区间，注意力分数失真，长文表现断崖式下降[^arch-position-encoding]。常见扩展手段有三类：位置插值（PI）把超长位置按比例压缩回训练范围内，等价于降低旋转速度，需要少量继续训练来适配；NTK-aware 缩放按频率分层调整，高频维度基本不缩、保留原分辨率，低频维度按比例内插压缩；YaRN 在 NTK 思路基础上分段处理不同频率，并对注意力 logits 做温度修正，通常配合少量长文数据继续训练。这些方法都属于「训练后再扩展」，能让模型在更长输入上不至于崩掉，但不等于获得了等量的有效能力[^arch-position-encoding]。位置编码只影响 q·k 这一步，不影响 value 的聚合方式，因此它与 KV cache 正交；缓存里存的是已经乘过旋转的 k，位置信息已经烧进数值里，这意味着「同一个 token 在不同位置必须重新计算 k」——前缀位置固定时缓存可复用，一旦插入或移动位置，缓存就失效[^arch-position-encoding]。

需要区分「骨架」与「配方」：骨架决定模型能做什么，配方决定在大规模训练与推理下是否划算[^transformer-arch]。

# 排查入口

判断某个模型为什么这样设计时，从这几页入手：

- 归一化替换的细节与取舍见 [RMSNorm](../concept/rmsnorm.md)。
- 门控前馈的结构与参数量配比见 [门控激活与 SwiGLU](../concept/gated-activations-swiglu.md)。
- 归一化位置与残差流的取舍见 [残差流与归一化位置](../concept/residual-stream-normalization.md)，Pre-LN 与 Post-LN 的差别能解释早期模型为何讲究预热步数。
- 注意力变体之间的 KV 成本与选型权衡（MHA / MQA / GQA / MLA）见 [注意力变体：MHA / MQA / GQA / MLA](../concept/attention-variants.md)。
- 位置编码本身的原理、频率设计与外推手段见 [位置编码：从正弦编码到 RoPE / YaRN](../concept/position-encoding.md)。
- 把上下文真正拉长需要哪些配套（训练长度、数据、评估）见 [长上下文扩展](../concept/long-context-extension.md)。
- 选型层面的三个问题（长上下文还是低延迟、训练为主还是推理为主、团队能维护多复杂的 kernel）见 [架构选型三问](../procedure/architecture-selection-questions.md)。
- 归一化与激活的原始资料脉络见 [归一化与激活：LayerNorm、RMSNorm、SwiGLU](../source/arch-normalization-activation.md)，Transformer 整体脉络见 [Transformer 架构：从自注意力到现代 LLM](../source/transformer-arch-2017-to-llm.md)。

注意不要把参数量等同于能力：参数量只决定容量上限，实际水平还取决于数据质量与规模、训练 token 数、后训练配方、上下文长度和推理时计算[^transformer-arch]。同样，也不要把「KV cache 省了」直接等同于「上下文可以无限拉长」——省显存只是必要条件，位置外推能力、训练长度、有效检索能力是另外几件事[^attn-variants]。位置编码这一侧最常见的坑是把「外推不崩」当成「有效长上下文」，评估必须用检索类任务，不能只看困惑度；换 RoPE base 或缩放方式都需要继续训练适配，直接改配置只会让模型失效[^arch-position-encoding]。

[^arch-norm-activation]: 06-arch-normalization-activation.md，「Post-LN 与 Pre-LN」「RMSNorm：去掉均值中心化」「常见误区」等节。
[^transformer-arch]: 01-arch-transformer.md，「现代 LLM 相对 2017 版的四处改动」「常见误区」「实践建议」三节。
[^attn-variants]: 02-arch-attention-variants.md，「标准多头注意力（MHA）的 KV 开销」「MQA：全部 query 头共享一组 KV」「GQA：分组共享的折中」「MLA：低秩压缩 KV」「常见误区」等节。
[^arch-position-encoding]: 05-arch-position-encoding.md，「绝对位置编码」「相对位置与 RoPE 的直觉」「频率设计与长上下文外推」「与注意力分数的关系」「常见坑」等节。
