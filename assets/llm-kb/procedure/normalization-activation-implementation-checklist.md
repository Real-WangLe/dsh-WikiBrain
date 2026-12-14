---
type: Procedure
title: 归一化与激活落地检查清单：默认组合、稳定性排查与参数对齐
description: 从默认 Pre-LN（或更稳定变体）+ RMSNorm + SwiGLU 起步，训练不稳时按归一化位置、预热、残差缩放排查，并在蒸馏/裁剪与激活对比时对齐参数量与训练 token 数。
tags:
  - 归一化
  - 激活函数
  - 训练稳定性
  - 参数对齐
  - 排障
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:44:14+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:33+08:00
x-wiki-brain-content-hash: sha256:8833692aca68e436fd9517e384f8e72cb35831d759affc0c73d7305bd23cf49c
sources:
  - id: arch-norm-activation
    resource: /raw/06-arch-normalization-activation.md
    title: 06-arch-normalization-activation.md
---

# 归一化与激活落地检查清单：默认组合、稳定性排查与参数对齐

## 适用条件

本清单适用于以下场景：确定新模型的归一化与激活配置；训练不稳定，怀疑与归一化位置或残差缩放有关；或者把已有模型用于蒸馏、裁剪、激活函数替换实验。归一化决定信号在深层网络里如何被缩放，激活函数决定前馈层的非线性形状，这两处共同影响深层网络能否训练起来、每个 token 要花多少计算，以及同样参数量下模型能学到多少[^arch-norm-activation]。

背景概念可先看 [残差流上的归一化](../concept/residual-stream-normalization.md)、[RMSNorm](../concept/rmsnorm.md)、[门控激活 SwiGLU](../concept/gated-activations-swiglu.md) 与 [现代 LLM 配方](../concept/modern-llm-recipe.md)，原文摘要见 [归一化与激活原始资料](../source/arch-normalization-activation.md)。

## 步骤

1. 新模型先把默认组合定下来：Pre-LN（或稳定性更好的变体）+ RMSNorm + SwiGLU。这是当前被验证最多的组合，不要一开始就从非常规配置出发[^arch-norm-activation]。
2. 核对归一化所在位置。Post-LN 把归一化放在残差相加之后，即 `x = Norm(x + Sublayer(x))`，每层输出被重新标准化，深层堆叠时梯度容易剧烈变化，训练早期尤其脆弱，通常依赖学习率预热与谨慎初始化，层数一多就难训练；Pre-LN 把归一化放在子层之前，即 `x = x + Sublayer(Norm(x))`，残差路径上没有归一化，形成一条干净的梯度通道，深层训练稳定得多，几乎成了现代解码器的默认[^arch-norm-activation]。详见 [残差流上的归一化](../concept/residual-stream-normalization.md)。
3. 用 Pre-LN 时，在最后一层之后再加一次归一化：Pre-LN 的代价是输出端数值会随层数累积放大，需要这层收尾归一化[^arch-norm-activation]。
4. 如果仍需要额外稳定手段，可在残差分支上加缩放，这是兼顾稳定性与表达的折中方案[^arch-norm-activation]。
5. 训练出现不稳定时，按此顺序排查：先查归一化位置，再查学习率预热，再查残差缩放，最后才怀疑激活函数[^arch-norm-activation]。
6. 决定是否把 LayerNorm 换成 RMSNorm 时，按公式 `y = x / sqrt(mean(x²) + ε) · g` 确认实现：只做均方根缩放，不减均值、不加偏置，因此参数量略少（没有 bias）[^arch-norm-activation]。
7. 对 RMSNorm 的收益保持合理预期：它的收益主要在推理与大规模训练的效率上（少一次归约和一次减法，kernel 更简单，带宽受限场景更快），模型质量层面的差别通常很小，不要指望换归一化带来能力跃升；代价是失去对平移的严格不变性，对数值偏移敏感的任务上可能略有差异[^arch-norm-activation]。详见 [RMSNorm](../concept/rmsnorm.md)。
8. 采用门控 FFN 时同步调整隐藏维度：门控版 FFN 为 `FFN(x) = (act(x·W_gate) ⊙ (x·W_up)) · W_down`，比 ReLU 版多一块矩阵，因此要把隐藏维度缩到 ReLU 版（通常取 4d）的约 2/3，即约 8/3 × d，使总参数量与 ReLU 版大致对齐[^arch-norm-activation]。act 取 SiLU（Swish）即 SwiGLU，取 GELU 即 GeGLU[^arch-norm-activation]。详见 [门控激活 SwiGLU](../concept/gated-activations-swiglu.md)。
9. 做蒸馏或裁剪时，把门控结构的三块矩阵一起处理；漏掉一块会直接破坏输出尺度[^arch-norm-activation]。
10. 对比不同激活函数时，务必对齐参数量与训练 token 数，否则结论没有意义[^arch-norm-activation]。
11. 评估吞吐时先看算子融合：把归一化、激活、残差写进一个 kernel；激活函数对吞吐的影响在 GPU 上常被夸大，真正的瓶颈多在矩阵乘和显存带宽，除非用了很贵的精确 erf[^arch-norm-activation]。
12. 设定 FFN 宽度比例时结合自身规模：FFN 通常占稠密模型参数的三分之二左右，但不要照搬大模型的 d_ff 比例到小模型，参数量不同最优宽度比例也不同[^arch-norm-activation]。

## 注意

- 不要把归一化当成「只是数值稳定技巧」：它决定了可训练深度，进而影响容量[^arch-norm-activation]。
- 不要因为「RMSNorm 更快」就直接判定它一定更好，也不要指望靠它提升模型能力[^arch-norm-activation]。
- 不要以为 LayerNorm 的减均值可以随意去掉：在 post-LN 或某些视觉主干里，它对稳定性仍有实际作用[^arch-norm-activation]。
- 结构选择只是配方的一部分，整体搭配可回到 [现代 LLM 配方](../concept/modern-llm-recipe.md) 对照检查。

[^arch-norm-activation]: 06-arch-normalization-activation.md《归一化与激活：LayerNorm、RMSNorm、SwiGLU》全文，含「Post-LN 与 Pre-LN」「RMSNorm：去掉均值中心化」「从 ReLU 到门控激活」「与参数量、吞吐的关系」「实践建议」「常见误区」各节。
