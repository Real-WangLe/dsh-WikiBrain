---
type: Concept
title: GraphRAG 社区检测与层次化摘要
description: 用社区检测把图切成不同粒度的社区并为每个社区生成摘要，查询时在摘要上做 map-reduce 式汇总以回答全局概括类问题；代价是索引期多跑一遍全量文档、更新需增量维护，且摘要是模型的二次创作，必须挂回原始节点可下钻。
tags:
  - GraphRAG
  - 社区检测
  - 层次化摘要
  - 全局检索
  - RAG
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:53:12+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:04+08:00
x-wiki-brain-content-hash: sha256:3fc4f734cc5afe573ddcabe4a3b3b3ff7437e658fb60b1d3040a9615cbfbee23
sources:
  - id: rag-graphrag
    resource: /raw/64-rag-graphrag.md
    title: 64-rag-graphrag.md
---

# GraphRAG 社区检测与层次化摘要

## 现象

- GraphRAG 的标志性设计是**层次化聚类**：用社区检测算法把知识图谱切成不同粒度的社区，再为每个社区生成摘要[^rag-graphrag]。
- 查询时先在这些社区摘要上做 map-reduce 式的汇总，从而回答「这批文档整体在讲什么」这类全局概括问题[^rag-graphrag]。
- 它补的正是纯向量检索的结构性短板：top-k 检索只能返回若干局部片段，无法覆盖全貌[^rag-graphrag]。
- 与之并列的另一条路径是局部检索——以实体为中心取邻域；两条路径按问题类型路由，而路由本身需要一个分类步骤，判断错了比不路由更糟[^rag-graphrag]。局部检索与图扩展的具体组合方式见 [GraphRAG 图检索与向量检索的组合](../concept/graphrag-retrieval-composition.md)。

## 可能原因

- **为什么需要摘要层**：全局概括类问题要求覆盖全貌，而 top-k 片段天然是局部的，只能靠「先分社区、再逐层汇总」把覆盖面拉起来[^rag-graphrag]。
- **索引期成本**：抽取要跑一遍全量文档，摘要还要再跑一遍，索引期成本因此偏高[^rag-graphrag]。
- **更新成本**：文档更新时，社区与摘要需要增量维护，而不是一次建好就静止[^rag-graphrag]。
- **隐性风险**：摘要是模型的二次创作，错误会被放大且难以察觉[^rag-graphrag]。
- **社区划分失真的上游原因**：实体消歧不到位时，同一概念被多个节点稀释，社区划分也会失真（例如「大模型」「LLM」「基础模型」若不合并）[^rag-graphrag]。抽取与消歧环节见 [GraphRAG 知识图谱构建](../concept/graphrag-knowledge-graph-construction.md)。

## 排查入口

1. **先查摘要是否可下钻**：摘要必须挂回原始节点，回答时能下钻到具体段落，而不是只信任摘要[^rag-graphrag]。若摘要无法指回原文段落，应视为该层不可用。
2. **再查社区划分是否被脏节点稀释**：回到实体消歧与合并环节核对同义实体是否已合并，否则社区粒度与摘要主题都会跑偏[^rag-graphrag]。
3. **核对路由是否判错**：全局问题走了局部检索、或局部问题走了社区摘要，都会表现为「答非所问」；原文明确指出路由判断错了比不路由更糟[^rag-graphrag]。
4. **核对成本是否值得**：先用普通 RAG 跑一版评测集，看失败样本里有多少是「缺关联」而不是「缺段落」；若关系型提问占比很低，GraphRAG 的投入大概率收不回来[^rag-graphrag]。成本结构与适用性判断见 [GraphRAG 成本与适用性判断](../concept/graphrag-cost-and-fit.md)，与普通 RAG 的边界对比见 [RAG 的适用边界](../concept/rag-fit-boundaries.md)。
5. **落地前先做样板**：先抽几百条实体、人工核一遍准确率，再验证查询是否真的比向量检索更好；样板不成立就不要铺开全量，重建图的代价很实在[^rag-graphrag]。

[^rag-graphrag]: 64-rag-graphrag.md，「社区检测与摘要」「图检索与向量检索的组合」「成本与图质量」「实践建议」各节。
