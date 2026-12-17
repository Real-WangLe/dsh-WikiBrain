---
type: Source
title: RAG 基础：索引、检索、生成三阶段（资料摘要）
description: 一份讲 RAG 两段式流程、适用边界、三个常见误区以及与长上下文/微调取舍的资料摘要。
tags:
  - RAG
  - 检索增强生成
  - 资料摘要
  - 知识库架构
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:48:11+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:52+08:00
x-wiki-brain-content-hash: sha256:0827b763583afba6dc7ef1d24b2b20b17d3c2faabd64e0980df38209ea1ddeaa
sources:
  - id: rag-basics
    resource: /raw/61-rag-basics.md
    title: 61-rag-basics.md
---

# RAG 基础：索引、检索、生成三阶段（资料摘要）

# 资料信息

- 资料标题：RAG 基础：索引、检索、生成三阶段[^rag-basics]
- 原始文件：`/raw/61-rag-basics.md`[^rag-basics]
- 版本、作者、生效日期：原文未给出[^rag-basics]
- 资料性质：概念性说明与实践建议，非操作规范[^rag-basics]

# 覆盖范围

## 讲了什么

- RAG 的定义与它主要解决的三类问题：知识时效（训练截止之后的事实）、私有或长尾知识、答案需要可溯源；代价是系统从「一次模型调用」变成一条链路，出错点随之变多[^rag-basics]。
- 两段式流程：离线索引（采集文档、解析清洗、切分、向量化、写入向量库与倒排索引，并保留原文与元数据）与在线服务（查询改写、多路召回、融合与重排、组装上下文、生成、引用回填）[^rag-basics]。
- 核心判断：离线阶段决定上限，在线阶段只能逼近上限；工程投入应优先放在数据管道与切分上，而不是反复调提示词[^rag-basics]。
- 各环节职责划分：解析负责保真、切分负责粒度、索引负责可召回、融合与重排负责排序、上下文组装负责让模型看得懂、生成负责表达；排障要能指出问题落在哪一环[^rag-basics]。
- 适合与不适合的边界，以及一条简单判断标准：答案能基本从某一段文档里摘出来，RAG 就划算；需要模型自己推理、跨源对比或做算术，就要额外设计工具与校验[^rag-basics]。
- 三个常见误区：索引建好就自动保持新鲜；以为必须先上向量检索；以为文档灌得越多越准[^rag-basics]。
- 与长上下文、微调的取舍：长上下文不是 RAG 的替代品，常见分工是 RAG 缩小范围、长上下文容纳一次任务真正需要的完整材料；微调改变的是行为与风格，不是可靠的事实记忆，工程共识是「知识用检索，格式与语气用微调」[^rag-basics]。
- 实践建议：先建一个二十到五十条真实问题的评测集再调参；检索先保证「能召回」再谈精排；始终保留「检索不到就明说」的兜底路径；上线后持续收集失败样本回流评测集[^rag-basics]。

## 没讲什么

- 未给出具体的切分长度、召回条数、重排模型选型等参数，也未给出任何阈值或配置数值[^rag-basics]。
- 未给出向量库、embedding 模型或框架的具体型号与版本[^rag-basics]。
- 未给出评测集的具体构造方法与指标口径，只给出规模建议（二十到五十条真实问题）[^rag-basics]。
- 失败模式的完整清单不在本资料内，原文指向另一份资料《67-rag-failure-modes：RAG 常见失败模式与排查》[^rag-basics]。

## 本资料衍生的页面

- [RAG 两段式流程与各环节职责](../concept/rag-pipeline-and-stages.md)：离线索引与在线服务的分工，以及「离线决定上限」的推论[^rag-basics]。
- [RAG 适用与不适用边界](../concept/rag-fit-boundaries.md)：适合的文档类型与需要改走结构化查询或工具调用的场景[^rag-basics]。
- [RAG 三个常见误区](../concept/rag-common-pitfalls.md)：索引新鲜度、检索方式选择、文档堆量三个误区[^rag-basics]。
- [RAG 与长上下文、微调的取舍](../concept/rag-vs-long-context-and-fine-tuning.md)：RAG 缩小范围、长上下文容纳材料、微调管格式与语气[^rag-basics]。
- [RAG 实施检查清单](../procedure/rag-implementation-checklist.md)：从评测集、召回、兜底路径到失败样本回流的落地顺序[^rag-basics]。
- [迷失在中间（Lost in the Middle）](../concept/lost-in-the-middle.md)：长上下文下模型对中段信息利用率下降的现象，原文以此说明长上下文不能替代 RAG[^rag-basics]。

## 延伸阅读（原文列出）

- Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks[^rag-basics]
- Dense Passage Retrieval for Open-Domain Question Answering[^rag-basics]
- Lost in the Middle: How Language Models Use Long Contexts[^rag-basics]
- BEIR: A Heterogeneous Benchmark for Zero-shot Evaluation of Information Retrieval Models[^rag-basics]

[^rag-basics]: 61-rag-basics.md（RAG 基础：索引、检索、生成三阶段）
