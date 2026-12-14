---
type: Source
title: 长上下文预训练：数据配比与并行策略（资料摘要）
description: 一份讲把上下文从 4K 扩到 128K 甚至更长时所需的长文档数据构造、序列并行方案、长度课程与有效长度评测的资料。
tags:
  - 长上下文
  - 预训练
  - 序列并行
  - 数据配比
  - 评测
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:14:48+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:28+08:00
x-wiki-brain-content-hash: sha256:340392eb34531bc159edfe9e44aaaf7dd2b8ed6802c9eea473df40b643c7107c
sources:
  - id: long-context-pretrain
    resource: /raw/19-pretrain-long-context-training.md
    title: 19-pretrain-long-context-training.md
---

# 长上下文预训练：数据配比与并行策略（资料摘要）

# 资料信息

- 原始文件：`/raw/19-pretrain-long-context-training.md`，标题《长上下文预训练：数据配比与并行策略》。
- 版本、作者、生效日期：原文未给出。
- 主题一句话：把上下文从 4K 扩到 128K 甚至更长，需要匹配长度的训练数据、能承受长序列的并行方案，以及一套验证「标称长度是否真的可用」的评测[^long-context-pretrain]。
- 核心判断：很多模型号称支持超长上下文，实际有效长度远小于宣传值，差别往往出在预训练阶段的数据与课程设计上[^long-context-pretrain]。

# 覆盖范围

## 讲了什么

1. **数据来源与构造**：天然长文档（书籍与长篇小说、论文与技术手册、法律法规、代码仓库）是主力；但按原生长度分布采样时绝大多数样本落在几千 token 以内，长序列 batch 严重不足。三种常见做法是保留文档边界的长文档打包（packing，用 attention mask 或重置位置编码避免跨文档污染）、拼接相关文档（同一仓库多文件按依赖顺序、同一主题多轮对话）、代码与结构化数据合成（工具生成带长引用的问答对）；关键是「相关」，无关内容硬拼会让模型学会忽略远距离信息[^long-context-pretrain]。详见 [长上下文数据](../concept/long-context-data.md)。
2. **序列并行与长序列显存**：标准做法是张量并行与序列并行结合；序列并行在 LayerNorm、Dropout 等处沿序列维切分，而注意力本身仍需整段序列，于是有 Ring Attention（各卡持有 KV 分块、沿环传递、通信与计算重叠）与 DeepSpeed-Ulysses（用 all-to-all 互换序列维与头维，使每个注意力头看到完整序列）两类方案[^long-context-pretrain]。详见 [序列并行](../concept/sequence-parallelism.md) 与 [并行策略](../concept/parallelism-strategies.md)。
3. **显存与算力的不对称**：长序列显存压力主要在注意力，不做优化时中间矩阵随长度平方增长；FlashAttention 一类 IO 感知实现把显存降到线性，但计算量仍是平方级，因此长上下文训练「显存能省、算力省不了」，预算要按序列长度的平方重新估[^long-context-pretrain]。
4. **长度课程**：主流做法是分阶段加长——绝大部分 token 用 4K–8K 训练，最后百分之十到二十的阶段把长度升到目标值（如 32K、128K），同时把学习率降下来[^long-context-pretrain]。详见 [长度课程](../concept/length-curriculum.md)。
5. **位置编码调整**：RoPE 超出训练长度后外推能力有限，常见手段是调整基频（base）、NTK 感知缩放、分频插值；只改位置编码而不做长序列数据训练，通常得到「能塞进去但用不好」的效果[^long-context-pretrain]。详见 [长上下文扩展](../concept/long-context-extension.md)。
6. **有效长度验证**：「大海捞针」是最经典的探针但如今容易饱和，不能作为唯一依据；更可信的评测应包含多跳检索、聚合统计（如统计全文出现的所有日期）、长文档问答与摘要、代码仓库级跨文件补全，并固定位置分布（开头、中间、结尾都覆盖），因为不少模型存在明显的「中间遗忘」[^long-context-pretrain]。判断标准建议用「性能随长度衰减到某一阈值（如相对短上下文下降不超过几个百分点）时的最大长度」作为有效长度，而不是看标称长度上是否还能输出通顺文本[^long-context-pretrain]。落地检查项见 [长上下文扩展检查清单](../procedure/long-context-extension-checklist.md)。

## 没讲什么

- 具体数据配比数值、各来源的采样比例：原文未给出。
- 具体超参（学习率数值、batch size、并行度配置）：原文未给出。
- 集群规模、训练成本、硬件型号：原文未给出。
- 有效长度判定的具体百分点阈值：原文只写「如相对短上下文下降不超过几个百分点」，未给出确定数值[^long-context-pretrain]。

## 原文提到的延伸阅读

原文末尾列出 Ring Attention、DeepSpeed Ulysses、FlashAttention、Lost in the Middle（长上下文的位置偏差）、RULER（长上下文能力综合评测基准）五项延伸阅读，均未给出链接与页码[^long-context-pretrain]。

[^long-context-pretrain]: 19-pretrain-long-context-training.md《长上下文预训练：数据配比与并行策略》全文（原文未标注章节号与页码）
