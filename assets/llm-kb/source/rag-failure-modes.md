---
type: Source
title: RAG 常见失败模式与排查（资料摘要）
description: 一份把 RAG 故障分成召回、排序、上下文冲突与生成幻觉四类，并给出检索→提示→模型排查顺序、监控指标与实践建议的资料。
tags:
  - RAG
  - 故障排查
  - 检索增强生成
  - 监控指标
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:59:18+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:56+08:00
x-wiki-brain-content-hash: sha256:dc9e375e02974f084a4732a7adefa17b937feb3ebfcabaf053fd814643362723
sources:
  - id: rag-failure-modes
    resource: /raw/67-rag-failure-modes.md
    title: 67-rag-failure-modes.md
---

# RAG 常见失败模式与排查（资料摘要）

# 资料信息

- 资料标题：RAG 常见失败模式与排查[^rag-failure-modes]
- 原始文件：`/raw/67-rag-failure-modes.md`[^rag-failure-modes]
- 版本号、作者、生效日期：原文未给出[^rag-failure-modes]
- 资料性质：方法性说明文，围绕「症状相似、原因分布在链路各段」这一前提，给出失败模式分类与固定排查顺序[^rag-failure-modes]

# 覆盖范围

## 讲了什么

**四类核心失败模式。** 召回失败指正确证据没进候选集，典型信号是空召回或召回片段与问题主题无关，根因多在切分、embedding 与索引覆盖；排序失败指正确证据进了候选但排在很后面、被截断或淹没，混合检索里两路都命中却没进最终 top-N 是典型信号；上下文冲突指召回的多段证据互相矛盾（旧版本文档、不同来源口径），模型随机选一个或强行折中；生成幻觉指证据齐全但模型外推、拼接或把相邻数字搞混，资料特别区分了它与「模型知识过时」——后者是证据没起作用，前者是证据起了反作用[^rag-failure-modes]。分类细节见 [RAG 失败模式与分层定位](../concept/rag-failure-modes-and-triage.md)，证据互相矛盾时的处理见 [证据冲突处理](../concept/evidence-conflict-handling.md)。

**多跳与聚合两类问题。** 多跳问题需要 A 到 B 再到 C 的链式推理，单次检索通常只能拿到 A，解法是迭代检索（拿到中间实体后再查一次）或把问题分解成子问题；聚合问题（「一共几条」「趋势如何」）本质是统计，向量检索天然不擅长，要么预计算结构化指标，要么用 map-reduce 式逐段汇总，不要指望一次 top-k 检索答对「总数」类问题[^rag-failure-modes]。

**固定排查顺序：检索 → 提示 → 模型。** 先看检索：把送给模型的上下文原样打印出来，人工判断答案在不在里面；不在就是检索问题，此时调提示词是白费功夫。再看提示：上下文里有答案但模型没用，检查证据是否被埋在中间、是否缺少「只依据以下资料回答」的约束、是否被历史对话或前一轮的错误结论带偏。最后看模型：换更强模型或降低温度是否有改善；如果是知识型错误而非推理错误，优先补检索而不是换模型[^rag-failure-modes]。完整流程见 [RAG 故障排查流程](../procedure/rag-failure-triage.md)，「证据被埋在中间」的原理见 [Lost in the Middle（长上下文中间遗忘）](../concept/lost-in-the-middle.md)。

**监控指标。** 空召回率长期偏高说明切分或索引有问题；引用率（答案中带锚点的比例）骤降往往意味着模型在自由发挥；用户反馈（点赞、点踩、追问）与「同一问题重复提问率」是最便宜的线上信号。还要监控检索分布的形态：某类问题突然全部召回同一批文档，通常是索引污染或向量化服务异常；召回数量突然变多可能是阈值失效，突然变少可能是索引重建未完成。指标组合变化最有信息量：空召回率上涨同时引用率下降，基本可判定为索引层故障；两者都正常而点踩率上升，则更像生成或产品体验问题[^rag-failure-modes]。指标定义与用法见 [RAG 评测与监控指标](../concept/rag-evaluation-metrics.md)。

**不一定是 RAG 的问题。** 有些抱怨看着像检索失败，其实与检索无关：用户问题本身有歧义而系统没有澄清就直接回答；需求要的是「操作指南」而语料里只有「概念说明」；或者答案需要尚未入库的新信息。还有一类是产品层问题：答案正确但太长、格式不对、没有引用位置，用户依然不认。排查时先确认「期望的答案在不在知识库中」，这一条不成立，后面的调优都没有意义[^rag-failure-modes]。边界判断见 [RAG 适用边界](../concept/rag-fit-boundaries.md)。

**实践建议。** 给每次回答记录四段快照——查询、召回列表、组装后的上下文、最终输出，保留可回放能力，排障时先复现再定位；把高频失败样本沉淀进评测集，形成「线上失败、进集、修复、回归」的闭环，否则同类问题会反复出现；排障记录本身也是资产，把「现象、定位到哪一层、修法」写成条目，下次遇到相似症状可以查表[^rag-failure-modes]。

## 没讲什么

- 未给出任何具体阈值、指标基线数值或 top-k / top-N 的推荐取值，原文只做定性描述[^rag-failure-modes]。
- 未涉及具体向量库、embedding 模型或框架的配置参数与实现细节[^rag-failure-modes]。
- 未给出评测集规模、标注规范或回归通过标准[^rag-failure-modes]。
- 延伸阅读仅列出 Corrective Retrieval Augmented Generation、Self-RAG、Lost in the Middle、RAGAS 四项，未展开内容[^rag-failure-modes]。

[^rag-failure-modes]: 67-rag-failure-modes.md（`/raw/67-rag-failure-modes.md`）全文。
