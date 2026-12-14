---
type: Procedure
title: RAG 故障排查流程：检索→提示→模型
description: 从打印送给模型的上下文开始，先判断答案是否在检索结果中，再检查提示约束与证据位置，最后才考虑换模型或降低温度，并配合四段快照与失败样本闭环。
tags:
  - RAG
  - 排障
  - 检索
  - 提示工程
  - 评测
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:59:18+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:42+08:00
x-wiki-brain-content-hash: sha256:97f51f0d780f61de99ceb5b8b5b7023da03a7713f5c7c3e50faf2a5ab00c5cbe
sources:
  - id: rag-failure-modes
    resource: /raw/67-rag-failure-modes.md
    title: 67-rag-failure-modes.md
---

# RAG 故障排查流程：检索→提示→模型

# 适用条件

当 RAG 系统出现「答得不对」这类症状时使用本流程。RAG 出错时症状往往相似，但原因分布在链路的每一段，因此需要固定一条从检索到提示再到模型的排查顺序，把「感觉不对」变成「定位到某一层」[^rag-failure-modes]。

本流程适用于以下四类核心失败的定位：召回失败（正确证据没进候选集）、排序失败（正确证据进了候选但排在很后面，被截断或淹没）、上下文冲突（召回的多段证据互相矛盾）、生成幻觉（证据齐全但模型外推、拼接或把相邻数字搞混）[^rag-failure-modes]。

排查前先确认一个前提：期望的答案是否在知识库中。这一条不成立，后面的调优都没有意义[^rag-failure-modes]。

# 步骤

1. 复现问题，并取出该次回答的四段快照——查询、召回列表、组装后的上下文、最终输出。排障时不要靠猜，先复现再定位[^rag-failure-modes]。
2. 把送给模型的上下文原样打印出来，人工判断答案在不在里面[^rag-failure-modes]。
3. 若答案不在上下文中，判定为检索问题，转入检索层排查（切分、embedding、索引覆盖）；此时调提示词是白费功夫[^rag-failure-modes]。
4. 若答案在上下文中但模型没用，判定为提示层问题，检查三件事：证据是否被埋在中间、是否缺少「只依据以下资料回答」的约束、是否被历史对话或前一轮的错误结论带偏[^rag-failure-modes]。
5. 若上下文中有答案且提示约束齐全，再考虑模型层：换更强模型或降低温度是否有改善。如果是知识型错误而非推理错误，优先补检索而不是换模型[^rag-failure-modes]。
6. 对多跳问题，改用迭代检索（拿到中间实体后再查一次）或把问题分解成子问题[^rag-failure-modes]。
7. 对聚合问题（「一共几条」「趋势如何」），不要指望一次 top-k 检索答对，改为预计算结构化指标或用 map-reduce 式逐段汇总[^rag-failure-modes]。
8. 结合监控指标判断故障层：空召回率上涨同时引用率下降，基本可判定为索引层故障；两者都正常而点踩率上升，则更像生成或产品体验问题[^rag-failure-modes]。
9. 观察检索分布形态：某类问题突然全部召回同一批文档，通常是索引污染或向量化服务异常；召回数量突然变多可能是阈值失效，突然变少可能是索引重建未完成[^rag-failure-modes]。
10. 把本次高频失败样本沉淀进评测集，形成「线上失败、进集、修复、回归」的闭环[^rag-failure-modes]。
11. 把排障记录写成条目，包含「现象、定位到哪一层、修法」，供下次相似症状查表[^rag-failure-modes]。

# 注意

- 排查顺序不可颠倒：先检索、再提示、最后模型。顺序颠倒会导致在检索缺失的情况下反复调提示词[^rag-failure-modes]。
- 区分「生成幻觉」与「模型知识过时」：后者是证据没起作用，前者是证据起了反作用，处置方向不同[^rag-failure-modes]。
- 有些抱怨看着像检索失败，其实与检索无关：用户问题本身有歧义而系统没有澄清就直接回答；需求要的是「操作指南」而语料里只有「概念说明」；或者答案需要尚未入库的新信息[^rag-failure-modes]。
- 还有一类是产品层问题：答案正确但太长、格式不对、没有引用位置，用户依然不认[^rag-failure-modes]。
- 没有失败样本闭环，同类问题会反复出现[^rag-failure-modes]。

# 相关页面

- 失败模式的完整分类与判据见 [RAG 失败模式与排查](../concept/rag-failure-modes-and-triage.md)。
- 本流程的原始资料摘要见 [67-rag-failure-modes.md](../source/rag-failure-modes.md)。
- 指标口径（空召回率、引用率、用户反馈）见 [RAG 评测指标](../concept/rag-evaluation-metrics.md)。
- 证据被埋在中间的现象见 [Lost in the Middle](../concept/lost-in-the-middle.md)。
- 多段证据互相矛盾时的处置见 [证据冲突处理](../concept/evidence-conflict-handling.md)。
- 实现层面的自查项见 [RAG 实现检查清单](../procedure/rag-implementation-checklist.md)。
- 评测集与回归闭环的落地见 [RAG 评测实现检查清单](../procedure/rag-eval-implementation-checklist.md)。

[^rag-failure-modes]: 67-rag-failure-modes.md（RAG 常见失败模式与排查）
