---
type: Source
title: 归一化与激活：LayerNorm、RMSNorm 与 SwiGLU（资料摘要）
description: 一份讲 LayerNorm 的 Pre-LN/Post-LN 位置、RMSNorm 的均方根缩放与门控激活 SwiGLU/GeGLU 的取舍，以及它们与参数量、吞吐和实践建议的资料。
tags:
  - 归一化
  - 激活函数
  - Transformer
  - 架构
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:44:14+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:09+08:00
x-wiki-brain-content-hash: sha256:4fbba86c08fc1908f85e243653b27d5f4cae8b11b48a585ba1e67be3dc55f47f
sources:
  - id: arch-norm-activation
    resource: /raw/06-arch-normalization-activation.md
    title: 06-arch-normalization-activation.md
---

# 归一化与激活：LayerNorm、RMSNorm 与 SwiGLU（资料摘要）

# 资料信息

- 资料文件：`/raw/06-arch-normalization-activation.md`，标题《归一化与激活：LayerNorm、RMSNorm、SwiGLU》[^arch-norm-activation]
- 版本号、作者、生效日期：原文未给出[^arch-norm-activation]
- 资料性质：架构设计综述型文章，围绕归一化的放置位置、归一化变体与门控激活展开，末尾附延伸阅读书目（Layer Normalization、Root Mean Square Layer Normalization、On Layer Normalization in the Transformer Architecture、Gaussian Error Linear Units、GLU Variants Improve Transformer）[^arch-norm-activation]

# 覆盖范围

**讲了什么**

- 归一化在残差结构中的两种位置。Post-LN 把归一化放在残差相加之后，即 `x = Norm(x + Sublayer(x))`，深层堆叠时梯度容易剧烈变化，通常依赖学习率预热与谨慎初始化；Pre-LN 把归一化放在子层之前，即 `x = x + Sublayer(Norm(x))`，残差路径上没有任何归一化，形成干净的梯度通道，深层训练稳定得多，几乎成为现代解码器的默认，代价是输出端数值随层数累积放大，因此通常在最后一层之后再加一次归一化。资料还提到在残差分支上加缩放的折中方案[^arch-norm-activation]。详见 [残差流与归一化位置](../concept/residual-stream-normalization.md)。
- RMSNorm 只做均方根缩放，不减均值、不加偏置，形式为 `y = x / sqrt(mean(x²) + ε) · g`；动机是减均值在深层网络中作用有限、kernel 更简单因而在带宽受限场景更快、参数量略少；代价是失去对平移的严格不变性，公开实践中效果与 LayerNorm 相当[^arch-norm-activation]。详见 [RMSNorm](../concept/rmsnorm.md)。
- 激活函数从 ReLU、GELU 演进到门控线性单元（GLU）：`FFN(x) = (act(x·W_gate) ⊙ (x·W_up)) · W_down`，act 取 SiLU 即 SwiGLU、取 GELU 即 GeGLU；门控版有三块矩阵，同等隐藏维度下参数更多，实践中把隐藏维度缩到 ReLU 版（通常取 4d）的约 2/3，即约 8/3 × d，使总参数量与 ReLU 版大致对齐[^arch-norm-activation]。详见 [门控激活 SwiGLU 与 GeGLU](../concept/gated-activations-swiglu.md)。
- 与参数量、吞吐的关系：FFN 通常占稠密模型参数的三分之二左右，门控结构多一个矩阵意味着同样的 d_ff 下参数更多、每 token 计算更多；激活函数对 GPU 吞吐的影响常被夸大，真正瓶颈多在矩阵乘和显存带宽，工程上更应关注算子融合[^arch-norm-activation]。
- 实践建议：新模型默认 Pre-LN（或稳定性更好的变体）+ RMSNorm + SwiGLU；训练不稳定时先查归一化位置、学习率预热、残差缩放，再怀疑激活函数；蒸馏或裁剪时门控结构的三块矩阵要一起处理；对比不同激活函数务必对齐参数量与训练 token 数[^arch-norm-activation]。这套组合的整体取舍见 [现代 LLM 配方](../concept/modern-llm-recipe.md)，落地检查项见 [归一化与激活实现检查清单](../procedure/normalization-activation-implementation-checklist.md)。
- 常见误区：把归一化当成与能力无关的纯数值技巧；照搬大模型的 d_ff 比例到小模型；把 LayerNorm 的减均值当成可有可无的装饰[^arch-norm-activation]。

**没讲什么**

- 原文未给出任何具体训练超参数数值（学习率、预热步数、ε 取值、残差缩放系数）[^arch-norm-activation]
- 原文未给出具体的模型规格、参数量数字或基准测试结果，只有约数比例（4d、约 2/3、约 8/3 × d、三分之二）[^arch-norm-activation]
- 原文未给出算子融合的具体实现方式或性能数据，只给出方向性建议[^arch-norm-activation]

[^arch-norm-activation]: 06-arch-normalization-activation.md，《归一化与激活：LayerNorm、RMSNorm、SwiGLU》全文各节（Post-LN 与 Pre-LN、RMSNorm、从 ReLU 到门控激活、与参数量/吞吐的关系、实践建议、常见误区、延伸阅读）
