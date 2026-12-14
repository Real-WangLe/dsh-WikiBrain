---
type: Concept
title: 重排（Rerank）：cross-encoder 的成本与收益
description: cross-encoder 把查询与文档拼在一起过模型、能建模细粒度交互且精度通常明显高于双塔向量检索，但无法预计算、延迟与成本随候选数线性增长；常见折中是召回数十到两百条再重排取前五到十条，并顺手做相关性阈值判断。
tags:
  - 检索
  - 重排
  - cross-encoder
  - RAG
  - 延迟成本
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:51:47+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:57+08:00
x-wiki-brain-content-hash: sha256:ea28b2af95aae7caae5cca3f9afb7ec98625026c28f819f334a94f9b1eb54d9a
sources:
  - id: rag-hybrid-rerank
    resource: /raw/63-rag-hybrid-rerank.md
    title: 63-rag-hybrid-rerank.md
---

# 重排（Rerank）：cross-encoder 的成本与收益

## 现象

重排是混合检索流水线里「精挑」的那一步：多路召回、融合之后，用 cross-encoder 对候选重新打分排序[^rag-hybrid-rerank]。它的典型表现是**精度明显提升、延迟与成本同时上升**——cross-encoder 把查询与文档拼在一起过一遍模型，能建模细粒度交互，精度通常明显高于双塔向量检索[^rag-hybrid-rerank]。

代价体现在两个可观测的指标上：

- **无法预计算**：每条候选都要一次前向，延迟与成本随候选数线性增长[^rag-hybrid-rerank]。
- **候选数直接决定开销**：候选池越大，重排越慢越贵，因此候选规模必须显式设上限。

## 可能原因

成本来自结构而非实现细节：双塔向量检索可以把文档向量离线算好、在线只做近似最近邻；cross-encoder 的输入是「查询 + 文档」的拼接，文档侧表示随查询变化，无法离线缓存[^rag-hybrid-rerank]。

由此衍生出几种常见取舍：

- **小模型 + 缓存**：高并发下更常见的是小 cross-encoder 加缓存[^rag-hybrid-rerank]。
- **大模型列表式重排**：质量更高但更贵，适合低并发、高价值的场景[^rag-hybrid-rerank]。
- **候选规模折中**：常见做法是「召回数十到两百条，重排取前五到十条」[^rag-hybrid-rerank]。

重排还有一个隐性收益：它是唯一能看到「查询与文档全文」的一层，因此适合顺手做相关性阈值判断，把明显不相关的候选直接丢掉，而不是全部塞给生成模型[^rag-hybrid-rerank]。

## 排查入口

按下面的顺序定位「重排到底值不值、慢在哪」：

1. **先量化单路表现**：先量化每一路的单独表现，再决定是否值得引入第二路；如果某一路贡献接近于零，引入它只是增加复杂度与延迟[^rag-hybrid-rerank]。融合策略与 RRF 的细节见 [混合检索与融合](../concept/hybrid-retrieval-and-fusion.md)。
2. **确认重排在流水线中的位置**：实践中的顺序通常是多路召回、RRF 合并、重排取前 N[^rag-hybrid-rerank]；各阶段职责见 [RAG 流水线与各阶段](../concept/rag-pipeline-and-stages.md)。
3. **检查阈值是否允许返回空**：重排阈值要能「全都不合格就返回空」，否则噪声会被强行送进上下文[^rag-hybrid-rerank]。
4. **监控排序变化率**：上线后持续监控「重排前后排序变化率」，骤变往往意味着某一路索引坏了[^rag-hybrid-rerank]。
5. **回看原始资料**：完整论述见 [混合检索与重排：BM25、向量与 cross-encoder](../source/rag-hybrid-rerank.md)。

[^rag-hybrid-rerank]: 63-rag-hybrid-rerank.md，《混合检索与重排：BM25、向量与 cross-encoder》「重排的成本与收益」「融合策略」「实践建议」各节。
