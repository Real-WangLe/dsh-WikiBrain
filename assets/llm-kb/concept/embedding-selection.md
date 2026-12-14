---
type: Concept
title: Embedding 选型：语言、领域、维度与部署
description: 从语言覆盖、领域适配、向量维度与部署方式四个维度选 embedding，并用自有真实查询做 recall@k 小规模召回测试。
tags:
  - RAG
  - embedding
  - 向量检索
  - 选型
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:49:54+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:45+08:00
x-wiki-brain-content-hash: sha256:cebc19d1f58d30ac1ba8126ad774b3ebb5db2d7620b8a12a0c3f466cb56cca31
sources:
  - id: rag-chunking-embedding
    resource: /raw/62-rag-chunking-embedding.md
    title: 62-rag-chunking-embedding.md
---

# Embedding 选型：语言、领域、维度与部署

向量化（embedding）把文本映射成可比较的稠密向量，与切分一起构成 RAG 里最不性感、却最决定召回质量的部分：切错了，后面的重排与大模型都只能在错误的候选里挑选[^rag-chunking-embedding]。本页只谈选型与验证，切分策略与管道位置见 [RAG 管道与各阶段](../concept/rag-pipeline-and-stages.md)。

## 现象

- **检索完全失效**：查询侧与文档侧用了不同模型，或一边加了指令前缀一边没加。原文把这一条列为「常见低级错误」，并建议检索完全失效时先查它[^rag-chunking-embedding]。
- **榜单分数高、自家语料召回差**：通用模型在专业术语上会退化，通用榜单不能替代自有数据的验证[^rag-chunking-embedding]。
- **中文/多语言召回明显偏弱**：模型只在英文语料上训练，却指望迁移到中文[^rag-chunking-embedding]。
- **检索变糊、命中不聚焦**：chunk 太大时一块里混多个主题，向量被平均掉；这与切分策略强相关，判断 RAG 是否值得做见 [RAG 适用边界](../concept/rag-fit-boundaries.md)[^rag-chunking-embedding]。

## 可能原因

选型要按四个维度看[^rag-chunking-embedding]：

1. **语言**：是否真正覆盖中文与多语言；多语言场景要确认模型做过中文对齐，而不是只在英文语料上训练然后指望迁移[^rag-chunking-embedding]。
2. **领域**：通用模型在专业术语上是否退化[^rag-chunking-embedding]。
3. **维度**：越高越贵，存储与检索成本近似线性上升[^rag-chunking-embedding]。
4. **部署**：托管 API 还是本地推理[^rag-chunking-embedding]。

此外还有两个容易忽略的工程原因：

- **归一化与相似度口径不一致**：余弦相似度与内积在向量 L2 归一化之后是等价的；不归一化时，内积会偏好模长大的向量。工程上统一做 L2 归一化、再用内积索引，是最省心的做法[^rag-chunking-embedding]。
- **非对称处理用错**：有些模型要求文档侧原样编码、查询侧加一句任务说明（例如「为这个问题检索相关段落」）。用与不用要按模型文档来，混着试看起来是在调参，实际是在制造不稳定[^rag-chunking-embedding]。

## 排查入口

1. **先查一致性**：确认查询侧与文档侧是同一个模型、指令前缀处理一致，再谈调参[^rag-chunking-embedding]。
2. **做小规模召回测试**：选型不要只看通用榜单，用自己的一百到两百条真实查询做小规模召回测试，比较 recall@k，比看排行榜靠谱得多[^rag-chunking-embedding]。
3. **核对语言能力**：多语言场景确认模型做过中文对齐[^rag-chunking-embedding]。
4. **抽检切分产物**：切分上线前先人工抽看二十个 chunk，通常一眼就能看出问题；改切分必须重跑评测[^rag-chunking-embedding]。
5. **固化配置与元数据**：把切分规则写进管道配置并纳入版本管理，保证可回滚；每个 chunk 都要保留来源、标题路径、页码等元数据，后面的引用、过滤、权限控制全靠它[^rag-chunking-embedding]。

逐项可执行的检查动作见 [切分与向量化检查清单](../procedure/rag-chunking-embedding-checklist.md)，原文摘要与出处见 [切分与向量化：chunk 策略、embedding 选型（资料）](../source/rag-chunking-embedding.md)。

[^rag-chunking-embedding]: 62-rag-chunking-embedding.md，《切分与向量化：chunk 策略、embedding 选型》——「embedding 选型」「归一化与相似度」「实践建议」各节。
