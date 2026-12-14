---
type: Source
title: Transformer 架构：从自注意力到现代 LLM（资料摘要）
description: 一份从 2017 年原始 Transformer 讲到当代 LLM 解码器配方的架构综述，含自注意力、因果掩码、归一化位置、四处现代改动与常见误区。
tags:
  - Transformer
  - 自注意力
  - LLM架构
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:32:16+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:36+08:00
x-wiki-brain-content-hash: sha256:6a69e0a6ffbd889874e37326c5e250109c5d833978bcf6e7c29f6ef290235bcf
sources:
  - id: transformer-arch
    resource: /raw/01-arch-transformer.md
    title: 01-arch-transformer.md
---

# Transformer 架构：从自注意力到现代 LLM（资料摘要）

## 资料信息

- 资料形态：一篇架构综述，从 2017 年为序列到序列建模提出的原始 Transformer 讲到当代 LLM 的解码器配方，含自注意力公式片段与延伸阅读清单[^transformer-arch]。
- 版本、作者、生效日期：原文未给出[^transformer-arch]。
- 原始文件：`/raw/01-arch-transformer.md`。
- 文中列出的延伸阅读：Attention Is All You Need、Llama 2: Open Foundation and Fine-Tuned Chat Models、GLU Variants Improve Transformer、Root Mean Square Layer Normalization、RoFormer: Enhanced Transformer with Rotary Position Embedding[^transformer-arch]。

## 覆盖范围

**讲了什么**

- 自注意力：单头自注意力写成 Q/K/V 三行投影，再用 `softmax(Q·Kᵀ / sqrt(d_k))` 得到 n×n 的分数矩阵 S，对 V 加权求和；整条序列能放进一次矩阵乘法并行算完，代价是计算量随序列长度二次增长，长上下文场景会成为主要瓶颈[^transformer-arch]。展开见 [自注意力](../concept/self-attention.md)。
- 编码器、解码器与因果掩码：编码器做双向注意力，解码器在 softmax 之前把上三角分数置为负无穷实现因果性；今天的 LLM 绝大多数是纯解码器，长度为 n 的序列能提供 n 个训练信号，样本效率很高[^transformer-arch]。展开见 [因果解码器](../concept/causal-decoder.md)。
- 残差流与归一化位置：子层形如 `x = x + Sublayer(Norm(x))`，残差流是所有层共享的信息通道；Post-LN 放在残差相加之后、深层易出梯度问题并通常依赖学习率预热，Pre-LN 放在子层之前、训练更稳定，是当代 LLM 的默认选择[^transformer-arch]。展开见 [残差流与归一化位置](../concept/residual-stream-normalization.md)。
- 现代 LLM 相对 2017 版的四处改动：归一化 LayerNorm→RMSNorm、位置编码正弦绝对编码→RoPE、前馈网络「线性-ReLU-线性」→门控结构 SwiGLU、注意力 MHA→GQA（多个 query 头共享一组 key/value 头以压缩 KV cache），四点合起来即常说的「Llama 式」解码器配方[^transformer-arch]。展开见 [现代 LLM 解码器配方](../concept/modern-llm-recipe.md)。
- 常见误区：参数量只决定容量上限；「越深越好」「越宽越好」各有代价（串行延迟与显存带宽）；架构只占最终表现的一小部分，数据配比、分词器与后训练流程同样关键[^transformer-arch]。展开见 [规模与架构常见误区](../concept/scaling-misconceptions.md)。
- 实践建议：做架构层面的判断先问三个问题——目标场景是长上下文还是低延迟、算力预算是训练为主还是推理为主、团队能维护多复杂的 kernel；答案直接决定选 GQA 还是 MLA、选稠密还是稀疏[^transformer-arch]。展开见 [架构选型三问](../procedure/architecture-selection-questions.md)。

**没讲什么**

- 未给出任何具体超参数取值、层数与宽度比例、训练 token 数或 benchmark 数值，只给方向性结论[^transformer-arch]。
- 未给出页码、条款编号、版本号与作者信息[^transformer-arch]。
- 未展开 kernel 实现、分布式训练与推理引擎的内部细节[^transformer-arch]。

跨页面的整体脉络见 [Transformer 架构排查主线](../overview/transformer-architecture.md)。

[^transformer-arch]: 01-arch-transformer.md（/raw/01-arch-transformer.md）；原文未给出页码与条款编号。
