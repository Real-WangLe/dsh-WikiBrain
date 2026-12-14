---
type: Source
title: GraphRAG：知识图谱增强检索（资料摘要）
description: 一份讲 GraphRAG 的资料：用大模型抽取实体与关系建图、实体消歧与出处保留、社区检测与层次化摘要、图检索与向量检索的组合与路由，以及索引/更新/查询三类成本与落地节奏。
tags:
  - GraphRAG
  - 知识图谱
  - 检索增强
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:53:12+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:01:00+08:00
x-wiki-brain-content-hash: sha256:0c2773d62eb84f546295c684c15bdace9b7c5be93072a54e8bd1193cd054ea4a
sources:
  - id: rag-graphrag
    resource: /raw/64-rag-graphrag.md
    title: 64-rag-graphrag.md
---

# GraphRAG：知识图谱增强检索（资料摘要）

## 资料信息

- 原始文件：`/raw/64-rag-graphrag.md`，本页为对该资料的摘要与拆解[^rag-graphrag]。
- 版本、作者、生效日期：原文未给出。
- 资料定位：介绍 GraphRAG 的基本思路——先用模型从文档中抽取实体与关系、构建知识图谱，再在图上做检索与摘要的检索增强方案[^rag-graphrag]。
- 它针对的是向量检索答不了的一类问题：跨文档的关联、对整体内容的概括、以及需要沿关系走多跳的提问[^rag-graphrag]。

## 覆盖范围

**讲了什么**

- 建图流程：文档、实体与关系抽取（通常由大模型完成，输出结构化三元组）、实体消歧与合并、写入图存储、为每个节点与边保留原文出处；并强调抽取质量是天花板，必须保留 provenance 才能回溯修正[^rag-graphrag]。详见 [GraphRAG 知识图谱构建](../concept/graphrag-knowledge-graph-construction.md)。
- 社区检测与摘要：用社区检测算法把图切成不同粒度的社区，再为每个社区生成摘要，查询时在摘要上做 map-reduce 式汇总，回答「这批文档整体在讲什么」这类全局问题；同时指出摘要属于模型的二次创作，必须挂回原始节点以便下钻[^rag-graphrag]。详见 [GraphRAG 社区检测与层次化摘要](../concept/graphrag-community-summarization.md)。
- 检索组合：生产中很少「只用图」，常见做法是向量或 BM25 先定位段落、识别实体、在图上扩展邻居（一跳或两跳），再把子图序列化进上下文；也可按问题类型路由到局部检索与全局检索两条路径[^rag-graphrag]。详见 [GraphRAG 检索组合与路由](../concept/graphrag-retrieval-composition.md)。
- 成本与图质量：索引期抽取成本、更新成本、查询期子图膨胀三类成本，以及「先用普通 RAG 跑评测集、看失败样本里有多少是缺关联」的判断方法[^rag-graphrag]。详见 [GraphRAG 成本与适用性](../concept/graphrag-cost-and-fit.md)。
- 实践建议：从小图开始、实体类型先枚举固定、为每个节点保留原文锚点、抽取阶段用固定 schema 加校验；落地节奏建议先做一个领域样板（抽几百条实体、人工核准确率）再决定是否铺开[^rag-graphrag]。详见 [GraphRAG 落地检查清单](../procedure/graphrag-adoption-checklist.md)。
- 与普通 RAG 的边界：资料把 GraphRAG 的收益点明确限定在关系型提问与全局概括上，若关系型提问占比很低，投入大概率收不回来[^rag-graphrag]。详见 [RAG 的适用边界](../concept/rag-fit-boundaries.md)。

**没讲什么**

- 具体实现代码、图数据库选型、schema 字段定义：原文未给出。
- 任何量化评测结果、准确率数字、成本金额或耗时：原文未给出。
- 社区检测算法的具体名称与参数、摘要生成的提示词：原文未给出。
- 延伸阅读仅列出三篇文献标题（From Local to Global: A Graph RAG Approach to Query-Focused Summarization、LightRAG、HippoRAG），未展开内容[^rag-graphrag]。

[^rag-graphrag]: 64-rag-graphrag.md（GraphRAG：知识图谱增强检索）全文。
