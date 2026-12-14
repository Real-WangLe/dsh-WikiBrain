---
type: Concept
title: 分词器与模型不匹配
description: config、权重与 tokenizer 版本不一致导致编号语义变化，症状隐蔽，需核对词表大小与特殊 token 编号。
tags:
  - 分词器
  - BPE
  - 词表
  - 故障模式
  - 部署
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:55:51+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:20+08:00
x-wiki-brain-content-hash: sha256:8834fa375bcbb9ca8be837b98e2d4c2a64a4c6e75d043eb6f78d4b7a6b7b3bf4
sources:
  - id: tokenizer-bpe
    resource: /raw/07-arch-tokenizer.md
    title: 07-arch-tokenizer.md
---

# 分词器与模型不匹配

## 现象

最常见的生产事故是「分词器与模型不匹配」：从不同来源下载了 config、权重和 tokenizer，版本对不上，编号语义就变了[^tokenizer-bpe]。

这类故障的症状通常很隐蔽——模型不报错，只是答得很差[^tokenizer-bpe]。因为分词器决定了文本被切成多少段、每段对应哪个编号，编号一旦错位，模型收到的输入在语义上已经偏移，但张量形状完全合法，推理链路不会抛出任何异常[^tokenizer-bpe]。

与之相邻的一个坑是把不同模型的 token 数直接比较：两个模型处理同一段文本的 token 数可能差三成，价格、上下文占用、吞吐都必须按各自分词器换算，不能拿字符数代替[^tokenizer-bpe]。

## 可能原因

- **三件套来源不一致**：config、权重、tokenizer 分别来自不同仓库或不同版本，词表编号与嵌入矩阵不再对应[^tokenizer-bpe]。
- **词表大小与配置不符**：词表大小 V 与配置里声明的值不一致，嵌入矩阵（V × d）与输出层的维度对不上实际词表[^tokenizer-bpe]。
- **特殊 token 编号错位**：特殊 token 的编号要和嵌入矩阵对齐；往词表里加 token 必须同步扩展嵌入与输出层，否则编号越界或随机初始化[^tokenizer-bpe]。
- **对话模板不匹配**：模板里的角色标记、分隔符如果对不上，模型会收到分布外的输入，表现为答非所问或格式错乱[^tokenizer-bpe]。
- **升级分词器未重跑评测**：升级分词器等同于换模型，必须重跑评测，不能默认兼容[^tokenizer-bpe]。

## 排查入口

1. **核对词表大小**：检查词表大小是否与配置一致[^tokenizer-bpe]。
2. **核对特殊 token 编号**：检查特殊 token 编号是否与模型文档一致[^tokenizer-bpe]。
3. **核对对话模板**：确认模板中的角色标记与分隔符与训练时一致，避免分布外输入[^tokenizer-bpe]。
4. **检查 padding 方向**：解码器模型的 padding 通常放在左侧并配合 attention mask 使用，放错边会让生成从 padding 之后开始，输出莫名截断[^tokenizer-bpe]。
5. **用实测 token 数验证**：写一个脚本，把典型输入（系统提示、用户问题、检索到的长文档、工具返回的 JSON）各跑一遍，得到自己的分布，再据此设预算[^tokenizer-bpe]。经验上英文约每 token 四字符，中文常见是每 token 一到一个半汉字（取决于词表），代码与 JSON 因为符号多会更碎，这些只是量级参考，真实数字必须用对应分词器实测[^tokenizer-bpe]。
6. **把 token 计数做成可观测指标**：在服务里把「token 计数」做成可观测指标，便于发现成本异常[^tokenizer-bpe]。

相关细节见 [特殊 token 与 padding](../concept/special-tokens-and-padding.md) 与 [token 计数与长度估算](../concept/token-count-estimation.md)。

[^tokenizer-bpe]: 07-arch-tokenizer.md，「不匹配的坑」「特殊 token 与 padding」「token 计费与长度估算」「实践建议」各节。
