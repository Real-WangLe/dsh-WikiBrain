---
type: Concept
title: 混合检索与融合策略：BM25、稠密检索与 RRF
description: BM25 擅长专有名词、编号、错误码等精确词匹配且可解释，稠密检索擅长同义改写与跨语言，两者失败模式几乎不重叠；融合可用只看名次的 RRF、需调权重的加权融合或先粗召回再精排的级联。
tags:
  - 混合检索
  - BM25
  - 稠密检索
  - RRF
  - 重排
  - RAG
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:51:47+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:22+08:00
x-wiki-brain-content-hash: sha256:165f486875c11183fc29e4cbdd5fc1c694423cbd79d65683cb7c2359e6a9f597
sources:
  - id: rag-hybrid-rerank
    resource: /raw/63-rag-hybrid-rerank.md
    title: 63-rag-hybrid-rerank.md
---

# 混合检索与融合策略：BM25、稠密检索与 RRF

## 现象

单一检索方式总有盲区，典型表现是两类互补的失手：

- **稀疏检索（BM25）**：基于词频与逆文档频率打分，对专有名词、编号、错误码、人名极其可靠，而且天然可解释——能指出命中了哪些词；弱点在同义改写、跨语言、口语化提问[^rag-hybrid-rerank]。
- **稠密检索（dense retrieval）**：用向量表达语义，能处理「说法不同但意思一样」，但对低频实体与精确串匹配容易失手，遇到训练分布外的领域也会明显退化[^rag-hybrid-rerank]。

两者的失败模式几乎不重叠，这正是混合检索（hybrid retrieval）的核心理由：把多路候选合起来，再用重排精挑，是工业界最稳妥的默认架构[^rag-hybrid-rerank]。

需要强调的是，这是「互补」而非「叠加更好」：如果 BM25 在语料上贡献接近于零，引入它只是增加复杂度与延迟[^rag-hybrid-rerank]。

## 可能原因

**1. 打分机制不同导致盲区不同。** BM25 依赖词面统计，稠密检索依赖向量语义，因此前者怕改写、后者怕精确串与低频实体[^rag-hybrid-rerank]。

**2. 查询侧质量不足。** 混合检索的效果有一半取决于查询怎么来。用户原话往往夹杂口语、指代与省略，直接拿去检索命中率很低；常见做法是先做轻量改写：补全省略的主语、把口语转成术语、拆出多个子查询分别检索再合并[^rag-hybrid-rerank]。多查询（multi-query）能提高召回，但也会放大噪声与成本，通常配合重排使用；指代类问题（「它支持吗」）必须依赖上一轮对话来还原，否则检索注定空手而归[^rag-hybrid-rerank]。

**3. 融合方式选错。** 三类的取舍不同[^rag-hybrid-rerank]：

- **倒数排名融合（RRF）**：只使用名次，每路结果按 1/(k+名次) 累加，k 常取 60 左右；不需要调权重、对分数尺度不敏感，适合两路分数量纲完全不同的场景。
- **加权融合**：直接用归一化后的分数相加，需要调权重，但能表达「更信任某一路」。
- **级联**：先粗召回再精排，把算力花在少量候选上。

实践中的顺序通常是：多路召回、RRF 合并、重排取前 N[^rag-hybrid-rerank]。

**4. 重排的成本约束。** cross-encoder 把查询与文档拼在一起过一遍模型，能建模细粒度交互，精度通常明显高于双塔向量检索；代价是无法预计算，每条候选都要一次前向，延迟与成本随候选数线性增长[^rag-hybrid-rerank]。常见折中是「召回数十到两百条，重排取前五到十条」；用大模型做列表式重排质量更高但更贵，适合低并发、高价值场景，高并发下更常见的是小 cross-encoder 加缓存[^rag-hybrid-rerank]。

**5. 多路召回带来的重复与预算挤占。** 多路召回后必须去重，否则同一段内容会占满上下文；按文档 ID 加内容指纹去重，再做多样性约束（例如同一文档最多取若干条），能显著减少「看起来召回很多、其实只有一条信息」的假象[^rag-hybrid-rerank]。还有一种隐性重复：同一模板生成的多个版本（旧版、修订版）内容高度相似但结论不同，这类要在入库时用版本元数据解决，不能指望检索层自觉[^rag-hybrid-rerank]。去重之后还要控制总长度：少数超长文档很容易独占预算，按长度截断或按段落回填比整篇塞入更稳[^rag-hybrid-rerank]。

## 排查入口

1. **先量化每一路的单独表现**，再决定是否值得引入第二路——这是判断「互补」是否真实存在的第一步[^rag-hybrid-rerank]。
2. **检查查询侧**：是否存在口语、指代、省略未被改写；指代类问题是否拿到了上一轮对话[^rag-hybrid-rerank]。
3. **检查融合层**：两路分数量纲差异大时优先用 RRF（k 常取 60 左右），需要表达「更信任某一路」时改用加权融合[^rag-hybrid-rerank]。
4. **检查重排阈值**：阈值要能「全都不合格就返回空」，否则噪声会被强行送进上下文；重排是唯一能看到「查询与文档全文」的一层，适合顺手做相关性阈值判断[^rag-hybrid-rerank]。
5. **检查去重与长度预算**：文档 ID 加内容指纹去重、多样性约束、按长度截断或按段落回填[^rag-hybrid-rerank]。
6. **上线后监控「重排前后排序变化率」**，骤变往往意味着某一路索引坏了[^rag-hybrid-rerank]。

相关页面：[RAG 流程与阶段](../concept/rag-pipeline-and-stages.md)、[重排与 cross-encoder](../concept/reranking-cross-encoder.md)、[嵌入模型选型](../concept/embedding-selection.md)、[RAG 适用边界](../concept/rag-fit-boundaries.md)。

[^rag-hybrid-rerank]: 63-rag-hybrid-rerank.md（混合检索与重排：BM25、向量与 cross-encoder）
