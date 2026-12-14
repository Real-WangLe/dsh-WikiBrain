---
type: Source
title: 混合检索与重排：BM25、向量与 cross-encoder（资料摘要）
description: 一份讲混合检索的资料：稀疏与稠密检索的互补失败模式、查询改写与多查询、RRF/加权/级联三种融合策略、cross-encoder 重排的成本收益与阈值判断，以及多路召回后的去重、多样性与长度控制。
tags:
  - 混合检索
  - 重排
  - RAG
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:51:47+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:01:01+08:00
x-wiki-brain-content-hash: sha256:e3f4abe1b0043b93b14ea918ca783f5b20c8e10fc73a6978295bf9790b9fc793
sources:
  - id: rag-hybrid-rerank
    resource: /raw/63-rag-hybrid-rerank.md
    title: 63-rag-hybrid-rerank.md
---

# 混合检索与重排：BM25、向量与 cross-encoder（资料摘要）

# 资料信息

- 资料性质：一篇关于混合检索（hybrid retrieval）与重排（rerank）的综述性说明，围绕「多路召回 + 精排」这一默认架构展开[^rag-hybrid-rerank]。
- 版本、作者、生效日期：原文未给出。
- 核心主张：单一检索方式总有盲区，混合检索把多路候选合起来再用重排精挑，是工业界最稳妥的默认架构[^rag-hybrid-rerank]。

# 覆盖范围

## 讲了什么

**稀疏与稠密的互补。** BM25 基于词频与逆文档频率打分，对专有名词、编号、错误码、人名极其可靠，且天然可解释（能指出命中了哪些词）；弱点是同义改写、跨语言、口语化提问。稠密检索用向量表达语义，能处理「说法不同但意思一样」，但对低频实体与精确串匹配容易失手，遇到训练分布外的领域会明显退化。两者的失败模式几乎不重叠，这正是混合的核心理由[^rag-hybrid-rerank]。资料特别强调这是「互补」而非「叠加更好」：如果 BM25 在语料上贡献接近于零，引入它只是增加复杂度与延迟[^rag-hybrid-rerank]。详见 [混合检索与融合策略](../concept/hybrid-retrieval-and-fusion.md)。

**查询侧的处理。** 混合检索的效果有一半取决于查询怎么来。用户原话常夹杂口语、指代与省略，常见做法是先做轻量改写：补全省略的主语、把口语转成术语、拆出多个子查询分别检索再合并。多查询（multi-query）能提高召回，但也会放大噪声与成本，通常配合重排使用；指代类问题（「它支持吗」）必须依赖上一轮对话还原，否则检索注定空手而归[^rag-hybrid-rerank]。

**融合策略。** 倒数排名融合（RRF）只使用名次，每路结果按 1/(k+名次) 累加，k 常取 60 左右；优点是不需要调权重、对分数尺度不敏感，适合两路分数量纲完全不同的场景。加权融合直接用归一化后的分数相加，需要调权重，但能表达「更信任某一路」。级联则是先粗召回再精排，把算力花在少量候选上。实践中的顺序通常是：多路召回、RRF 合并、重排取前 N[^rag-hybrid-rerank]。

**重排的成本与收益。** cross-encoder 把查询与文档拼在一起过一遍模型，能建模细粒度交互，精度通常明显高于双塔向量检索；代价是无法预计算，每条候选都要一次前向，延迟与成本随候选数线性增长。常见折中是「召回数十到两百条，重排取前五到十条」。用大模型做列表式重排质量更高但更贵，适合低并发、高价值的场景；高并发下更常见的是小 cross-encoder 加缓存。重排还有一个隐性收益：它是唯一能看到「查询与文档全文」的一层，因此适合顺手做相关性阈值判断，把明显不相关的候选直接丢掉，而不是全部塞给生成模型[^rag-hybrid-rerank]。详见 [cross-encoder 重排](../concept/reranking-cross-encoder.md)。

**多路召回后的去重与多样性。** 多路召回后必须去重，否则同一段内容会占满上下文；按文档 ID 加内容指纹去重，再做多样性约束（例如同一文档最多取若干条），能显著减少「看起来召回很多、其实只有一条信息」的假象。还有一种隐性重复：同一模板生成的多个版本（旧版、修订版）内容高度相似但结论不同，这类要在入库时用版本元数据解决，不能指望检索层自觉。去重之后还要控制总长度：少数超长文档很容易独占预算，按长度截断或按段落回填比整篇塞入更稳[^rag-hybrid-rerank]。详见 [检索结果去重与多样性](../concept/retrieval-deduplication-and-diversity.md)。

**实践建议。** 先量化每一路的单独表现，再决定是否值得引入第二路；重排阈值要能「全都不合格就返回空」，否则噪声会被强行送进上下文；上线后持续监控「重排前后排序变化率」，骤变往往意味着某一路索引坏了[^rag-hybrid-rerank]。这些环节在 [RAG 流水线与各阶段](../concept/rag-pipeline-and-stages.md) 中的位置可对照该页。

## 没讲什么

- 具体模型选型、参数调优细节与实现代码：原文未给出。
- 各策略在公开评测集上的数值结果：原文未给出（延伸阅读仅列出文献名）。
- 除 RRF 的 k 常取 60 左右、召回数十到两百条、重排取前五到十条之外，原文未给出其他阈值或数值。

## 延伸阅读（原文列出）

- Reciprocal Rank Fusion outperforms Condorcet and individual rank learning methods
- ColBERT: Efficient and Effective Passage Search via Contextualized Late Interaction over BERT
- BEIR: A Heterogeneous Benchmark for Zero-shot Evaluation of Information Retrieval Models
- Okapi at TREC-3[^rag-hybrid-rerank]

[^rag-hybrid-rerank]: 63-rag-hybrid-rerank.md（混合检索与重排：BM25、向量与 cross-encoder）
