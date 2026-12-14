---
type: Concept
title: 编码器/解码器结构与因果掩码
description: 编码器做双向注意力，解码器在 softmax 前把上三角分数置为负无穷实现因果注意力；当代 LLM 多为纯解码器，训练时一次前向即可监督所有位置。
tags:
  - Transformer
  - 架构
  - 因果掩码
  - 解码器
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:32:16+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:02+08:00
x-wiki-brain-content-hash: sha256:96971fa7cdd5accfe36edd492b8b26dba9d9f93d914b2adb5d5d81476f9558e3
sources:
  - id: transformer-arch
    resource: /raw/01-arch-transformer.md
    title: 01-arch-transformer.md
---

# 编码器/解码器结构与因果掩码

## 现象

- 原始 Transformer 结构分为编码器与解码器两部分：编码器做双向注意力，每个位置都能看到整句；解码器做因果（causal）注意力，位置 i 只能看到不超过 i 的位置[^transformer-arch]。
- 今天的 LLM 绝大多数是纯解码器（decoder-only）结构[^transformer-arch]。
- 编码器结构并没有消失，而是更多留在检索、分类与嵌入模型里[^transformer-arch]。
- 因此看到「某个模型只能单向看上下文」或「某个模型能双向看整句」时，先分清它属于解码器式还是编码器式骨架，而不是先怀疑实现有 bug[^transformer-arch]。

## 可能原因

- 因果性的实现方式很直接：在 softmax 之前把注意力分数矩阵的上三角部分置为负无穷，归一化后这些位置的权重即为零，位置 i 自然只能聚合不超过 i 的信息[^transformer-arch]。
- 纯解码器成为主流的原因在训练效率：训练时对整段文本做一次前向，用「预测下一个 token」的损失同时监督所有位置，长度为 n 的序列能提供 n 个训练信号，样本效率很高[^transformer-arch]。
- 这套结构可行的底层前提是自注意力本身：单头注意力写成 Q = X·W_Q、K = X·W_K、V = X·W_V，S = softmax(Q·Kᵀ / sqrt(d_k)) 得到 n×n 矩阵，Y = S·V；序列内任意两个位置直接交互，没有跨时间步依赖，整条序列能放进一个矩阵乘法里并行算完[^transformer-arch]。
- 代价是计算量随序列长度二次增长，这一条在长上下文场景会成为主要瓶颈[^transformer-arch]。
- 注意区分两件独立的事：掩码决定「谁能看谁」，归一化位置（Post-LN 放在残差相加之后、Pre-LN 放在子层之前）决定训练稳定性，后者与因果性无关[^transformer-arch]。

## 排查入口

1. 先确认骨架类型：模型是编码器式（双向）还是解码器式（因果），这决定了注意力掩码的形态[^transformer-arch]。
2. 再确认掩码实现位置：因果掩码应作用在 softmax 之前的分数上（上三角置负无穷），而不是在 softmax 之后对权重做截断[^transformer-arch]。
3. 若关注训练效率与样本利用率，转到解码器的「一次前向监督所有位置」这条线索[^transformer-arch]。
4. 若关注掩码之外的结构差异（归一化、位置编码、前馈、注意力头共享），参见 [现代 LLM 配方](../concept/modern-llm-recipe.md)。
5. 自注意力的矩阵形式与并行性推导，参见 [自注意力](../concept/self-attention.md)。
6. 本页结论的原始出处与完整上下文，参见 [Transformer 架构：从自注意力到现代 LLM](../source/transformer-arch-2017-to-llm.md)。

[^transformer-arch]: 01-arch-transformer.md，「自注意力：一次矩阵乘法完成全局交互」「编码器、解码器与因果掩码」「残差流与归一化位置」三节。
