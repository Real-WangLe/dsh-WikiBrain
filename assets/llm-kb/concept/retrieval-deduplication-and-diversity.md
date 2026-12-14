---
type: Concept
title: 多路召回后的去重、多样性与长度控制
description: 多路召回必须按文档 ID 加内容指纹去重并做多样性约束，否则同一段内容会占满上下文；同模板多版本造成的隐性重复要在入库时用版本元数据解决，去重后还需按长度截断或按段落回填控制总预算。
tags:
  - 检索
  - 去重
  - 上下文预算
  - 混合检索
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:51:47+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:59+08:00
x-wiki-brain-content-hash: sha256:f023d86194329308ebd5c4c8a288eb308ea7d75acb744c5e268cf616993bd797
sources:
  - id: rag-hybrid-rerank
    resource: /raw/63-rag-hybrid-rerank.md
    title: 63-rag-hybrid-rerank.md
---

# 多路召回后的去重、多样性与长度控制

# 现象

- 多路召回之后，同一段内容会重复出现在候选里，把上下文占满，形成「看起来召回很多、其实只有一条信息」的假象[^rag-hybrid-rerank]。
- 少数超长文档很容易独占上下文预算，把其他候选挤出去[^rag-hybrid-rerank]。
- 还有一种更隐蔽的重复：同一模板生成的多个版本（旧版、修订版）内容高度相似但结论不同，检索层看起来是「多条不同文档」，实际是同一份信息的不同版本[^rag-hybrid-rerank]。

# 可能原因

- 多路召回本身就会产生重叠：混合检索把多路候选合起来再重排，是工业界最稳妥的默认架构，但多路候选天然互相覆盖，因此去重是合并之后的必要动作[^rag-hybrid-rerank]。融合与合并的具体策略见 [混合检索与融合](../concept/hybrid-retrieval-and-fusion.md)。
- 版本型重复属于入库阶段的问题：原文明确指出这类重复要在入库时用版本元数据解决，不能指望检索层自觉[^rag-hybrid-rerank]。
- 长度失控来自候选本身的长度分布：整篇塞入时，长文档按字符数天然占据更大份额[^rag-hybrid-rerank]。

# 排查入口

1. 先做去重：按文档 ID 加内容指纹去重，这是原文给出的去重键[^rag-hybrid-rerank]。
2. 再做多样性约束：例如同一文档最多取若干条，能显著减少重复占位；原文未给出该条数的具体取值[^rag-hybrid-rerank]。
3. 处理版本型重复：在入库阶段用版本元数据区分旧版与修订版，而不是在检索层做启发式过滤[^rag-hybrid-rerank]。
4. 控制总长度：去重之后按长度截断，或按段落回填，比整篇塞入更稳[^rag-hybrid-rerank]。切分粒度本身会影响可回填的段落边界，参见 [RAG 切分策略](../concept/rag-chunking-strategies.md)。
5. 把去重放回整条链路里定位：实践中的顺序通常是多路召回、RRF 合并、重排取前 N，去重与多样性约束作用在合并与重排之间[^rag-hybrid-rerank]。链路各阶段的划分见 [RAG 流水线与阶段](../concept/rag-pipeline-and-stages.md)。
6. 顺带利用重排做相关性阈值判断：重排是唯一能看到「查询与文档全文」的一层，阈值要能「全都不合格就返回空」，否则噪声会被强行送进上下文，去重也救不回来[^rag-hybrid-rerank]。

候选规模与最终保留量的常见折中是「召回数十到两百条，重排取前五到十条」，去重与长度控制就在这个预算内做分配[^rag-hybrid-rerank]。

[^rag-hybrid-rerank]: 63-rag-hybrid-rerank.md，《混合检索与重排：BM25、向量与 cross-encoder》「多路召回与去重」「融合策略」「重排的成本与收益」各节。
