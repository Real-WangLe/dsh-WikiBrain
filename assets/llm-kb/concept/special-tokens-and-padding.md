---
type: Concept
title: 特殊 token、对话模板与 padding
description: 序列起止、填充、角色标记等特殊符号的定义与对齐要求，以及解码器模型左侧 padding 和对话模板一致性的实践要点；补充约束解码需显式允许结束符并屏蔽控制 token。
tags:
  - 分词器
  - 特殊token
  - padding
  - 对话模板
  - 上下文管理
  - 约束解码
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:55:51+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:06:15+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:18+08:00
  - by: human:reviewer
    at: 2026-12-14T13:58:22+08:00
x-wiki-brain-content-hash: sha256:64554f9cf9783e76639126c00b6f8d1301380cb121267586892de5d3655d1e2f
sources:
  - id: structured-output
    resource: /raw/37-infer-structured-output.md
    title: 37-infer-structured-output.md
  - id: tokenizer-bpe
    resource: /raw/07-arch-tokenizer.md
    title: 07-arch-tokenizer.md
---

# 特殊 token、对话模板与 padding

# 基本定义

分词器除了把文本切成子词，还要定义一批特殊符号：序列起止、填充（padding）、角色/对话模板标记、工具调用标记等[^tokenizer-bpe]。这些符号本身也占用词表编号，因此与嵌入矩阵、输出层的维度直接绑定。

字节级 BPE 的编码过程是：把输入文本拆成字节，再按训练时记录的合并规则（merge rank）从优先级最高的规则开始贪心合并，得到 token 序列[^tokenizer-bpe]。字节级方案的好处是「没有未登录词」，任何字符都能用字节表示，不会出现 OOV 符号；代价是词表里会包含大量半个汉字的字节串与多字节 emoji 片段[^tokenizer-bpe]。

# 现象

特殊 token 与 padding 出问题时，症状通常很隐蔽，模型不一定报错：

- 对话模板与训练时不一致时，模型收到分布外的输入，表现为答非所问或格式错乱[^tokenizer-bpe]。
- 解码器模型的 padding 放错边时，生成会从 padding 之后开始，输出莫名截断[^tokenizer-bpe]。
- 特殊 token 编号与嵌入矩阵不对齐时，往词表里加 token 而未同步扩展嵌入与输出层，会出现编号越界或随机初始化[^tokenizer-bpe]。
- 分词器与模型不匹配时，模型不报错，只是答得很差[^tokenizer-bpe]。
- 在约束解码下，若没有显式允许结束符，模型会一直生成到长度上限；若放开了不该出现的控制 token，输出会混入控制符[^structured-output]。

# 可能原因

- **对话模板不一致**：模板里的角色标记、分隔符与训练时对不上[^tokenizer-bpe]。
- **padding 方向错误**：解码器模型的 padding 通常放在左侧，并配合 attention mask 使用；放错边就会导致上述截断现象[^tokenizer-bpe]。
- **词表扩展未同步**：新增特殊 token 后没有同步扩展嵌入与输出层[^tokenizer-bpe]。
- **分词器与模型版本错配**：从不同来源下载 config、权重和 tokenizer，版本对不上，编号语义随之改变[^tokenizer-bpe]。
- **跨模型直接比较 token 数**：两个模型处理同一段文本的 token 数可能差三成，价格、上下文占用、吞吐都必须按各自分词器换算，不能拿字符数代替[^tokenizer-bpe]。
- **约束解码未声明特殊 token**：结束符、填充符、角色标记没有被显式纳入允许集合，或控制 token 未被屏蔽[^structured-output]。

# 约束解码中的特殊 token

约束解码（constrained decoding）在每一步采样前，把不可能构成合法输出的 token 直接屏蔽掉，从生成过程上保证结果可解析[^structured-output]。它作用在 token 层面，因此特殊 token 必须显式处理：结束符、填充符、角色标记都要单独声明——忘了允许结束符，模型会一直生成到长度上限；放开了不该出现的控制 token，输出会混入控制符[^structured-output]。

与分词边界相关的两个坑同样会在这里暴露：

- **token 跨结构字符**：词表里存在诸如冒号加引号、逗号加换行、右括号加右花括号这类复合 token，判断合法性必须按「token 展开后的字符串」而非单个字符[^structured-output]。
- **多字节编码**：UTF-8 下一个汉字占三字节，字节级词表可能把它拆成一到三个 token；约束作用在字节层还是字符层，会直接决定中文内容能否正常生成——按字符层约束而词表按字节切分，很容易出现「合法但无法生成」的死锁[^structured-output]。

此外，JSON 允许任意空白、字符串内允许转义序列，规则写不全就会出现「合法但空格奇怪」或者直接卡住[^structured-output]。

# 排查入口

1. 核对对话模板：确认角色标记、分隔符与训练时使用的模板一致[^tokenizer-bpe]。
2. 核对 padding 方向与 attention mask：解码器模型按左侧 padding 检查，确认生成不是从 padding 之后开始[^tokenizer-bpe]。
3. 核对特殊 token 编号：检查词表大小是否与配置一致、特殊 token 编号是否与模型文档一致[^tokenizer-bpe]。
4. 核对词表与嵌入层维度：新增 token 时确认嵌入与输出层已同步扩展[^tokenizer-bpe]。
5. 用对应分词器实测 token 数：经验上英文约每 token 四字符，中文常见是每 token 一到一个半汉字（取决于词表），代码与 JSON 因为符号多会更碎；这些只是量级参考，真实数字必须用对应分词器实测[^tokenizer-bpe]。
6. 按 token 而非字符做预算与截断：给系统提示、历史对话、检索内容、输出各留固定配额，并对超长文档做分块[^tokenizer-bpe]。
7. 检查约束解码的允许集合：确认结束符已显式允许、控制 token 已屏蔽，并确认约束作用在字节层还是字符层与词表切分方式匹配[^structured-output]。

相关页面：[约束解码](../concept/constrained-decoding.md)、[分词器与模型不匹配](../concept/tokenizer-model-mismatch.md)、[因果解码器](../concept/causal-decoder.md)。

[^tokenizer-bpe]: 07-arch-tokenizer.md，「特殊 token 与 padding」「不匹配的坑」「token 计费与长度估算」「字节级 BPE 的基本流程」各节
[^structured-output]: 37-infer-structured-output.md，「基本原理」「tokenizer 边界问题」各节
