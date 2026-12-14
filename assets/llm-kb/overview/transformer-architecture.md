---
type: Overview
title: Transformer 架构总览
description: 从自注意力出发，串起因果解码器、残差流与归一化位置、RMSNorm、门控激活 SwiGLU、位置编码与长上下文外推、现代 LLM 四处改动、规模误区与选型提问的阅读主线。
tags:
  - Transformer
  - 架构
  - 总览
  - LLM
  - 自注意力
  - 归一化
  - RMSNorm
  - SwiGLU
  - 位置编码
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
    at: 2026-12-14T10:58:22+08:00
  - by: human:reviewer
    at: 2026-12-14T13:58:56+08:00
x-wiki-brain-content-hash: sha256:f4ed309a4c35702a5e1102a8aa62ed293bb6eb12e943f4f8485f710cd0a074e1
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

# Transformer 架构总览

Transformer 用自注意力替代循环结构，让序列中任意两个位置直接交互；现代 LLM 大多沿用这一骨架，只把归一化、位置编码、前馈激活与注意力组织方式换成更适合大规模训练与推理的版本[^transformer-arch]。本页给出从骨架到工程判断的阅读主线。

# 排查主线

1. 先读 [自注意力](../concept/self-attention.md) 与 [因果解码器](../concept/causal-decoder.md)：单层核心是 `softmax(Q·Kᵀ / sqrt(d_k))·V`，因果解码器在 softmax 前屏蔽未来位置；纯解码器训练时一次前向可提供多个训练信号[^transformer-arch]。
2. 再看 [残差流与归一化位置](../concept/residual-stream-normalization.md)：Post-LN 写作 `x = Norm(x + Sublayer(x))`，每层输出都被重新标准化，深层堆叠时梯度容易剧烈变化，通常依赖学习率预热与谨慎初始化；Pre-LN 写作 `x = x + Sublayer(Norm(x))`，残差路径上没有归一化，形成干净的梯度通道，深层训练更稳定，代价是输出数值随层数累积放大，因此常在最后一层之后再加一次归一化[^arch-norm-activation]。
3. 接着读 [RMSNorm](../concept/rmsnorm.md)：它只做均方根缩放，不减均值、不加偏置。把 LayerNorm 的「减均值」当成可有可无的装饰是常见误区；在 Post-LN 或某些视觉主干里，均值中心化对稳定性仍有实际作用[^arch-norm-activation]。
4. 然后读 [门控激活 SwiGLU](../concept/gated-activations-swiglu.md)：激活函数决定前馈层的非线性形状，现代 LLM 配方用门控结构 SwiGLU 取代「线性-ReLU-线性」的前馈层[^arch-norm-activation]。归一化与激活看似细节，却共同影响可训练深度、每 token 计算量与同样参数量下的学习能力[^arch-norm-activation]。
5. 把上述替换汇总到 [现代 LLM 的四处改动](../concept/modern-llm-recipe.md)：LayerNorm 换 RMSNorm、正弦绝对编码换 RoPE、ReLU 前馈换 SwiGLU、MHA 换 GQA，合起来就是常说的「Llama 式」解码器配方[^transformer-arch]。
6. 位置信息这一支见 [位置编码：从正弦编码到 RoPE](../concept/position-encoding.md) 与 [长上下文外推](../concept/long-context-extension.md)：注意力本身对顺序不敏感，位置编码把顺序注入注意力；RoPE 通过旋转让内积只依赖相对距离，超出训练长度的位置会落入未见过的相位区间，PI、NTK-aware 缩放与 YaRN 属于训练后再扩展，不等于获得等量有效能力[^arch-position-encoding]。
7. 注意力变体与 KV 成本见 [注意力变体：MHA / MQA / GQA / MLA](../concept/attention-variants.md) 与 [KV cache 与解码访存瓶颈](../concept/kv-cache.md)：解码阶段是访存瓶颈，变体改变 key/value 头的数量与组织方式，在表达质量与每 token 访存量之间权衡[^attn-variants]。
8. 做规模判断前先读 [规模误区](../concept/scaling-misconceptions.md)：参数量只决定容量上限，实际水平还取决于数据、训练 token 数、后训练配方、上下文长度与推理时计算；架构本身只占最终表现的一部分[^transformer-arch]。再用 [架构选型提问清单](../procedure/architecture-selection-questions.md) 收口：先问目标场景、算力预算与团队能维护的 kernel 复杂度[^transformer-arch]。
9. 真要落地归一化与激活改动时，走 [归一化与激活实现核对清单](../procedure/normalization-activation-implementation-checklist.md)：重点核对归一化位置、是否保留均值中心化、最后一层后是否补归一化，以及前馈层宽度比例是否照搬大模型配置；参数量不同，最优宽度比例也不同，照搬 `d_ff` 比例是常见误区[^arch-norm-activation]。
10. 需要回到原始叙述时，查资料页 [归一化与激活：LayerNorm、RMSNorm、SwiGLU](../source/arch-normalization-activation.md)，它覆盖 Post-LN / Pre-LN、RMSNorm、门控激活、常见误区与延伸阅读[^arch-norm-activation]。

# 相关页面

- [残差流与归一化位置](../concept/residual-stream-normalization.md)：Pre-LN / Post-LN 的差别与深层训练稳定性。
- [RMSNorm](../concept/rmsnorm.md)：去掉均值中心化后的归一化形式。
- [门控激活 SwiGLU](../concept/gated-activations-swiglu.md)：前馈层非线性形状的现代选择。
- [现代 LLM 的四处改动](../concept/modern-llm-recipe.md)：RMSNorm、RoPE、SwiGLU、GQA。
- [归一化与激活：LayerNorm、RMSNorm、SwiGLU](../source/arch-normalization-activation.md)：本页新增主线的原始资料摘要。
- [归一化与激活实现核对清单](../procedure/normalization-activation-implementation-checklist.md)：实现与迁移时的核对项。
- [位置编码：从正弦编码到 RoPE](../concept/position-encoding.md)：绝对编码、相对偏置与 RoPE。
- [长上下文外推](../concept/long-context-extension.md)：PI / NTK-aware / YaRN 与「外推不崩 ≠ 有效长上下文」。
- [注意力变体：MHA / MQA / GQA / MLA](../concept/attention-variants.md)：头数组织方式与质量、吞吐权衡。
- [KV cache 与解码访存瓶颈](../concept/kv-cache.md)：缓存量与访存瓶颈。
- [规模误区](../concept/scaling-misconceptions.md)：参数量、深度宽度比例与架构占比的误判。
- [架构选型提问清单](../procedure/architecture-selection-questions.md)：架构层面判断前的提问。
- [Transformer 架构：从自注意力到现代 LLM](../source/transformer-arch-2017-to-llm.md)：骨架与配方的原始资料摘要。
- [注意力变体与 KV 成本](../source/attention-variants.md)：注意力变体与 KV 开销的原始资料摘要。

[^transformer-arch]: 01-arch-transformer.md，《Transformer 架构：从自注意力到现代 LLM》全文（含自注意力、因果解码器、残差流与归一化位置、现代 LLM 四处改动、常见误区、实践建议各节）。
[^arch-norm-activation]: 06-arch-normalization-activation.md，《归一化与激活：LayerNorm、RMSNorm、SwiGLU》全文（含 Post-LN 与 Pre-LN、RMSNorm、门控激活、常见误区、延伸阅读各节）。
[^arch-position-encoding]: 05-arch-position-encoding.md，《位置编码：从正弦编码到 RoPE / YaRN》全文（含绝对位置编码、相对位置与 RoPE 直觉、频率设计与长上下文外推、常见坑、实践建议各节）。
[^attn-variants]: 02-arch-attention-variants.md，《MHA / MQA / GQA / MLA：注意力变体与 KV 成本》全文（含 MHA 的 KV 开销、MQA、GQA、MLA、选型权衡、常见误区各节）。
