---
type: Concept
title: GraphRAG 建图：抽取、消歧与溯源
description: GraphRAG 建图流程为文档→实体与关系抽取（大模型输出结构化三元组）→实体消歧与合并→写入图存储→为节点与边保留原文出处；抽取质量是天花板，schema 需先枚举关系类型并用多次抽取取交集做一致性过滤。
tags:
  - GraphRAG
  - 知识图谱
  - 建图
  - 实体消歧
  - 溯源
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:53:12+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:07+08:00
x-wiki-brain-content-hash: sha256:d44457965f7562f4d58a05c396ab6b56ccf03703c2d50c35af6a2ff309e28f70
sources:
  - id: rag-graphrag
    resource: /raw/64-rag-graphrag.md
    title: 64-rag-graphrag.md
---

# GraphRAG 建图：抽取、消歧与溯源

## 现象

- 建图流程大致是：文档 → 实体与关系抽取（通常由大模型完成，输出结构化的三元组）→ 实体消歧与合并 → 写入图存储 → 为每个节点与边保留原文出处[^rag-graphrag]。
- 抽取质量是天花板：模型容易漏抽、把修饰语当成实体、在长文档里前后不一致[^rag-graphrag]。
- 实体不合并会稀释图：「大模型」「LLM」「基础模型」若不合并，同一概念被多个节点分摊，社区划分也会失真[^rag-graphrag]。
- 图一旦出错，没有出处就无法回溯修正，只能全量重建[^rag-graphrag]。
- 摘要层是模型的二次创作，错误会被放大且难以察觉，因此摘要必须挂回原始节点，回答时能下钻到具体段落，而不是只信任摘要[^rag-graphrag]。

## 可能原因

- 抽取本身是个结构化输出任务，schema 设计直接决定成败；让模型自由发明谓词，比先枚举关系类型不稳定得多[^rag-graphrag]。
- 缺少一致性过滤：同一批文档建议多次抽取取交集，用一致性过滤明显不可靠的三元组[^rag-graphrag]。
- 实体类型未先枚举固定（人、组织、产品、条款等），交给模型自由发挥[^rag-graphrag]。
- 未为每个节点保留原文锚点，导致人工核对与引用无从下手[^rag-graphrag]。
- 一上来就铺全量文档建图，而不是先做领域样板验证[^rag-graphrag]。

## 排查入口

1. 查 schema：关系类型是否已枚举成有限集合（属于、依赖、引用、替代…），而不是让模型自由发明谓词[^rag-graphrag]。
2. 查一致性：同一批文档是否做了多次抽取取交集，明显不可靠的三元组是否被过滤[^rag-graphrag]。
3. 查消歧合并：同义实体（如「大模型」「LLM」「基础模型」）是否已合并，社区划分是否因此失真[^rag-graphrag]。
4. 查溯源：每个节点与边是否保留原文出处（这句话来自哪份文档的哪一段），摘要是否能下钻回原始节点[^rag-graphrag]。
5. 查落地节奏：是否先做一个领域样板——抽几百条实体、人工核一遍准确率，再验证查询是否真的比向量检索更好；样板不成立就不要铺开全量[^rag-graphrag]。
6. 查建图范围：是否只对核心实体建图、其余走向量，而不是一开始就建全图[^rag-graphrag]。

建图之后的下游环节见 [GraphRAG 社区检测与摘要](../concept/graphrag-community-summarization.md)；是否值得建图见 [GraphRAG 成本与适用判断](../concept/graphrag-cost-and-fit.md)；抽取阶段的结构化输出约束见 [约束解码](../concept/constrained-decoding.md)；建图在整体链路中的位置见 [RAG 流程与各阶段](../concept/rag-pipeline-and-stages.md)。

[^rag-graphrag]: 64-rag-graphrag.md，「建图：抽取、消歧与溯源」「社区检测与摘要」「实践建议」各节。
