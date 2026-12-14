---
type: Concept
title: token 计费与长度估算
description: 按 token 而非字符做预算与截断，用对应分词器实测典型输入，原文给出英文与中文的粗略量级参考。
tags:
  - 分词器
  - token
  - 成本估算
  - 上下文管理
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:55:51+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:19+08:00
x-wiki-brain-content-hash: sha256:4abefd8091e1b221040dde55312fb392b868463bc42606c3bf533f1087b25f4f
sources:
  - id: tokenizer-bpe
    resource: /raw/07-arch-tokenizer.md
    title: 07-arch-tokenizer.md
---

# token 计费与长度估算

# 现象

计费与限流都按 token 计，而不是按字符计，所以「这段文本有多长」在工程上必须换算成 token 数才能用于预算与截断[^tokenizer-bpe]。典型的表现是：同一段文本在不同模型上算出的 token 数不一致，价格、上下文占用与吞吐的估算随之偏差；两个模型处理同一段文本的 token 数可能差三成，因此不能拿字符数代替 token 数做换算[^tokenizer-bpe]。

中文场景尤其容易出偏差：如果训练语料以英文为主，中文常被切成两三个字节 token，同样一段话的 token 数可能是英文的两倍以上，直接抬高成本、压缩有效上下文[^tokenizer-bpe]。代码与 JSON 因为符号多，切分更碎，序列也会被拉长[^tokenizer-bpe]。

# 可能原因

- 分词器不同：模型看到的从来不是字符，而是分词器切出来的 token，分词器同时影响训练与推理成本（序列长度）、多语言与代码表现、以及上下文窗口的「实际可用长度」[^tokenizer-bpe]。
- 字节级切分：字节级 BPE 保证没有未登录词，但词表里会包含大量半个汉字的字节串与多字节 emoji 的片段，这是长中文或 emoji 文本 token 数偏高的直接原因[^tokenizer-bpe]。详见 [字节级 BPE](../concept/byte-level-bpe.md)。
- 词表大小：词表大则常见词与短语能压成单个 token、序列更短；词表小则序列变长，同样的上下文窗口能装的文本更少。常见量级从几万到二十几万不等，多语言模型倾向更大的词表[^tokenizer-bpe]。详见 [词表大小权衡](../concept/vocabulary-size-tradeoffs.md)。
- 分词器与模型不匹配：从不同来源下载 config、权重和 tokenizer，版本对不上，编号语义就变了；症状通常很隐蔽——模型不报错，只是答得很差[^tokenizer-bpe]。

# 排查入口

1. 先确认分词器与模型是否配套：检查词表大小是否与配置一致、特殊 token 编号是否与模型文档一致[^tokenizer-bpe]。
2. 不要用经验系数直接下结论。经验上英文约每 token 四字符，中文常见是每 token 一到一个半汉字（取决于词表），代码与 JSON 会更碎；这些只是量级参考，真实数字必须用对应分词器实测[^tokenizer-bpe]。
3. 写一个脚本，把典型输入（系统提示、用户问题、检索到的长文档、工具返回的 JSON）各跑一遍，得到自己的分布，再据此设预算[^tokenizer-bpe]。
4. 上下文管理上给系统提示、历史对话、检索内容、输出各留固定配额，按 token 而非字符做截断，并对超长文档做分块[^tokenizer-bpe]。
5. 在服务里把「token 计数」做成可观测指标，便于发现成本异常[^tokenizer-bpe]。
6. 升级分词器等同于换模型，必须重跑评测，不能默认兼容[^tokenizer-bpe]。

[^tokenizer-bpe]: 07-arch-tokenizer.md，「token 计费与长度估算」「词表大小的影响」「不匹配的坑」「实践建议」各节。
