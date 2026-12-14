---
type: Concept
title: 长上下文训练数据的来源与构造
description: 天然长文档是主力，配合保留文档边界的打包、拼接相关文档与代码/结构化数据合成；关键是拼接内容必须相关，无关硬拼会让模型学会忽略远距离信息。
tags:
  - 长上下文
  - 预训练数据
  - 数据构造
  - 序列打包
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:14:48+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:09+08:00
x-wiki-brain-content-hash: sha256:4a74224e5a5688aab5eaf3c902e4295fce63fef25f8ee337dbec488f7f126642
sources:
  - id: long-context-pretrain
    resource: /raw/19-pretrain-long-context-training.md
    title: 19-pretrain-long-context-training.md
---

# 长上下文训练数据的来源与构造

## 现象

把上下文从 4K 扩到 128K 甚至更长，并不是改一个参数就能完成的事，需要匹配长度的训练数据、能承受长序列的并行方案，以及一套验证「标称长度是否真的可用」的评测[^long-context-pretrain]。

在数据侧最典型的现象是：即便语料总量足够，按原生长度分布采样时，绝大多数样本都落在几千 token 以内，长序列 batch 会严重不足[^long-context-pretrain]。另一个外在表现是模型号称支持超长上下文，实际有效长度却远小于宣传值，差别往往就出在预训练阶段的数据与课程设计上[^long-context-pretrain]。

## 可能原因

长序列样本不足的根因是自然文本的长度分布本身偏短，因此需要主动构造长样本。原文给出的来源与构造手段有四类[^long-context-pretrain]：

1. **天然长文档（主力）**：书籍与长篇小说、论文与技术手册、法律法规、代码仓库（跨文件、跨模块，天然带长距离依赖）[^long-context-pretrain]。
2. **长文档打包（packing）时保留文档边界**：用 attention mask 或重置位置编码，避免跨文档污染[^long-context-pretrain]。
3. **拼接相关文档**：例如把同一仓库的多个文件按依赖顺序拼起来、把同一主题的多轮对话串起来[^long-context-pretrain]。
4. **代码与结构化数据合成**：用工具生成带长引用的问答对[^long-context-pretrain]。

关键约束是「相关」：无关内容硬拼只会让模型学会忽略远距离信息，这与训练目标背道而驰[^long-context-pretrain]。

数据构造还要与长度课程配合：主流做法是分阶段加长，绝大部分 token 用 4K–8K 训练，最后百分之十到二十的阶段把长度升到目标值（如 32K、128K），同时把学习率降下来[^long-context-pretrain]。只改位置编码而不做长序列数据训练，通常得到的是「能塞进去但用不好」的效果[^long-context-pretrain]。

## 排查入口

- 数据长度如何分阶段抬升、学习率如何配合：[长度课程](../concept/length-curriculum.md)
- 长序列数据在整个配比中的位置与退火阶段安排：[数据配比与退火](../concept/data-mixture-and-annealing.md)
- 位置编码外推与长上下文能力扩展的整体方案：[长上下文扩展](../concept/long-context-extension.md)
- 本页结论的原始出处（含并行策略与有效长度评测）：[长上下文预训练：数据配比与并行策略](../source/long-context-pretraining.md)

[^long-context-pretrain]: 19-pretrain-long-context-training.md，《长上下文预训练：数据配比与并行策略》「数据从哪来」「长度课程」两节
