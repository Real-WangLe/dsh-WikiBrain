---
type: Concept
title: RAG 的适用与不适用边界
description: RAG 的适用与不适用边界，并补充排查前先确认期望答案是否在知识库中，以及问题歧义、语料类型错配、未入库新信息与产品层体验等非检索问题。
tags:
  - RAG
  - 检索增强生成
  - 适用边界
  - 方案选型
  - GraphRAG
  - 知识图谱
  - 失败模式
  - 非检索问题
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:48:11+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:53:12+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:59:18+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:51+08:00
x-wiki-brain-content-hash: sha256:05aafcde346fe81fe36f50217d4f5bc552bd1098d81bfb07e28327a8048e583d
sources:
  - id: rag-failure-modes
    resource: /raw/67-rag-failure-modes.md
    title: 67-rag-failure-modes.md
  - id: rag-graphrag
    resource: /raw/64-rag-graphrag.md
    title: 64-rag-graphrag.md
  - id: rag-basics
    resource: /raw/61-rag-basics.md
    title: 61-rag-basics.md
---

# RAG 的适用与不适用边界

## 现象

- 在适合的场景里，答案本来就写在文档中，系统能给出出处，知识更新频繁、术语密集但表述稳定，例如制度文件、产品手册、API 文档、论文库[^rag-basics]。
- 在不适合的场景里，检索无从下手：问题要求跨大量文档做统计聚合（如「一共有多少条」）、要求严格计算、要求实时数值，或问题本身模糊到无法检索；此时模型只能靠猜，容易编出一个像样的答案[^rag-basics]。
- 另一类现象是把 RAG 当成万能方案后，在错误的一层反复加码：例如语料里编号、错误码、专有名词密集时一上来就比 embedding 模型，或以为文档灌得越多越准[^rag-basics]。
- 还有一类问题介于两者之间：跨文档的关联、对整体内容的概括、以及需要沿关系走多跳的提问。纯向量检索的 top-k 只能返回若干局部片段，覆盖不到全貌，这类提问会稳定答不好；GraphRAG 正是针对这一类问题提出的方案[^rag-graphrag]。
- 有些抱怨看着像检索失败，其实与检索无关：用户问题本身有歧义，系统没有澄清就直接回答；需求要的是「操作指南」，语料里只有「概念说明」；或者答案需要尚未入库的新信息[^rag-failure-modes]。
- 还有一类是产品层问题：答案正确但太长、格式不对、没有引用位置，用户依然不认[^rag-failure-modes]。

## 可能原因

- 检索擅长「定位一段已有表述」，不擅长「对多段材料做运算或汇总」；统计聚合与算术需要的是结构化查询或工具调用，而不是相似度排序[^rag-basics]。
- 实时数值不在索引里，索引也不会自己跟上文档变更；改了文档不重跑，答案仍是旧的，增量重建与变更感知属于链路的一部分[^rag-basics]。
- 问题本身模糊时，检索缺少可用的查询意图，需要先把问题澄清再检索[^rag-basics]。
- 候选池越大噪声越多，排序与上下文预算的压力也越大；覆盖率应靠分层索引和元数据过滤解决，而不是靠堆量[^rag-basics]。
- 需要模型自己推理、跨源对比或做算术的任务，超出了「摘出一段文档」的能力范围，必须额外设计工具与校验[^rag-basics]。
- 跨文档关联与全局概括之所以是结构性短板，是因为 top-k 检索天然只覆盖局部片段；GraphRAG 的做法是先用模型从文档中抽取实体与关系构建知识图谱，再用社区检测把图切成不同粒度的社区并为每个社区生成摘要，查询时在摘要上做 map-reduce 式汇总，从而回答「这批文档整体在讲什么」这类全局问题[^rag-graphrag]。
- 但 GraphRAG 不是免费的：索引期抽取成本与文档量线性相关且显著高于普通向量化，文档更新时社区与摘要需要增量维护（重抽、重连、重摘要），查询期还容易出现子图膨胀占满上下文[^rag-graphrag]。
- 图本身的质量是天花板：抽取容易漏抽、把修饰语当成实体、长文档前后不一致，实体消歧不到位（「大模型」「LLM」「基础模型」不合并）会让同一概念被多个节点稀释、社区划分失真；因此必须为节点与边保留原文出处，否则图出错只能全量重建[^rag-graphrag]。
- 一部分「答得不对」并非检索能力不足，而是问题歧义、语料类型错配或信息尚未入库；排查时先确认「期望的答案在不在知识库中」，这一条不成立，后面的调优都没有意义[^rag-failure-modes]。

## 排查入口

1. 先确认「期望的答案在不在知识库中」：不成立时该补语料、澄清需求或承认信息未入库，而不是继续调检索参数；同时排除与检索无关的抱怨（问题歧义、语料类型错配、未入库新信息）[^rag-failure-modes]。
2. 若答案本身正确、只是太长、格式不对或没有引用位置，属于产品层问题，不要继续在检索层调参[^rag-failure-modes]。
3. 再用一句话判断标准过一遍：如果答案能基本从某一段文档里摘出来，RAG 就划算；如果需要模型自己推理、跨源对比或做算术，就要额外设计工具与校验[^rag-basics]。
4. 若判定为不适合，改走结构化查询或工具调用，或先把问题澄清再检索[^rag-basics]。
5. 若判定为适合，再进入链路层面定位问题落在哪一环（解析、切分、索引、融合重排、上下文组装、生成），避免在错误的一层调参；链路职责划分见 [RAG 链路与各阶段职责](../concept/rag-pipeline-and-stages.md)[^rag-basics]。
6. 确认是检索问题后，按失败模式分类定位（召回失败、排序失败、上下文冲突、生成幻觉），分类口径见 [RAG 失败模式分类与排查顺序](../concept/rag-failure-modes-and-triage.md)，固定排查顺序见 [RAG 失败排查流程](../procedure/rag-failure-triage.md)[^rag-failure-modes]。
7. 怀疑是「缺关联」而不是「缺段落」时，先用普通 RAG 跑一版评测集，看失败样本里有多少属于关系型提问；若关系型提问占比很低，GraphRAG 的投入大概率收不回来，取舍方法见 [GraphRAG 的成本与适用判断](../concept/graphrag-cost-and-fit.md)[^rag-graphrag]。
8. 决定引入图之后，全局概括类提问靠社区检测与层次化摘要承接，摘要必须挂回原始节点、回答时能下钻到具体段落，细节见 [GraphRAG 的社区检测与摘要](../concept/graphrag-community-summarization.md)[^rag-graphrag]。
9. 与替代方案的取舍（长上下文负责容纳完整材料、微调负责行为与风格）见 [RAG 与长上下文、微调的取舍](../concept/rag-vs-long-context-and-fine-tuning.md)[^rag-basics]。
10. 方案背景与三阶段总览见 [RAG 基础：索引、检索、生成三阶段](../source/rag-basics.md)[^rag-basics]。
11. 动手调参前先建一个二十到五十条真实问题的评测集；没有评测集的优化都是猜测，并始终保留「检索不到就明说」的兜底路径[^rag-basics]。

[^rag-basics]: 61-rag-basics.md，《RAG 基础：索引、检索、生成三阶段》之「适合与不适合」「常见误区」「与长上下文、微调的取舍」「实践建议」各节。
[^rag-graphrag]: 64-rag-graphrag.md，《GraphRAG：知识图谱增强检索》之「建图：抽取、消歧与溯源」「社区检测与摘要」「成本与图质量」各节。
[^rag-failure-modes]: 67-rag-failure-modes.md，《RAG 常见失败模式与排查》之「不一定是 RAG 的问题」「排查顺序」各节。
