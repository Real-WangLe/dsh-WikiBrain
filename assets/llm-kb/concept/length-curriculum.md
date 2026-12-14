---
type: Concept
title: 长度课程：分阶段加长上下文
description: 绝大部分 token 用 4K–8K 训练，最后百分之十到二十的阶段把长度升到目标值并降低学习率，避免全程长序列的高昂算力。
tags:
  - 长上下文
  - 预训练
  - 训练课程
  - 位置编码
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:14:48+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:08+08:00
x-wiki-brain-content-hash: sha256:5d722be0e92b699bb482f2f8315ffc2a1ac1152fd4418f978416c20cc535ca0e
sources:
  - id: long-context-pretrain
    resource: /raw/19-pretrain-long-context-training.md
    title: 19-pretrain-long-context-training.md
---

# 长度课程：分阶段加长上下文

## 现象

- 把上下文从 4K 扩到 128K 甚至更长，不是改一个参数那么简单，需要匹配长度的训练数据、能承受长序列的并行方案，以及一套验证「标称长度是否真的可用」的评测[^long-context-pretrain]。
- 很多模型号称支持超长上下文，实际有效长度远小于宣传值，差别往往就出在预训练阶段的数据与课程设计上[^long-context-pretrain]。
- 长序列训练的显存压力主要在注意力：不做优化时中间矩阵随长度平方增长；FlashAttention 一类 IO 感知实现把显存降到线性，但计算量仍是平方级，因此长上下文训练通常是「显存能省、算力省不了」，预算要按序列长度的平方重新估[^long-context-pretrain]。
- 只改位置编码而不做长序列数据训练，通常得到的是「能塞进去但用不好」的效果[^long-context-pretrain]。

## 可能原因

- 主流做法是分阶段加长：绝大部分 token 用 4K–8K 训练，最后百分之十到二十的阶段把长度升到目标值（如 32K、128K），同时把学习率降下来；这样既避免全程长序列的高昂算力，又让模型在收尾时适应长距离依赖[^long-context-pretrain]。
- 位置编码需要相应调整：旋转位置编码（Rotary Position Embedding, RoPE）在超出训练长度后外推能力有限，常见手段是调整基频（base）、或用 NTK 感知缩放、分频插值等方法扩展[^long-context-pretrain]。
- 数据侧要解决长序列 batch 不足：按原生长度分布采样时绝大多数样本落在几千 token 以内，因此需要长文档打包（packing）时保留文档边界、用 attention mask 或重置位置编码避免跨文档污染，或拼接相关文档（同一仓库多文件按依赖顺序、同一主题多轮对话）[^long-context-pretrain]。
- 拼接的关键是「相关」：无关内容硬拼只会让模型学会忽略远距离信息，与训练目标背道而驰[^long-context-pretrain]。
- 有效长度需要单独验证：「大海捞针」如今容易饱和，不能作为唯一依据；更可信的评测应包含多跳检索、聚合统计、长文档问答与摘要、代码仓库级跨文件补全，并固定位置分布覆盖开头/中间/结尾，因为不少模型存在明显的「中间遗忘」[^long-context-pretrain]。
- 判断标准建议用「性能随长度衰减到某一阈值（如相对短上下文下降不超过几个百分点）时的最大长度」作为有效长度，而不是看它在标称长度上是否还能输出通顺文本[^long-context-pretrain]。

## 排查入口

- 训练数据从哪来、如何打包与拼接：[长上下文数据](../concept/long-context-data.md)
- 位置编码外推与长上下文能力扩展：[长上下文扩展](../concept/long-context-extension.md)
- 收尾阶段降学习率的调度方式：[学习率调度](../concept/learning-rate-schedule.md)
- 数据配比与退火阶段的一般做法：[数据配比与退火](../concept/data-mixture-and-annealing.md)
- 原始资料摘要：[长上下文预训练](../source/long-context-pretraining.md)

[^long-context-pretrain]: 19-pretrain-long-context-training.md（长上下文预训练：数据配比与并行策略）「长度课程」「序列并行与长序列显存」「如何验证有效长度」各节
