---
type: Concept
title: 门控激活与 SwiGLU/GeGLU
description: 门控线性单元用一路内容、一路门逐元素相乘；act 为 SiLU 即 SwiGLU、为 GELU 即 GeGLU，门控版多一块矩阵，常把隐藏维度缩到 ReLU 版的约 2/3（约 8/3 × d）以对齐参数量。
tags:
  - 激活函数
  - SwiGLU
  - GeGLU
  - 前馈网络
  - 参数量对齐
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:44:14+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:02+08:00
x-wiki-brain-content-hash: sha256:c07960ef6e99a20839ee40fc23d9cf5d3502da94afd3feac96a70188e2b9aea4
sources:
  - id: arch-norm-activation
    resource: /raw/06-arch-normalization-activation.md
    title: 06-arch-normalization-activation.md
---

# 门控激活与 SwiGLU/GeGLU

## 现象

前馈网络（FFN）的基本形式是两层线性加一个非线性。经典配方是 ReLU（max(0, x)）；GELU 用高斯分布的累积分布近似「按概率保留」的平滑门，在 Transformer 里表现更好，但计算涉及 erf 或 tanh 近似，比 ReLU 略贵[^arch-norm-activation]。

门控线性单元（Gated Linear Unit, GLU）换掉了这一结构：一路做「内容」，另一路做「门」，逐元素相乘[^arch-norm-activation]：


FFN(x) = (act(x·W_gate) ⊙ (x·W_up)) · W_down


把 act 换成 SiLU（也叫 Swish）就是 SwiGLU，换成 GELU 就是 GeGLU[^arch-norm-activation]。因此「SwiGLU / GeGLU」并不是两个新算子，而是同一个门控结构在两种激活下的命名。

结构上的直接后果是矩阵数量：ReLU 版 FFN 有两块矩阵，门控版有三块，同等隐藏维度下参数更多；实践中会把隐藏维度缩到 ReLU 版（通常取 4d）的约 2/3，即约 8/3 × d，使总参数量与 ReLU 版大致对齐[^arch-norm-activation]。

## 可能原因

- **为什么值得多一块矩阵**：多数公开结果认为，在参数量对齐后 SwiGLU 的质量更好，这是它被广泛采用的原因[^arch-norm-activation]。
- **为什么要把隐藏维度缩小**：门控结构多一个矩阵，同样的 d_ff 下参数更多、每 token 计算更多；对齐参数后，它的计算量与质量大致同 ReLU 版可比[^arch-norm-activation]。
- **为什么它对整体参数分布影响大**：FFN 通常占稠密模型参数的三分之二左右，所以 FFN 的形状直接决定参数分布[^arch-norm-activation]。改激活函数实际上是在改参数预算的分配方式，这也是它和 [现代 LLM 配方](../concept/modern-llm-recipe.md) 绑在一起讨论的原因。
- **吞吐影响常被夸大**：激活函数对吞吐的影响在 GPU 上常被夸大，真正的瓶颈多在矩阵乘和显存带宽，而不是逐元素函数，除非用了很贵的精确 erf；工程上更该关注算子融合（把归一化、激活、残差写进一个 kernel）[^arch-norm-activation]。门控结构需要同时算两路再相乘，融合得不好会有额外开销[^arch-norm-activation]。

## 排查入口

1. **训练不稳定时先别怀疑激活**：应先查归一化位置、学习率预热、残差缩放，再怀疑激活函数[^arch-norm-activation]。归一化位置本身见 [残差流与归一化位置](../concept/residual-stream-normalization.md)。
2. **蒸馏或裁剪时检查三块矩阵**：门控结构的三块矩阵要一起处理，漏掉一块会直接破坏输出尺度[^arch-norm-activation]。
3. **横比激活函数必须对齐参数量与训练 token 数**，否则结论没有意义[^arch-norm-activation]。
4. **不要照搬大模型的 d_ff 比例到小模型**：参数量不同，最优的宽度比例也不同[^arch-norm-activation]。
5. **新模型的默认组合**：Pre-LN（或稳定性更好的变体）+ RMSNorm + SwiGLU，是当前被验证最多的组合[^arch-norm-activation]。

原始资料的完整覆盖范围见 [06-arch-normalization-activation.md](../source/arch-normalization-activation.md)。

[^arch-norm-activation]: 06-arch-normalization-activation.md，「从 ReLU 到门控激活」「与参数量、吞吐的关系」「实践建议」「常见误区」各节
