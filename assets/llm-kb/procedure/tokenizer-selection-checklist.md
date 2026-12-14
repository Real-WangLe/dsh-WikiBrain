---
type: Procedure
title: 分词器选型与上线检查清单
description: 选模型前用自有语料实测 token 数，自建词表按目标场景配比并验证切分，升级分词器视同换模型重跑评测，并把 token 计数做成可观测指标。
tags:
  - 分词器
  - BPE
  - 词表设计
  - 成本估算
  - 上线检查
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:55:51+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:26+08:00
x-wiki-brain-content-hash: sha256:79bd8fdf35ae4216fbb92ef20c6a8a0007a8e734b8120230e1ace3407df0bc3f
sources:
  - id: tokenizer-bpe
    resource: /raw/07-arch-tokenizer.md
    title: 07-arch-tokenizer.md
---

# 分词器选型与上线检查清单

## 适用条件

本清单适用于以下场景：为新业务选型基础模型、自建或扩充词表、升级已有模型的分词器、以及排查「成本或上下文占用异常」类问题。分词器决定文本被切成多少段、每段对应哪个编号，因此同时影响训练与推理成本（序列长度）、多语言与代码表现、以及上下文窗口的实际可用长度[^tokenizer-bpe]。凡是这三件事之一会变的改动，都应走本清单。

前置知识：切分算法本身见 [字节级 BPE](../concept/byte-level-bpe.md)；词表大小的取舍见 [词表大小权衡](../concept/vocabulary-size-tradeoffs.md)。

## 步骤

1. 明确目标场景的语料构成（中文、英文、代码、数学符号各占多少），并单独留出验证集，用于后续观察切分质量[^tokenizer-bpe]。
2. 选模型前，先用**自己的语料**实测 token 数，而不是看榜单排名[^tokenizer-bpe]。
3. 写一个脚本，把典型输入各跑一遍对应分词器：系统提示、用户问题、检索到的长文档、工具返回的 JSON，得到自己的 token 数分布，再据此设预算[^tokenizer-bpe]。
4. 若自建词表，语料配比必须与目标场景一致；多语言、代码、数学要单独留出验证集看切分质量[^tokenizer-bpe]。
5. 核对词表大小是否与模型配置一致、特殊 token 编号是否与模型文档一致，确认 config、权重、tokenizer 三者版本对得上[^tokenizer-bpe]。详见 [分词器与模型不匹配](../concept/tokenizer-model-mismatch.md)。
6. 核对对话模板与训练时是否一致，包括角色标记与分隔符；核对 padding 方向与 attention mask 的配合方式[^tokenizer-bpe]。详见 [特殊 token 与 padding](../concept/special-tokens-and-padding.md)。
7. 若往词表里加 token，同步扩展嵌入矩阵与输出层，避免编号越界或随机初始化[^tokenizer-bpe]。
8. 上下文管理按 token 而非字符做截断：给系统提示、历史对话、检索内容、输出各留固定配额，并对超长文档做分块[^tokenizer-bpe]。估算方法见 [token 计数与长度估算](../concept/token-count-estimation.md)。
9. 升级分词器等同于换模型，必须重跑评测，不能默认兼容[^tokenizer-bpe]。
10. 在服务里把「token 计数」做成可观测指标，便于发现成本异常[^tokenizer-bpe]。

## 注意

- **不要跨模型直接比较 token 数**：两个模型处理同一段文本的 token 数可能差三成，价格、上下文占用、吞吐都必须按各自分词器换算，不能拿字符数代替[^tokenizer-bpe]。
- **经验值只是量级参考**：英文约每 token 四字符，中文常见是每 token 一到一个半汉字（取决于词表），代码与 JSON 因为符号多会更碎；真实数字必须用对应分词器实测[^tokenizer-bpe]。
- **中文场景要特别警惕**：如果训练语料以英文为主，中文常被切成两三个字节 token，同样一段话的 token 数可能是英文的两倍以上，直接抬高成本、压缩有效上下文[^tokenizer-bpe]。
- **词表大小是权衡而非越大越好**：常见量级从几万到二十几万不等，多语言模型倾向更大的词表；词表大则序列短但嵌入矩阵（V × d）与输出层变大、尾部 token 样本稀疏，词表小则省参数但序列变长[^tokenizer-bpe]。
- **代码与数学符号对分词器同样敏感**：缩进、标点、常见运算符如果被切碎，会显著拉长序列，也削弱模型对结构的感知[^tokenizer-bpe]。
- **不匹配的故障很隐蔽**：模型不报错，只是答得很差；不要等到效果异常才回头查分词器版本[^tokenizer-bpe]。

[^tokenizer-bpe]: 07-arch-tokenizer.md（分词器：BPE、词表设计与多语言）
