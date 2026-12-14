---
type: Source
title: 注意力变体与 KV 成本（资料摘要）
description: 一份讲 MHA / MQA / GQA / MLA 四种注意力变体如何在表达质量与每 token 访存量之间取舍的资料，含 KV 开销估算、选型对照表与四个常见误区。
tags:
  - 注意力
  - KV缓存
  - 推理优化
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:46:03+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:26+08:00
x-wiki-brain-content-hash: sha256:8dc196a762e66233042c0c038058efa14f95cdae51b7dd33bc9f5860e67aec1c
sources:
  - id: attn-variants
    resource: /raw/02-arch-attention-variants.md
    title: 02-arch-attention-variants.md
---

# 注意力变体与 KV 成本（资料摘要）

## 资料信息

- 原始文件：`/raw/02-arch-attention-variants.md`[^attn-variants]
- 版本、作者、生效日期：原文未给出[^attn-variants]
- 主题：MHA / MQA / GQA / MLA 四种注意力变体解决的是同一个矛盾——推理时键值缓存既占显存又占带宽，而解码阶段是典型的访存瓶颈；它们改变 key/value 头的数量与组织方式，本质是在「表达质量」与「每 token 的访存量」之间做权衡[^attn-variants]

## 覆盖范围

**讲了什么**

- MHA 的 KV 开销估算：每层每 token 的缓存量约为 2 × n_h × d_head × 字节数；取 32 层、32 头、每头 128 维、FP16 时，单层单 token 约 16 KiB，整模型每 token 约 512 KiB，三万多 token 的上下文单条请求的 KV cache 就到十几 GiB 量级[^attn-variants]
- 解码阶段算术强度很低，时间主要花在把 KV 从显存搬到片上，因此减少 KV 读写量往往比减少浮点运算数更能提升吞吐[^attn-variants]
- MQA：K/V 头数压到 1，所有 query 头共用同一组，KV cache 直接降到约 1/n_h，解码吞吐可提升数倍；代价是表达能力下降、训练更易不稳定，往往需要更保守的初始化和学习率[^attn-variants]
- GQA：把 n_h 个 query 头分成 G 组，每组共享一组 KV，即 n_kv = G；G = n_h 时退化为 MHA，G = 1 时退化为 MQA，常见取值是 n_h 的四分之一到八分之一；可由已训练好的 MHA 检查点继续训练得到（同组 KV 头做平均池化作为初始化，再用少量 token 继续训练）[^attn-variants]
- MLA：不减少头的数量，而是把每层的 K/V 联合投影到一个低维潜在向量 c，缓存里只存这个低维潜向量与一小段携带位置信息的 key 分量，推理时再上投影还原；难点在位置编码，做法是把 K 拆成一小段携带 RoPE 的分量与一段不带位置信息的压缩分量（解耦 RoPE）；上投影矩阵可吸收进相邻线性层以避免显式展开，但要求推理框架专门支持，否则额外的矩阵乘会抵消省下的带宽收益[^attn-variants]
- 选型对照表（KV 头数 / 质量 / 解码吞吐 / 实现复杂度）与经验判断：上下文长、并发高、以吞吐为目标时 GQA 是默认的安全选择；有专门 kernel 支持时 MLA 更省显存；模型小、头数少、延迟不敏感时 MHA 最省事；边缘部署可考虑 MQA，但要接受质量损失并做任务评测[^attn-variants]
- 四个常见误区：以为「KV 头越少越好」；忽略权重形状的对应关系（GQA 模型不能按 MHA 的方式加载）；把「KV cache 省了」等同于「上下文可以无限拉长」；不做端到端测量[^attn-variants]
- 延伸阅读列出四篇文献：Fast Transformer Decoding: One Write-Head is All You Need、GQA: Training Generalized Multi-Query Transformer Models from Multi-Head Checkpoints、DeepSeek-V2: A Strong, Economical, and Efficient Mixture-of-Experts Language Model、Efficiently Scaling Transformer Inference[^attn-variants]

**没讲什么**

- 未给出各变体的实测 benchmark 数值、具体 kernel 实现细节、训练超参取值与位置外推方法，原文未给出[^attn-variants]

**相关页面**

- 概念页：[注意力变体](../concept/attention-variants.md)
- 概念页：[KV 缓存](../concept/kv-cache.md)

[^attn-variants]: 02-arch-attention-variants.md（/raw/02-arch-attention-variants.md）
