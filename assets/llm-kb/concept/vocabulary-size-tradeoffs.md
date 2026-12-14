---
type: Concept
title: 词表大小的权衡
description: 词表大压缩序列但嵌入与输出层变大、尾部 token 稀疏；词表小省参数但序列变长，多语言与中文场景需特别评估。
tags:
  - 分词器
  - 词表设计
  - 多语言
  - 成本估算
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:55:51+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:20+08:00
x-wiki-brain-content-hash: sha256:8ef7c67085e17406007a402cd5267c5cb5973a889152221b7e092eee30311627
sources:
  - id: tokenizer-bpe
    resource: /raw/07-arch-tokenizer.md
    title: 07-arch-tokenizer.md
---

# 词表大小的权衡

词表大小 V 是分词器设计里最明确的一处取舍：它同时决定序列长度、嵌入与输出层的参数量，以及尾部 token 能拿到多少训练样本[^tokenizer-bpe]。

# 现象

- 词表偏大时：常见词与短语能被压成单个 token，序列更短，训练与推理更省；代价是嵌入矩阵（V × d）和输出层变大，在小模型里这部分参数占比会很高，尾部 token 的样本也稀疏、学不充分[^tokenizer-bpe]。
- 词表偏小时：嵌入层省参数、尾部 token 更充分，但序列变长，同样的上下文窗口能装的文本更少，注意力成本上升[^tokenizer-bpe]。
- 常见量级从几万到二十几万不等，多语言模型倾向更大的词表[^tokenizer-bpe]。
- 中文场景的典型表现：若训练语料以英文为主，中文常被切成两三个字节 token，同样一段话的 token 数可能是英文的两倍以上，直接抬高成本、压缩有效上下文[^tokenizer-bpe]。
- 代码与数学符号同样敏感：缩进、标点、常见运算符如果被切碎，会显著拉长序列，也削弱模型对结构的感知[^tokenizer-bpe]。

# 可能原因

- 字节级 BPE 的固有性质：任何字符都能用字节表示，因此没有未登录词，但词表里会包含大量半个汉字的字节串、多字节 emoji 的片段，这是长中文或 emoji 文本 token 数偏高的直接原因[^tokenizer-bpe]。
- 语料配比与目标场景不一致：自建词表时若语料配比偏离实际用途，目标语言/代码/数学的切分质量就会变差[^tokenizer-bpe]。
- 词表规模选择本身：大词表把参数压力转移到嵌入与输出层，小词表把成本转移到序列长度与注意力计算上，两者只是成本位置不同[^tokenizer-bpe]。
- 跨模型直接比较 token 数：两个模型处理同一段文本的 token 数可能差三成，价格、上下文占用、吞吐都必须按各自分词器换算，不能拿字符数代替[^tokenizer-bpe]。

# 排查入口

1. 先确认分词器与模型是否匹配：检查词表大小是否与配置一致、特殊 token 编号是否与模型文档一致；不匹配时模型通常不报错，只是答得很差[^tokenizer-bpe]。
2. 用自己的语料实测 token 数，而不是看榜单；写脚本把典型输入（系统提示、用户问题、检索到的长文档、工具返回的 JSON）各跑一遍，得到自己的分布，再据此设预算[^tokenizer-bpe]。
3. 按 token 而非字符做截断，并给系统提示、历史对话、检索内容、输出各留固定配额，对超长文档做分块[^tokenizer-bpe]。
4. 估算时只把经验量级当参考：英文约每 token 四字符，中文常见是每 token 一到一个半汉字（取决于词表），代码与 JSON 因为符号多会更碎；真实数字必须用对应分词器实测[^tokenizer-bpe]。
5. 自建词表时，语料配比要与目标场景一致，多语言、代码、数学要单独留出验证集看切分质量[^tokenizer-bpe]。
6. 升级分词器等同于换模型，必须重跑评测，不能默认兼容[^tokenizer-bpe]。
7. 在服务里把「token 计数」做成可观测指标，便于发现成本异常[^tokenizer-bpe]。

相关页面：[字节级 BPE](../concept/byte-level-bpe.md)、[token 数估算](../concept/token-count-estimation.md)、[自注意力机制](../concept/self-attention.md)。

[^tokenizer-bpe]: 07-arch-tokenizer.md（分词器：BPE、词表设计与多语言）
