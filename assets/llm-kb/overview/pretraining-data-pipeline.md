---
type: Overview
title: 预训练数据流水线总览
description: 从采集许可到清洗、去重、去污染、配比与退火的阅读主线，串起数据工程的关键取舍；补充合成数据来源与风险、数据重复训练收益递减及重复检测的阅读入口。
tags:
  - 预训练数据
  - 数据工程
  - 去重
  - 去污染
  - 数据配比
  - 合成数据
  - 数据重复
  - 模型自噬
  - 总览
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:47:45+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:10:31+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:21+08:00
x-wiki-brain-content-hash: sha256:a11df0339fe438e2c331fe02d1dab133ee057c2cab85630125c1652d16522b0f
sources:
  - id: synth-data-repetition
    resource: /raw/17-pretrain-synthetic-data.md
    title: 17-pretrain-synthetic-data.md
  - id: pretrain-data-pipeline
    resource: /raw/11-pretrain-data-pipeline.md
    title: 11-pretrain-data-pipeline.md
---

# 预训练数据流水线总览

预训练数据流水线负责把海量原始文本变成可训练的 token 序列，一般分为采集、正文抽取、质量过滤、去重、去污染、配比与打包几个阶段[^pretrain-data-pipeline]。它决定模型「见过什么」，在算力之外常常是同等规模模型能力差异的主要来源：同一套架构与相近算力，换一套数据配方，最终效果可能差出一档[^pretrain-data-pipeline]。因此本页把各环节串成一条阅读主线，按流水线顺序往下走。

# 排查主线

1. 先看这份资料的原始摘要与覆盖范围：[预训练数据流水线（资料）](../source/pretrain-data-pipeline.md)，确认它讲了哪些阶段、没讲哪些细节[^pretrain-data-pipeline]。
2. 从流水线最上游开始：[采集来源与许可边界](../concept/data-collection-licensing.md)。网页抓取、代码仓库、书籍论文、百科问答、多语语料的许可差异很大，通行做法是为每条记录保留来源 URL、抓取时间与许可证标签，形成可追溯元数据；许可不清的来源宁可不收[^pretrain-data-pipeline]。这一层缺失，后面再精细的清洗也补不回来[^pretrain-data-pipeline]。
3. 进入正文抽取与质量过滤：[文本清洗与质量过滤](../concept/text-cleaning-quality-filtering.md)。先做正文抽取去掉导航、广告、模板与脚注，再用 fastText、CLD3 一类轻量分类器打语言标签分流；质量过滤分启发式规则（过短、符号与数字占比过高、重复行或重复 n-gram 比例过高、命中垃圾词表、标点缺失）与模型打分（高质量 vs 低质量二分类器按分位截断，或用小型语言模型困惑度筛选）两层[^pretrain-data-pipeline]。
4. 处理重复：[数据集去重](../concept/dataset-deduplication.md)。精确去重用 URL 归一化与文档哈希，近似去重常用 MinHash 加 LSH 以 n-gram 集合的 Jaccard 相似度判定，或直接用后缀数组找长公共子串；段落级去重往往比文档级更有效，因为同一篇内容常被多处转载与拼接[^pretrain-data-pipeline]。重复数据不只是浪费算力，还会让模型过度记忆少数样本并放大其中的错误[^pretrain-data-pipeline]。
5. 单独处理评测泄漏：[评测集去污染](../concept/benchmark-decontamination.md)。去污染是从训练集中移除与评测集重叠的样本，常用 n-gram 重叠检测，命中阈值即剔除或屏蔽；不做这一步，评测分数会被系统性高估，而且难以事后发现[^pretrain-data-pipeline]。
6. 决定各领域权重与收尾课程：[数据配比与退火](../concept/data-mixture-and-annealing.md)。配比指网页、代码、数学、多语、书籍等领域的采样权重，常见做法是用小规模代理模型做配比搜索（例如 DoReMi 一类方法）再迁移到大模型；退火则是在训练最后一段把学习率衰减到接近零，同时调高高质量语料权重[^pretrain-data-pipeline]。
7. 最后对照常见误区自查：[数据流水线常见误区](../concept/data-pipeline-pitfalls.md)。清洗并非越狠越好（过滤过严会让语料偏向百科腔，损失口语与长尾知识）、不能只做文档级去重而忽略跨文档的模板化重复、配比不能一次定死而不做小规模消融[^pretrain-data-pipeline]。
8. 人类语料不够时，转向合成数据：[合成数据](../concept/synthetic-data.md)。高质量人类语料接近枯竭时，合成数据成了继续扩张数据规模的主要手段，主要来源有四类——强模型生成（用能力更强的模型或同一模型的不同采样产出文本、指令、推理过程，本质是蒸馏）、改写与回译（换风格、换语言、换难度，扩充表达多样性而不增加事实来源）、程序化构造（代码用执行结果验证、数学题用求解器校验、工具调用轨迹用环境回放，自带正确性信号）、自举式自我对话与自我批判（多用于指令跟随与推理）[^synth-data-repetition]。收益集中在补稀缺领域（法律、医学、特定编程范式、长尾语言）、格式对齐与可控难度三处[^synth-data-repetition]。风险同样明确：用模型自己的输出继续训练会反复强化高概率模式、削掉分布尾部，形成[模型自噬](../concept/model-collapse.md)，在纯合成、无真实数据锚定的循环里尤其明显；生成模型自信编造的内容一旦进入训练集会被后续模型以更高置信度复述且难以溯源；合成数据共享同一套句式与论证结构还会造成同质化，能力看似提升而泛化变差[^synth-data-repetition]。缓解手段是混入足量真实数据、保留多来源多模型生成、做去重与多样性度量[^synth-data-repetition]。
9. 数据受限时评估重复训练：[数据重复](../concept/data-repetition.md)。经验规律是前几轮重复的收益接近新数据，之后迅速递减；重复到一定程度后继续增加 epoch 几乎不再降低损失，甚至因过拟合而变差，原文未给出具体轮数阈值[^synth-data-repetition]。因此「多训几轮」不能等同于「多几倍数据」，预算规划应按打折后的有效数据量计算[^synth-data-repetition]。重复检测有两层含义：训练前去重（避免同一文档在语料中多次出现，见第 4 步）与训练中监控模型对重复内容的记忆程度，后者可用成员推断类指标或逐样本 loss 分布观察——某批样本 loss 异常低说明它已被记住[^synth-data-repetition]。
10. 合成数据还要单独过一遍合规与可追溯：用某个模型生成的内容去训练另一个模型，可能触及原模型的服务条款；用受版权文本改写出的数据，其衍生性质也不清晰[^synth-data-repetition]。工程上建议为每条合成数据记录生成模型、生成时间、提示模板版本与来源语料，形成可追溯链条；对外发布时明确标注合成比例，这既是合规要求，也是出问题时定位污染源的前提[^synth-data-repetition]。

贯穿整条主线的一条实践建议：每条规则都可单独开关并统计产出率；任何阈值先在固定的小验证集上看困惑度与下游代理任务，再决定是否推广；把数据版本号写进训练配置，否则结果无法复现[^pretrain-data-pipeline]。

# 相关页面

- [预训练数据流水线（资料）](../source/pretrain-data-pipeline.md)
- [采集来源与许可边界](../concept/data-collection-licensing.md)
- [文本清洗与质量过滤](../concept/text-cleaning-quality-filtering.md)
- [数据集去重](../concept/dataset-deduplication.md)
- [评测集去污染](../concept/benchmark-decontamination.md)
- [数据配比与退火](../concept/data-mixture-and-annealing.md)
- [数据流水线常见误区](../concept/data-pipeline-pitfalls.md)
- [合成数据与数据重复（资料）](../source/synthetic-data-repetition.md)
- [合成数据](../concept/synthetic-data.md)
- [模型自噬](../concept/model-collapse.md)
- [数据重复](../concept/data-repetition.md)

[^pretrain-data-pipeline]: 11-pretrain-data-pipeline.md（预训练数据流水线：采集、清洗、去重、配比）
[^synth-data-repetition]: 17-pretrain-synthetic-data.md（合成数据与数据重复：收益、风险与检测）
