---
type: Source
title: 分词器：BPE、词表设计与多语言（资料摘要）
description: 一份讲分词器的资料：字节级 BPE 流程、词表大小权衡、特殊 token 与 padding、分词器不匹配、token 计费与长度估算及实践建议。
tags:
  - 分词器
  - BPE
  - 词表
  - 多语言
  - token 计费
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:55:51+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:32+08:00
x-wiki-brain-content-hash: sha256:6129be6b7ca8b23636ccdadd2b46259c67d5c4019466082f38626ec69291701a
sources:
  - id: tokenizer-bpe
    resource: /raw/07-arch-tokenizer.md
    title: 07-arch-tokenizer.md
---

# 分词器：BPE、词表设计与多语言（资料摘要）

# 资料信息

- 资料标题：分词器：BPE、词表设计与多语言
- 原始文件：`/raw/07-arch-tokenizer.md`
- 作者、版本号、生效日期：原文未给出
- 资料性质：架构/工程说明类文章，含流程描述、权衡分析与实践建议[^tokenizer-bpe]

# 覆盖范围

## 讲了什么

这份资料围绕「模型看到的不是字符而是 token」这一前提，说明分词器同时影响三件事：训练与推理成本（序列长度）、多语言与代码表现、上下文窗口的实际可用长度[^tokenizer-bpe]。具体覆盖：

1. **字节级 BPE 流程**：训练阶段把语料按 UTF-8 拆成字节序列，逐轮统计相邻符号对频率并合并最高频的一对，直到词表达到目标大小，合并顺序（merge rank）被记录下来；编码阶段把输入拆成字节后按合并优先级贪心合并。字节级的好处是没有未登录词（OOV），代价是词表里包含大量半个汉字的字节串与多字节 emoji 片段，这是长中文或 emoji 文本 token 数偏高的直接原因。资料同时提到 WordPiece（按似然选合并）与 Unigram（从大词表往回删），工程实现以 SentencePiece 和 tiktoken 类库为主。详见 [字节级 BPE](../concept/byte-level-bpe.md)[^tokenizer-bpe]
2. **词表大小的影响**：词表大则常见词与短语能压成单个 token、序列更短，但嵌入矩阵（V × d）与输出层变大、尾部 token 样本稀疏；词表小则省参数、尾部更充分，但序列变长、注意力成本上升。常见量级从几万到二十几万，多语言模型倾向更大词表。详见 [词表大小权衡](../concept/vocabulary-size-tradeoffs.md)[^tokenizer-bpe]
3. **特殊 token 与 padding**：序列起止、填充、角色/对话模板标记、工具调用标记等；对话模板必须与训练时一致，解码器模型的 padding 通常放左侧并配合 attention mask，新增 token 必须同步扩展嵌入与输出层。详见 [特殊 token 与 padding](../concept/special-tokens-and-padding.md)[^tokenizer-bpe]
4. **分词器与模型不匹配**：从不同来源下载 config、权重与 tokenizer 导致版本对不上，症状隐蔽——模型不报错只是答得差；判断方法是检查词表大小是否与配置一致、特殊 token 编号是否与模型文档一致。资料还提醒不能直接比较不同模型的 token 数（同一段文本可能差三成）。详见 [分词器与模型不匹配](../concept/tokenizer-model-mismatch.md)[^tokenizer-bpe]
5. **token 计费与长度估算**：计费与限流按 token 计；经验上英文约每 token 四字符，中文常见每 token 一到一个半汉字（取决于词表），代码与 JSON 因符号多会更碎；真实数字必须用对应分词器实测，并按 token 而非字符做截断与配额分配。详见 [token 数量估算](../concept/token-count-estimation.md)[^tokenizer-bpe]
6. **实践建议**：选模型先用自己的语料测 token 数；自建词表时语料配比要与目标场景一致，多语言/代码/数学单独留验证集；升级分词器等同于换模型，必须重跑评测；把 token 计数做成可观测指标。这些建议被整理为 [分词器选型检查清单](../procedure/tokenizer-selection-checklist.md)[^tokenizer-bpe]

## 没讲什么

- 未给出任何具体模型的词表大小数值、token 编号或配置字段名，只给出「几万到二十几万」的量级描述[^tokenizer-bpe]
- 未给出具体分词器库的 API 用法、代码示例或版本号[^tokenizer-bpe]
- 未给出各语言 token 膨胀比例的精确基准数据，仅说明中文 token 数「可能是英文的两倍以上」、不同模型间「可能差三成」[^tokenizer-bpe]
- 文末列出的延伸阅读（BPE 子词单元、Subword Regularization、SentencePiece、Google NMT 等论文）原文只给标题，未展开内容[^tokenizer-bpe]

[^tokenizer-bpe]: 07-arch-tokenizer.md（分词器：BPE、词表设计与多语言）
