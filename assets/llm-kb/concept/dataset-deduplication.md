---
type: Concept
title: 训练数据去重（精确与近似）
description: 用 URL 归一化与文档哈希做精确去重，用 MinHash 加 LSH 或后缀数组做近似去重，并强调段落级去重常比文档级更有效；补充训练中通过成员推断类指标或逐样本 loss 分布监控重复内容记忆程度。
tags:
  - 预训练数据
  - 去重
  - MinHash
  - 数据流水线
  - 合成数据
  - 记忆监控
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:47:45+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:10:31+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:05+08:00
x-wiki-brain-content-hash: sha256:574cbbc7dc6e4bd864f3ab093d254857d305ff1747c1c99ca42edd5e6716096a
sources:
  - id: synth-data-repetition
    resource: /raw/17-pretrain-synthetic-data.md
    title: 17-pretrain-synthetic-data.md
  - id: pretrain-data-pipeline
    resource: /raw/11-pretrain-data-pipeline.md
    title: 11-pretrain-data-pipeline.md
---

# 训练数据去重（精确与近似）

去重是预训练数据流水线中介于质量过滤与去污染之间的一个阶段，目标是把重复文本从训练集中剔除[^pretrain-data-pipeline]。

# 现象

重复数据的危害不只是浪费算力：它会让模型过度记忆少数样本，并放大其中的错误[^pretrain-data-pipeline]。

重复并不总以「整篇文档一模一样」的形式出现。同一篇内容常被多处转载与拼接，因此跨文档的模板化重复是更隐蔽的一类，只做文档级去重会漏掉它[^pretrain-data-pipeline]。

在合成数据加入之后，重复的危害还会叠加同质化：合成数据往往共享同一套句式与论证结构，模型能力看起来提升，实际泛化变差；原文把「做去重与多样性度量」列为缓解同质化的手段之一[^synth-data-repetition]。

# 可能原因

重复的来源与采集层直接相关：网页抓取（以 Common Crawl 为代表的大规模快照）会天然包含同一内容的多份转载与镜像，而正文抽取后拼接、模板化页面又会制造跨文档的重复片段[^pretrain-data-pipeline]。

合成数据引入了新的重复来源：同一提示模板、同一生成模型反复产出的样本天然同质化，若再与真实语料中的转载重复叠加，重复检测的负担更重[^synth-data-repetition]。

因此去重需要区分两种粒度：

- 文档级：识别整篇相同或高度相似的文档。
- 段落级：识别跨文档重复的段落与模板片段。原文指出，段落级去重往往比文档级更有效[^pretrain-data-pipeline]。

# 排查入口

按「先精确、后近似、再段落级」的顺序进入：

1. 精确去重：用 URL 归一化与文档哈希[^pretrain-data-pipeline]。
2. 近似去重（集合相似度路线）：用 MinHash 加 LSH，以 n-gram 集合的 Jaccard 相似度判定[^pretrain-data-pipeline]。
3. 近似去重（子串路线）：直接用后缀数组找长公共子串[^pretrain-data-pipeline]。
4. 段落级去重：把粒度从文档下沉到段落，处理转载与拼接造成的重复[^pretrain-data-pipeline]。
5. 训练中监控：训练前去重只是第一层，第二层是观察模型对重复内容的记忆程度，可用成员推断类指标或逐样本 loss 分布——若某批样本 loss 异常低，说明它已被记住[^synth-data-repetition]。

原文未给出 Jaccard 相似度、n-gram 长度或长公共子串长度的具体阈值。

需要与去污染区分开：去污染（decontamination）是从训练集中移除与评测集重叠的样本，常用 n-gram 重叠检测，命中阈值即剔除或屏蔽；不做这一步，评测分数会被系统性高估，而且难以事后发现[^pretrain-data-pipeline]。这部分见[评测集去污染](../concept/benchmark-decontamination.md)。

去重与清洗、配比同属一条流水线，上游的正文抽取与质量过滤决定了进入去重的文本形态，见[文本清洗与质量过滤](../concept/text-cleaning-quality-filtering.md)；只做文档级去重、忽略跨文档模板化重复，被原文列为常见误区之一，见[数据流水线常见误区](../concept/data-pipeline-pitfalls.md)。整条流水线的全貌见[预训练数据流水线：采集、清洗、去重、配比](../source/pretrain-data-pipeline.md)。

去重之外，重复训练本身也有收益递减问题：前几轮重复的收益接近新数据，之后迅速递减，因此「多训几轮」不能等同于「多几倍数据」，详见[数据重复](../concept/data-repetition.md)。合成数据的来源、自噬与多样性坍塌风险，以及重复检测的两层含义，见[合成数据与数据重复](../source/synthetic-data-repetition.md)。

[^pretrain-data-pipeline]: 预训练数据流水线：采集、清洗、去重、配比 —「去重：精确、近似与去污染」与「取舍与常见误区」两节
[^synth-data-repetition]: 合成数据与数据重复：收益、风险与检测 —「风险：自噬与多样性坍塌」与「数据重复：收益递减」两节
