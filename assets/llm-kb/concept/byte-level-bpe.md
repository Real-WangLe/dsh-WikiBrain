---
type: Concept
title: 字节级 BPE 的训练与编码
description: 按 UTF-8 字节统计高频相邻符号对并记录合并顺序，编码时按优先级贪心合并；无 OOV 但中文与 emoji 易被切成多个字节 token；补充约束解码下字节级 token 与字符级语法的对齐问题。
tags:
  - 分词器
  - BPE
  - 子词切分
  - 多语言
  - token 计数
  - 约束解码
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:55:51+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:06:15+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:01+08:00
  - by: human:reviewer
    at: 2026-12-14T13:55:22+08:00
x-wiki-brain-content-hash: sha256:bfd2f4a086bd5bce694b3abb9aba2691de16b56ea80d055e4d1b44036c04e65b
sources:
  - id: structured-output
    resource: /raw/37-infer-structured-output.md
    title: 37-infer-structured-output.md
  - id: tokenizer-bpe
    resource: /raw/07-arch-tokenizer.md
    title: 07-arch-tokenizer.md
---

# 字节级 BPE 的训练与编码

# 现象

字节级 BPE 的切分结果有几个典型表现，工程上通常先看到这些现象，再回头怀疑分词器：

- 词表里包含大量「半个汉字」的字节串和多字节 emoji 的片段，这是长中文或 emoji 文本 token 数偏高的直接原因[^tokenizer-bpe]。
- 如果训练语料以英文为主，中文常被切成两三个字节 token，同样一段话的 token 数可能是英文的两倍以上，直接抬高成本、压缩有效上下文[^tokenizer-bpe]。
- 代码与数学符号对分词器同样敏感：缩进、标点、常见运算符如果被切碎，会显著拉长序列，也削弱模型对结构的感知[^tokenizer-bpe]。
- 分词器与模型不匹配时症状很隐蔽——模型不报错，只是答得很差[^tokenizer-bpe]。
- 在约束解码场景下，中文内容可能整段生成不出来：约束按字符层做、词表却按字节切分时，会出现「合法但无法生成」的死锁[^structured-output]。

# 可能原因

## 训练阶段：按字节统计高频相邻对

字节对编码（Byte-Pair Encoding, BPE）最初是数据压缩算法，被借用来做子词切分。字节级版本的训练过程是：把语料按 UTF-8 拆成字节序列，每一轮统计相邻符号对的出现频率，把最高频的一对合并成新符号，重复直到词表达到目标大小；合并顺序（merge rank）被记录下来[^tokenizer-bpe]。

## 编码阶段：按合并优先级贪心合并

编码时把输入文本拆成字节，然后按学到的合并规则，从优先级最高的规则开始贪心地合并，得到 token 序列[^tokenizer-bpe]。也就是说，切分结果完全由训练时留下的 merge rank 顺序决定，而不是由字符边界决定。

## 为什么「没有未登录词」却仍然切得碎

字节级的好处是「没有未登录词」：任何字符都能用字节表示，不会出现 OOV 符号[^tokenizer-bpe]。代价是词表容量被字节片段占用——一个汉字或一个 emoji 在 UTF-8 下是多字节，若训练语料中该字符出现不足，就没有对应的合并规则把它收成一个 token，只能退化成多个字节 token。

## 词表大小的影响

词表大小 V 是一个明确的权衡：词表大时常见词与短语能压成单个 token，序列更短、训练与推理更省，但嵌入矩阵（V × d）和输出层变大，小模型里这部分参数占比会很高，尾部 token 的样本也稀疏、学不充分；词表小时嵌入层省参数、尾部 token 更充分，但序列变长，同样的上下文窗口能装的文本更少，注意力成本上升[^tokenizer-bpe]。常见量级从几万到二十几万不等，多语言模型倾向更大的词表[^tokenizer-bpe]。详见[词表大小权衡](../concept/vocabulary-size-tradeoffs.md)。

## 其他子词算法

除 BPE 外还有 WordPiece（按似然选合并）与 Unigram（从大词表往回删），思路相近，工程实现以 SentencePiece 和 tiktoken 类库为主[^tokenizer-bpe]。

## 约束解码下字节级 token 与字符级语法的对齐

约束解码在每一步采样前把不可能构成合法输出的 token 直接屏蔽掉，得到一张 0/1 mask，把非法 token 的分数置为负无穷，再做常规采样[^structured-output]。难点在于语法是字符级的、词表是 token 级的：一个 token 可能对应多个字符、跨过多个语法节点，也可能一个汉字被拆成多个字节级 token，所以实现上通常预先把解析状态与词表做笛卡尔积，编译成 token 级转移索引，运行时只查表[^structured-output]。

对字节级 BPE 来说，最典型的坑是「约束作用在字节层还是字符层」：UTF-8 下一个汉字占三字节，字节级词表可能把它拆成一到三个 token；按字符层约束而词表按字节切分，很容易出现「合法但无法生成」的死锁[^structured-output]。另外三类边界问题同样要处理：词表里存在冒号加引号、逗号加换行、右括号加右花括号这类复合 token，合法性必须按「token 展开后的字符串」判断；结束符、填充符、角色标记等特殊 token 必须显式处理，忘了允许结束符模型会一直生成到长度上限；JSON 允许任意空白、字符串内允许转义序列，规则写不全就会卡住或输出奇怪的空白[^structured-output]。

代价方面：文法只在首次使用时编译一次，首 token 时间基本不变，但每 token 要多做一次合法性查表，单步略慢、长输出时累计可观；约束还会裁掉模型「本来想说的」路径，复杂 schema 下输出会变得生硬[^structured-output]。

# 排查入口

1. **核对分词器与模型是否配套**：检查词表大小是否与配置一致、特殊 token 编号是否与模型文档一致[^tokenizer-bpe]。从不同来源下载 config、权重和 tokenizer 时版本对不上，编号语义就变了。
2. **不要跨模型直接比较 token 数**：两个模型处理同一段文本的 token 数可能差三成，价格、上下文占用、吞吐都必须按各自分词器换算，不能拿字符数代替[^tokenizer-bpe]。
3. **用对应分词器实测而不是套经验值**：经验上英文约每 token 四字符，中文常见是每 token 一到一个半汉字（取决于词表），代码与 JSON 因为符号多会更碎；这些只是量级参考，真实数字必须用对应分词器实测——把典型输入（系统提示、用户问题、检索到的长文档、工具返回的 JSON）各跑一遍，得到自己的分布，再据此设预算[^tokenizer-bpe]。估算方法见 [token 数估算](../concept/token-count-estimation.md)。
4. **检查特殊 token 与嵌入矩阵是否对齐**：往词表里加 token 必须同步扩展嵌入与输出层，否则编号越界或随机初始化[^tokenizer-bpe]。
5. **升级分词器等同于换模型**：必须重跑评测，不能默认兼容[^tokenizer-bpe]。
6. **约束解码前先确认约束粒度与分词器粒度一致**：字节级词表要按 token 展开后的字节串判断合法性，并显式允许结束符、空白与转义序列，否则中文容易卡在「合法但无法生成」的死锁上[^structured-output]。具体做法见[约束解码](../concept/constrained-decoding.md)。

[^tokenizer-bpe]: 07-arch-tokenizer.md，「字节级 BPE 的基本流程」「词表大小的影响」「不匹配的坑」「token 计费与长度估算」「实践建议」各节。
[^structured-output]: 37-infer-structured-output.md，「基本原理」「tokenizer 边界问题」「代价与缓解」各节。
