---
type: Concept
title: 残差流与归一化位置（Pre-LN / Post-LN）
description: 子层包在残差连接里形成共享的残差流；Post-LN 把归一化放在残差相加之后，深层易出梯度问题并依赖学习率预热与谨慎初始化；Pre-LN 放在子层之前，残差路径无归一化、训练更稳定，但输出端数值随层数累积放大，常在最后一层后再补一次归一化。本页同时记下 LayerNorm 的标准化构成与残差分支缩放的折中做法。
tags:
  - Transformer
  - 归一化
  - 残差连接
  - 训练稳定性
  - LayerNorm
  - Pre-LN
  - Post-LN
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:32:16+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:44:14+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:14+08:00
  - by: human:reviewer
    at: 2026-12-14T13:57:58+08:00
x-wiki-brain-content-hash: sha256:2b4a07e2491ff70e634407c6efeb24aefd0eccd5b8b731899776f5bfa65f3fd4
sources:
  - id: arch-norm-activation
    resource: /raw/06-arch-normalization-activation.md
    title: 06-arch-normalization-activation.md
  - id: transformer-arch
    resource: /raw/01-arch-transformer.md
    title: 01-arch-transformer.md
---

# 残差流与归一化位置（Pre-LN / Post-LN）

## 现象

Transformer 的每个子层都包在残差连接里，形如 `x = x + Sublayer(Norm(x))`；这条「残差流」是所有层共享的信息通道，各层只在其上做增量修改[^transformer-arch]。

层归一化（Layer Normalization, LayerNorm）对单个 token 的隐向量做标准化：减均值、除标准差，再乘可学习的缩放、加偏置[^arch-norm-activation]。它放在残差连接的哪一侧，会在训练侧表现出可观察的差异：Post-LN 的深层网络容易出现梯度问题，通常依赖学习率预热；Pre-LN 训练更稳定，是当代 LLM 的默认选择[^transformer-arch]。这个差别能解释「为什么某些早期模型的训练配方那么讲究预热步数」[^transformer-arch]。

更具体地说，Post-LN 让每一层的输出都被重新标准化，深层堆叠时梯度容易剧烈变化，训练早期尤其脆弱，通常依赖学习率预热和谨慎的初始化，层数一多就难训；Pre-LN 的残差路径上没有任何归一化，形成一条「干净」的梯度通道，深层训练稳定得多，几乎成了现代解码器的默认[^arch-norm-activation]。

## 可能原因

两种做法的区别只在于归一化相对残差相加的先后顺序：

- **Post-LN**：归一化放在残差相加之后，即 `x = Norm(x + Sublayer(x))`。深层网络中容易出现梯度问题，通常依赖学习率预热[^arch-norm-activation][^transformer-arch]。
- **Pre-LN**：归一化放在子层之前，即 `x = x + Sublayer(Norm(x))`。残差路径保持干净，训练更稳定，是当代 LLM 的默认选择[^arch-norm-activation][^transformer-arch]。

Pre-LN 不是没有代价：输出端的数值会随层数累积放大，因此通常在最后一层之后再加一次归一化；也有折中方案在残差分支上加缩放，兼顾稳定性与表达[^arch-norm-activation]。

因此当遇到「深层堆叠后训练不稳、必须精细调预热步数」这类现象时，应优先怀疑归一化位置是 Post-LN 而非 Pre-LN[^transformer-arch]。

## 排查入口

1. 先确认归一化在残差相加之前还是之后，判断属于 Pre-LN 还是 Post-LN[^arch-norm-activation][^transformer-arch]。
2. 若为 Post-LN 且层数较深，检查训练配方中的学习率预热设置与初始化策略[^arch-norm-activation][^transformer-arch]。
3. 若为 Pre-LN，则反过来检查输出端是否在最后一层之后补了一次归一化，或是否在残差分支上加了缩放[^arch-norm-activation]。
4. 归一化类型本身也是现代改动的观察点：现代 LLM 把 LayerNorm 换成 RMSNorm，去掉均值中心化、只做均方根缩放，计算更省而效果相当[^transformer-arch]；细节见 [RMSNorm：去掉均值中心化的归一化](../concept/rmsnorm.md)。
5. 训练不稳定时，先查归一化位置、学习率预热、残差缩放，再怀疑激活函数[^arch-norm-activation]。
6. 不要把归一化当成「只是数值稳定技巧」：它决定了可训练深度，进而影响容量；另外在 post-LN 或某些视觉主干里，LayerNorm 的「减均值」对稳定性仍有实际作用[^arch-norm-activation]。
7. 现代配方的整体组合（Pre-LN + RMSNorm + SwiGLU）见 [现代 LLM 配方](../concept/modern-llm-recipe.md)[^arch-norm-activation]。
8. 骨架层面的完整背景（自注意力、编解码器与因果掩码、四处现代改动）见 [Transformer 架构：从自注意力到现代 LLM](../source/transformer-arch-2017-to-llm.md)；本页主要依据的资料摘要见 [归一化与激活：LayerNorm、RMSNorm、SwiGLU](../source/arch-normalization-activation.md)。

[^transformer-arch]: 01-arch-transformer.md，「残差流与归一化位置」一节
[^arch-norm-activation]: 06-arch-normalization-activation.md，「Post-LN 与 Pre-LN」「实践建议」「常见误区」三节
