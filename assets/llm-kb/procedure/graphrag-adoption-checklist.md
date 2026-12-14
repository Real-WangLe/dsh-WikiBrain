---
type: Procedure
title: GraphRAG 落地检查清单：小图起步与领域样板
description: 从只对核心实体建图、实体类型先枚举固定、为节点保留原文锚点、抽取用固定 schema 加校验开始，先做一个领域样板并人工核对抽取准确率，确认查询确实优于向量检索后再铺开全量。
tags:
  - GraphRAG
  - 知识图谱
  - 检索增强
  - 落地检查清单
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:53:12+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:14+08:00
x-wiki-brain-content-hash: sha256:a0ed3e6e2cd2dd5befd8bf5244784a72b0589753e218038d4249948cf75842d8
sources:
  - id: rag-graphrag
    resource: /raw/64-rag-graphrag.md
    title: 64-rag-graphrag.md
---

# GraphRAG 落地检查清单：小图起步与领域样板

# 适用条件

- 已有可用的普通 RAG 基线，并且评测集上出现了「缺关联」而非「缺段落」的失败样本；若关系型提问占比很低，GraphRAG 的投入大概率收不回来[^rag-graphrag]。
- 需要回答跨文档关联、整体概括、或沿关系走多跳的问题，这类问题是向量检索的结构性短板[^rag-graphrag]。
- 团队能承担索引期抽取成本、更新成本与查询期子图膨胀这三类成本[^rag-graphrag]。

# 步骤

1. 先用普通 RAG 跑一版评测集，统计失败样本里有多少属于「缺关联」而不是「缺段落」，据此判断是否值得上 GraphRAG[^rag-graphrag]。
2. 从小图开始：只对核心实体建图，其余内容继续走向量检索[^rag-graphrag]。
3. 实体类型先枚举固定（人、组织、产品、条款等），不要交给模型自由发挥[^rag-graphrag]。
4. 关系类型同样先枚举成有限集合（属于、依赖、引用、替代等），用固定 schema 约束抽取，并加校验，比事后修补划算[^rag-graphrag]。
5. 为每个节点与边保留原文锚点（provenance），记录这句话来自哪份文档的哪一段，方便人工核对与引用[^rag-graphrag]。
6. 做实体消歧与合并，把「大模型」「LLM」「基础模型」这类同义表述归并，避免同一概念被多个节点稀释、社区划分失真[^rag-graphrag]。
7. 同一批文档做多次抽取取交集，用一致性过滤明显不可靠的三元组[^rag-graphrag]。
8. 先做一个领域样板：抽几百条实体，人工核一遍准确率[^rag-graphrag]。
9. 在样板上验证查询是否真的比向量检索更好；样板不成立就不要铺开全量[^rag-graphrag]。
10. 样板成立后再铺开全量，并按需组合检索路径：向量或 BM25 先定位段落，识别实体后在图上扩展一跳或两跳邻居，把子图序列化进上下文[^rag-graphrag]。

# 注意

- 抽取质量是天花板：模型容易漏抽、把修饰语当成实体、在长文档里前后不一致；图一旦出错，没有出处就无法回溯修正，只能全量重建[^rag-graphrag]。
- 社区摘要属于模型的二次创作，错误会被放大且难以察觉；摘要必须挂回原始节点，回答时能下钻到具体段落，而不是只信任摘要[^rag-graphrag]。
- 索引期成本高：抽取要跑一遍全量文档，摘要还要再跑一遍；文档更新时社区与摘要需要增量维护[^rag-graphrag]。
- 若采用局部检索与全局检索两条路径按问题类型路由，路由本身需要一个分类步骤，判断错了比不路由更糟[^rag-graphrag]。
- 建图流程与消歧、溯源的细节见 [GraphRAG 知识图谱构建](../concept/graphrag-knowledge-graph-construction.md)；成本与适用性判断见 [GraphRAG 成本与适用性](../concept/graphrag-cost-and-fit.md)；图检索与向量检索的组合方式见 [GraphRAG 检索组合](../concept/graphrag-retrieval-composition.md)；通用 RAG 侧的落地检查见 [RAG 落地检查清单](../procedure/rag-implementation-checklist.md)。

[^rag-graphrag]: 64-rag-graphrag.md，《GraphRAG：知识图谱增强检索》全文（建图、社区检测与摘要、图检索与向量检索的组合、成本与图质量、实践建议各节）。
