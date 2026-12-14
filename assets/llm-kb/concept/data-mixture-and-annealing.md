---
type: Concept
title: 数据配比与退火阶段
description: 按领域设置采样权重，可用小规模代理模型搜索配比，并在训练末期提高高质量语料权重做退火。
tags:
  - 预训练数据
  - 数据配比
  - 退火
  - 课程学习
  - DoReMi
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:47:45+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:04+08:00
x-wiki-brain-content-hash: sha256:ebb55770e43f976b3f370de01144de2a7f15003a6a6cf2fe386becb53b475b20
sources:
  - id: pretrain-data-pipeline
    resource: /raw/11-pretrain-data-pipeline.md
    title: 11-pretrain-data-pipeline.md
---

# 数据配比与退火阶段

## 现象

配比指各领域（网页、代码、数学、多语、书籍）的采样权重，它决定模型在训练中「读到多少什么」[^pretrain-data-pipeline]。权重对最终结果影响明显：同一套架构与相近算力，换一套数据配方，最终效果可能差出一档，因此数据工程值得单独当成一门学问[^pretrain-data-pipeline]。

课程（curriculum）则更多体现在训练末期：不少实现会在最后一段把学习率衰减到接近零，同时把高质量语料（精选网页、教材式文本、代码）的权重调高，即所谓退火（annealing）阶段，让模型在收尾时「多读好书」[^pretrain-data-pipeline]。

## 可能原因

配比之所以不能凭直觉定，是因为领域权重与下游能力之间的映射并不直观，需要实验来测[^pretrain-data-pipeline]。常见做法是用小规模代理模型做配比搜索（例如 DoReMi 一类方法），再把结论迁移到大模型，而不是凭直觉定比例[^pretrain-data-pipeline]。

退火阶段之所以有效，原文给出的解释是让模型在收尾时多读高质量文本；原文未给出该阶段的具体步数占比、学习率衰减曲线或权重放大倍数[^pretrain-data-pipeline]。

配比一次定死、从不做小规模消融，是原文点名的误区之一[^pretrain-data-pipeline]。

## 排查入口

- 配比是否做过代理模型搜索或小规模消融，还是凭直觉定比例：见 [预训练数据流水线](../source/pretrain-data-pipeline.md)[^pretrain-data-pipeline]。
- 高质量语料（精选网页、教材式文本、代码）是否已在清洗阶段被保留下来，供退火阶段调高权重：见 [文本清洗与质量过滤](../concept/text-cleaning-quality-filtering.md)[^pretrain-data-pipeline]。
- 阈值与配比是否先在固定的小验证集上看困惑度与下游代理任务，再决定是否推广：见 [数据流水线常见误区](../concept/data-pipeline-pitfalls.md)[^pretrain-data-pipeline]。
- 数据版本号是否写进训练配置，否则结果无法复现[^pretrain-data-pipeline]。

[^pretrain-data-pipeline]: 预训练数据流水线：采集、清洗、去重、配比 —— 「配比与课程：领域权重与退火」「取舍与常见误区」两节
