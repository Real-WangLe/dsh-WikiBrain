---
type: Concept
title: 位置编码：绝对编码、相对偏置与 RoPE
description: 注意力本身对顺序不敏感，位置编码把顺序信息注入注意力计算；绝对编码给「第几个位置」，相对编码与 RoPE 直接表达相对距离，RoPE 用旋转矩阵使内积只依赖夹角差。
tags:
  - 位置编码
  - RoPE
  - 长上下文
  - 注意力机制
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:51:51+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:13+08:00
x-wiki-brain-content-hash: sha256:f45ba2f2927be5e704672e7fb273c7d2f64d9c2b26a7fe2162b56cce8d18785e
sources:
  - id: arch-position-encoding
    resource: /raw/05-arch-position-encoding.md
    title: 05-arch-position-encoding.md
---

# 位置编码：绝对编码、相对偏置与 RoPE

## 现象

注意力本身对顺序不敏感：把输入序列打乱，每个位置的输出只跟着自己的 query 走，模型无法区分「猫追狗」和「狗追猫」[^arch-position-encoding]。位置编码的作用就是把顺序信息注入注意力计算，它看起来是个小部件，却直接决定模型能处理多长的上下文、外推能力有多强，是长上下文能力的关键底层设计[^arch-position-encoding]。

位置编码出问题时的典型表现：

- 训练长度固定时，超出训练长度的位置会落到模型没见过的相位区间，注意力分数失真，长文表现断崖式下降[^arch-position-encoding]。
- 模型在 128K 输入上不报错、困惑度也还行，但在中段检索一个事实可能完全失败——「外推不崩」不等于「有效长上下文」[^arch-position-encoding]。
- 换框架时若没读到配置里的 RoPE 缩放参数，位置就会算错，表现为「模型突然变笨」[^arch-position-encoding]。

## 可能原因

### 绝对位置编码

最直接的做法是给每个位置一个向量，加到 token 表示上。原始 Transformer 用正弦函数生成：不同维度对应不同频率的正弦/余弦，位置 p 的编码由频率组决定，编码不依赖序列长度，理论上可以算到任意位置[^arch-position-encoding]。另一种做法是把位置当作可学习参数（learned absolute），实现简单，但超出训练长度就完全没有定义[^arch-position-encoding]。

绝对编码的共同问题是：它给的是「我在第几个位置」的绝对信息，而语言里真正重要的是相对关系（谁在谁前面几个词），模型必须自己从绝对位置中学出相对关系，效率不高[^arch-position-encoding]。

### 相对位置编码

相对位置编码直接把「i 与 j 的距离」写进注意力分数，例如给分数加一个随距离衰减的偏置。这类方法（如 T5 的相对偏置、ALiBi 的线性衰减）实现简单、外推性较好，但表达形式受限[^arch-position-encoding]。

### RoPE：用旋转表达相对距离

旋转位置编码（Rotary Position Embedding, RoPE）不改变 q/k 的数值范围，而是把每对维度看作二维平面上的向量，按位置乘以一个旋转矩阵[^arch-position-encoding]：


q_m = R(mθ) · q,   k_n = R(nθ) · k
q_m · k_n = f(q, k, m - n)


两个向量各自旋转后做内积，结果只依赖夹角差 (m−n)θ，也就是相对距离；位置信息以「相对相位」的形式自然进入注意力分数，既不需要额外的偏置项，也不增加参数量。θ 是一组不同频率，低维转得快、高维转得慢，形成类似多尺度的表示[^arch-position-encoding]。

### 频率基底与长上下文外推

RoPE 的频率基底（base，常见取 10000）决定了「多远算远」[^arch-position-encoding]。常见的扩展手段有三类[^arch-position-encoding]：

- 位置插值（Position Interpolation, PI）：把超长位置按比例压缩回训练范围内，等价于降低旋转速度，需要少量继续训练来适配。
- NTK-aware 缩放：按频率分层调整——高频（短波长）维度基本不缩、保留原分辨率，低频（长波长）维度按比例内插压缩，既把超长位置拉回训练分布，又避免破坏高频承载的局部信息。
- YaRN：在 NTK 思路基础上分段处理不同频率，并对注意力 logits 做温度修正，以补偿长度增加后注意力分布变平的问题，通常配合少量长文数据继续训练。

这些方法都属于「训练后再扩展」，能让模型在更长输入上不至于崩掉，但不等于获得了等量的有效能力[^arch-position-encoding]。

### 与注意力、KV cache 的关系

位置编码只影响 q·k 这一步，不影响 value 的聚合方式，因此它和 [KV cache](../concept/kv-cache.md) 是正交的：缓存里存的是已经乘过旋转的 k，位置信息已经烧进数值里，这也意味着「同一个 token 在不同位置必须重新计算 k」——前缀位置固定时缓存可复用，一旦插入或移动位置，缓存就失效[^arch-position-encoding]。

## 排查入口

1. 先确认位置编码类型与频率基底：是正弦绝对编码、learned absolute、相对偏置（T5 / ALiBi）还是 RoPE；RoPE 的 base 常见取 10000[^arch-position-encoding]。
2. 核对训练长度与推理长度是否匹配：用 8K 训练的模型硬拉到 128K，即使做了插值，效果通常也远不如在长文上继续训练过的模型[^arch-position-encoding]。
3. 检查 RoPE 缩放参数是否被当前框架读到——换框架时漏读配置会直接算错位置[^arch-position-encoding]。
4. 评估一律以任务指标为准，用检索类任务（needle-in-a-haystack 及其变体）而不是只看困惑度[^arch-position-encoding]。
5. 不要直接改配置换 RoPE base 或缩放方式：换 base 或缩放方式都需要继续训练适配，直接改只会让模型失效[^arch-position-encoding]。

选型时先明确目标上下文长度与训练预算：若只是把已有模型稍微延长（比如从 8K 到 32K），PI 或 NTK 缩放加少量继续训练是成本最低的路径；若要稳定支持很长上下文，需要在预训练阶段就采用较长序列，并在后训练加入长文数据[^arch-position-encoding]。

相关页面：[自注意力机制](../concept/self-attention.md)、[KV cache](../concept/kv-cache.md)、[长上下文扩展](../concept/long-context-extension.md)、[现代 LLM 配方](../concept/modern-llm-recipe.md)、[位置编码：从正弦编码到 RoPE / YaRN](../source/position-encoding.md)。

[^arch-position-encoding]: 05-arch-position-encoding.md《位置编码：从正弦编码到 RoPE / YaRN》，「绝对位置编码」「相对位置与 RoPE 的直觉」「频率设计与长上下文外推」「与注意力分数的关系」「常见坑」「实践建议」各节。
