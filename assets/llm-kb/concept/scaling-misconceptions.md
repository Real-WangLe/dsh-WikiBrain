---
type: Concept
title: 架构与规模的三个常见误区
description: 参数量不等于能力、越深或越宽并非越好、架构只占最终表现的一小部分——三点误区及其背后的取舍。
tags:
  - 架构
  - 规模
  - 误区
  - LLM
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:32:16+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:16+08:00
x-wiki-brain-content-hash: sha256:6a722fb9c95018ba4abd67c0bcdb3c8f34aa2ff16df0d7e8bc36ea584cb92a97
sources:
  - id: transformer-arch
    resource: /raw/01-arch-transformer.md
    title: 01-arch-transformer.md
---

# 架构与规模的三个常见误区

## 现象

在判断「某个模型为什么这样设计」时，最容易出现三类误判：

1. **把参数量等同于能力。** 参数量只决定容量上限，实际水平还取决于数据质量与规模、训练 token 数、后训练配方、上下文长度和推理时计算；两个参数量相近的模型，在推理、代码、长文任务上的差距可以很大[^transformer-arch]。
2. **认为「越深越好」或「越宽越好」。** 加深能提升抽象层级，但增加串行延迟、也更难训练；加宽提升并行度与单层表达力，但更吃显存带宽[^transformer-arch]。
3. **忽略「架构只占一小部分」。** 同一份骨架，配上不同的数据配比、分词器和后训练流程，最终表现可能差出一个档次[^transformer-arch]。

## 可能原因

- 参数量是最容易读到、最容易比较的一个数字，于是被当成能力的代理指标；而数据配比、后训练流程这些真正拉开差距的因素往往不公开[^transformer-arch]。
- 深度与宽度是两个可以单独调的超参，容易被当成可以各自优化的独立维度；原文给出的工程做法相反：先定总参数量与算力预算，再在深度与宽度之间取一个被验证过的比例，而不是单独优化某一维[^transformer-arch]。
- 骨架层面的改动（归一化位置、位置编码、前馈结构、注意力形式）看得见、写得出，而数据与后训练流程看不见，导致注意力被架构细节吸走[^transformer-arch]。

## 排查入口

- 评估一个新架构时，优先看它在真实任务上的表现，而不是只看论文里的困惑度曲线[^transformer-arch]。
- 做架构层面的判断前，先回答三个问题：目标场景是长上下文还是低延迟；算力预算是训练为主还是推理为主；团队能维护多复杂的 kernel。答案会直接决定选 GQA 还是 MLA、选稠密还是稀疏[^transformer-arch]。具体问法见 [架构选型三问](../procedure/architecture-selection-questions.md)。
- 需要先补齐骨架背景时，回到 [Transformer 架构：从自注意力到现代 LLM](../source/transformer-arch-2017-to-llm.md)：其中列出 2017 版到现代 LLM 的四处改动（LayerNorm→RMSNorm、正弦绝对编码→RoPE、线性-ReLU-线性→SwiGLU、MHA→GQA），这四处都属于「架构只占一小部分」里的那一小部分[^transformer-arch]。
- 判断长上下文场景的成本时，注意自注意力的计算量随序列长度二次增长，这是长上下文的主要瓶颈[^transformer-arch]。

[^transformer-arch]: 01-arch-transformer.md，「常见误区」「实践建议」「现代 LLM 相对 2017 版的四处改动」「自注意力：一次矩阵乘法完成全局交互」各节
