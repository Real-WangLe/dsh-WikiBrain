---
type: Concept
title: GraphRAG 的成本与适用判断
description: GraphRAG 有三类成本：索引期抽取成本（与文档量线性相关且显著高于普通向量化）、更新成本（新增文档要重抽重连重摘要）、查询期子图膨胀；是否值得看普通 RAG 失败样本里「缺关联」而非「缺段落」的占比。
tags:
  - GraphRAG
  - RAG
  - 成本评估
  - 知识图谱
  - 选型
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:53:12+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:06+08:00
x-wiki-brain-content-hash: sha256:36cae79fd2ba035ad74e37a7192ef9d54bafa59ed23186f5fa0b2d80c202bdcb
sources:
  - id: rag-graphrag
    resource: /raw/64-rag-graphrag.md
    title: 64-rag-graphrag.md
---

# GraphRAG 的成本与适用判断

GraphRAG 指先用模型从文档中抽取实体与关系、构建知识图谱，再在图上做检索与摘要的检索增强方案；它针对的是向量检索答不了的一类问题：跨文档的关联、对整体内容的概括、以及需要沿关系走多跳的提问[^rag-graphrag]。本页只讨论「值不值得上」这一判断，建图与摘要的机制见关联页面。

# 现象

GraphRAG 的代价集中在三处，且都能在落地前预估[^rag-graphrag]：

1. **索引期抽取成本**：与文档量线性相关，且显著高于普通向量化。抽取要跑一遍全量文档，摘要还要再跑一遍[^rag-graphrag]。
2. **更新成本**：文档更新时社区与摘要需要增量维护；新增文档要重抽、重连、重摘要[^rag-graphrag]。
3. **查询期子图膨胀**：上下文容易被关系描述占满[^rag-graphrag]。

此外还有一层隐性风险：摘要是模型的二次创作，错误会被放大且难以察觉，因此摘要必须挂回原始节点，回答时能下钻到具体段落，而不是只信任摘要[^rag-graphrag]。

# 可能原因

成本之所以高，根源在抽取质量是天花板：模型容易漏抽、把修饰语当成实体、在长文档里前后不一致；图一旦出错，没有出处就无法回溯修正，只能全量重建[^rag-graphrag]。实体消歧不到位（例如「大模型」「LLM」「基础模型」不合并）会让同一概念被多个节点稀释，社区划分也随之失真[^rag-graphrag]。这些质量问题最终都转化为返工与重建成本。

反过来，如果业务里的关系型提问占比很低，GraphRAG 的投入大概率收不回来[^rag-graphrag]。

# 排查入口

判断是否值得的方法很直接：先用普通 RAG 跑一版评测集，看失败样本里有多少是「缺关联」而不是「缺段落」[^rag-graphrag]。

- 若失败样本以「缺段落」为主，问题在召回而非关系，应先按 [RAG 常见陷阱](../concept/rag-common-pitfalls.md) 与 [RAG 适用边界](../concept/rag-fit-boundaries.md) 排查。
- 若「缺关联」占比可观，再考虑建图，机制见 [GraphRAG 知识图谱构建](../concept/graphrag-knowledge-graph-construction.md) 与 [GraphRAG 社区检测与摘要](../concept/graphrag-community-summarization.md)。

落地节奏建议先做一个领域样板：抽几百条实体，人工核一遍准确率，再验证查询是否真的比向量检索更好；样板不成立就不要铺开全量，重建图的代价很实在[^rag-graphrag]。实践中也可从小图开始，只对核心实体建图，其余走向量，实体类型先枚举固定，并为每个节点保留原文锚点[^rag-graphrag]。

[^rag-graphrag]: 64-rag-graphrag.md，《GraphRAG：知识图谱增强检索》——「社区检测与摘要」「成本与图质量」「实践建议」各节。
