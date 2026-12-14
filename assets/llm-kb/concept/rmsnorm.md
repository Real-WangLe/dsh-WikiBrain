---
type: Concept
title: RMSNorm：只做均方根缩放的归一化
description: RMSNorm 用 y = x / sqrt(mean(x²) + ε) · g 只做均方根缩放，不减均值、不加偏置；收益主要在效率与参数略少，质量层面与 LayerNorm 差别通常很小。
tags:
  - 归一化
  - RMSNorm
  - LayerNorm
  - Pre-LN
  - 架构
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:44:14+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:09+08:00
x-wiki-brain-content-hash: sha256:05f281666fcab3088b58e29553eba1a7e2ee187a06f7eba10793ae60ef0038c7
sources:
  - id: arch-norm-activation
    resource: /raw/06-arch-normalization-activation.md
    title: 06-arch-normalization-activation.md
---

# RMSNorm：只做均方根缩放的归一化

## 现象

RMSNorm 与 LayerNorm 的差别只在「做不做均值中心化」这一处：LayerNorm 对单个 token 的隐向量减均值、除标准差，再乘可学习的缩放、加偏置；RMSNorm 只做均方根缩放，不减均值、不加偏置，形式为 `y = x / sqrt(mean(x²) + ε) · g`[^arch-norm-activation]。

因此从外部行为看，RMSNorm 的输出不再具有对平移的严格不变性，某些对数值偏移敏感的任务上可能略有差异；但公开实践中效果与 LayerNorm 相当[^arch-norm-activation]。它和归一化放在哪一层是两件独立的事：Pre-LN 把归一化放在子层之前 `x = x + Sublayer(Norm(x))`，残差路径上没有任何归一化，深层训练稳定得多，几乎成了现代解码器的默认；代价是输出端数值会随层数累积放大，通常最后一层之后再加一次归一化[^arch-norm-activation]。归一化位置的细节见 [残差流与归一化位置](../concept/residual-stream-normalization.md)。

## 可能原因

原文给出的采用动机有三点：一是减均值那一步在深层网络中作用有限，隐向量的方向比绝对偏移更重要；二是少一次归约和一次减法，kernel 更简单，在带宽受限的场景里更快；三是参数量略少（没有 bias）[^arch-norm-activation]。

换句话说，RMSNorm 的收益主要落在**推理与大规模训练的效率**上，而不是表达能力的提升。原文特别点出一个常见误区：「RMSNorm 更快所以一定更好」——模型质量层面的差别通常很小，不要指望换归一化能带来能力跃升[^arch-norm-activation]。代价一侧则是失去对平移的严格不变性，原文未给出具体的敏感任务清单或量化掉的点[^arch-norm-activation]。

在新模型里，RMSNorm 通常与 Pre-LN（或稳定性更好的变体）、SwiGLU 一起出现，是当前被验证最多的组合，见 [现代 LLM 配方](../concept/modern-llm-recipe.md) 与资料 [归一化与激活：LayerNorm、RMSNorm、SwiGLU](../source/arch-normalization-activation.md)[^arch-norm-activation]。

## 排查入口

训练或对比实验出现疑问时，可以按下面的入口判断是否与归一化有关：

- **训练不稳定**：原文建议先查归一化位置、学习率预热、残差缩放，再怀疑激活函数[^arch-norm-activation]。也就是说 RMSNorm 本身不是第一嫌疑人，归一化放在残差相加前还是后（Pre-LN / Post-LN）影响更大。
- **拿 RMSNorm 当「提能力」的手段**：属于误区。收益在效率，质量差异通常很小[^arch-norm-activation]。
- **把 LayerNorm 的减均值当成可有可无的装饰**：原文提醒，在 post-LN 或某些视觉主干里，它对稳定性仍有实际作用[^arch-norm-activation]。
- **做蒸馏或裁剪**：注意门控结构的三块矩阵要一起处理，漏掉一块会直接破坏输出尺度[^arch-norm-activation]。
- **算子开销的实际来源**：工程上更该关注算子融合（把归一化、激活、残差写进一个 kernel），激活函数对吞吐的影响在 GPU 上常被夸大，真正的瓶颈多在矩阵乘和显存带宽[^arch-norm-activation]。

[^arch-norm-activation]: 06-arch-normalization-activation.md，「RMSNorm：去掉均值中心化」「Post-LN 与 Pre-LN」「实践建议」「常见误区」「与参数量、吞吐的关系」各节。
