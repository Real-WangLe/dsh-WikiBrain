---
type: Concept
title: Embedding 相似度与归一化：余弦、内积与查询文档一致性
description: L2 归一化后余弦与内积等价；检索失效先查查询侧与文档侧模型或指令前缀是否一致，并注意非对称编码要求。
tags:
  - RAG
  - embedding
  - 相似度
  - 归一化
  - 检索召回
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:49:54+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:47+08:00
x-wiki-brain-content-hash: sha256:385840778506cc9a53be13c0602f787a8cb08784962266def7fa97a92c7d3557
sources:
  - id: rag-chunking-embedding
    resource: /raw/62-rag-chunking-embedding.md
    title: 62-rag-chunking-embedding.md
---

# Embedding 相似度与归一化：余弦、内积与查询文档一致性

# 现象

检索环节整体失效，或召回结果明显与查询无关：明明库里有对应内容，返回的候选却全是无关段落。这类问题常常不是切分或模型能力的问题，而是相似度计算方式与「查询侧 / 文档侧是否同构」的问题[^rag-chunking-embedding]。

另一种表现是排序被长文本压制：内容更长的 chunk 因为向量模长更大而排到前面，短小但精准的段落被挤下去。原文指出，不归一化时内积会偏好模长大的向量[^rag-chunking-embedding]。

# 可能原因

- **相似度度量与归一化不一致**：余弦相似度（cosine）与内积（dot product）在向量做 L2 归一化之后是等价的；不做归一化时两者行为不同，内积偏向模长大的向量[^rag-chunking-embedding]。
- **查询侧与文档侧用了不同模型**：原文把这一条称为「常见低级错误」，是检索完全失效时首先要查的原因[^rag-chunking-embedding]。
- **指令前缀不对称**：一边加了指令前缀、一边没加，同样会造成两侧向量不在同一空间[^rag-chunking-embedding]。
- **非对称编码要求被混用**：有些模型要求文档侧原样编码、查询侧加一句任务说明（例如「为这个问题检索相关段落」）；用与不用要按模型文档来，混着试看起来是在调参，实际是在制造不稳定[^rag-chunking-embedding]。
- **选型本身不适配**：语言覆盖（是否真正覆盖中文与多语言）、领域适配（通用模型在专业术语上是否退化）、维度成本、部署方式都会影响召回表现，只按通用榜单选型容易踩空[^rag-chunking-embedding]。

# 排查入口

1. **先统一归一化与度量**：工程上统一做 L2 归一化、再用内积索引，是原文认为最省心的做法[^rag-chunking-embedding]。
2. **核对两侧模型是否同一个**：检索完全失效时，先查查询侧与文档侧是否用了不同模型[^rag-chunking-embedding]。
3. **核对指令前缀是否一致**：确认两侧是否一边加了前缀一边没加；若模型要求非对称处理，则严格按模型文档执行，不要混着试[^rag-chunking-embedding]。
4. **用真实查询做小规模召回测试**：拿自己的一百到两百条真实查询比较 recall@k，比看排行榜靠谱得多；多语言场景要确认模型做过中文对齐，而不是只在英文语料上训练然后指望迁移[^rag-chunking-embedding]。
5. **回到上游确认切分没有污染向量**：chunk 太大时一块里混多个主题，向量被平均掉，检索变糊；常见量级是数百 token，中文上大约数百字，并保留一到两成重叠[^rag-chunking-embedding]。

相关页面：选型维度见 [Embedding 选型](../concept/embedding-selection.md)；同类问题汇总见 [RAG 常见坑](../concept/rag-common-pitfalls.md)；上线前的逐项核对见 [RAG 切分与向量化检查清单](../procedure/rag-chunking-embedding-checklist.md)；原文出处见 [切分与向量化：chunk 策略、embedding 选型](../source/rag-chunking-embedding.md)。

[^rag-chunking-embedding]: 62-rag-chunking-embedding.md，「归一化与相似度」「embedding 选型」「大小、重叠与父子块」三节。
