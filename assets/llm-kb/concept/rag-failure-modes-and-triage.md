---
type: Concept
title: RAG 四类核心失败与排查顺序
description: RAG 故障可分为召回失败、排序失败、上下文冲突与生成幻觉四类，并需按先检索、再提示、最后模型的顺序定位；多跳与聚合问题另有迭代检索、问题分解或预计算等专门解法。
tags:
  - RAG
  - 故障模式
  - 排查顺序
  - 检索增强生成
  - 监控指标
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:59:18+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:50+08:00
x-wiki-brain-content-hash: sha256:5a8cc7ab4122ae1a270693483d2fb751ab2e82631cf6072fc74fc1bb2b852a91
sources:
  - id: rag-failure-modes
    resource: /raw/67-rag-failure-modes.md
    title: 67-rag-failure-modes.md
---

# RAG 四类核心失败与排查顺序

RAG 出错时症状往往相似（「答得不对」），原因却分布在链路的每一段。把失败模式分类，并固定一条从检索到提示再到模型的排查顺序，能把「感觉不对」变成「定位到某一层」[^rag-failure-modes]。本页是该主题的入口页，原始资料摘要见 [67-rag-failure-modes.md](../source/rag-failure-modes.md)。

# 现象

- **召回失败**：正确证据没进候选集。典型信号是空召回，或召回片段与问题主题无关[^rag-failure-modes]。
- **排序失败**：正确证据进了候选但排在很后面，被截断或淹没。混合检索里两路都命中了它、却没进最终 top-N，就是典型信号[^rag-failure-modes]。
- **上下文冲突**：召回的多段证据互相矛盾（旧版本文档、不同来源口径），模型随机选一个或强行折中[^rag-failure-modes]。
- **生成幻觉**：证据齐全但模型外推、拼接、或把相邻数字搞混。注意这与「模型知识过时」不同——后者是证据没起作用，前者是证据起了反作用[^rag-failure-modes]。
- **多跳与聚合**：多跳问题需要 A 到 B 再到 C 的链式推理，单次检索通常只能拿到 A；聚合问题（「一共几条」「趋势如何」）本质是统计，向量检索天然不擅长[^rag-failure-modes]。

# 可能原因

- 召回失败的根因多在切分、embedding 与索引覆盖[^rag-failure-modes]。
- 排序失败常发生在多路召回融合后的截断环节，可参考 [混合检索与融合](../concept/hybrid-retrieval-and-fusion.md) 与 [交叉编码器重排序](../concept/reranking-cross-encoder.md)[^rag-failure-modes]。
- 上下文冲突来自旧版本文档与不同来源口径并存，处理思路见 [证据冲突处理](../concept/evidence-conflict-handling.md)[^rag-failure-modes]。
- 生成幻觉中有一类是证据被埋在长上下文的中间位置，参见 [Lost in the Middle（长上下文中间遗忘）](../concept/lost-in-the-middle.md)[^rag-failure-modes]。
- 有些抱怨看着像检索失败，其实与检索无关：用户问题本身有歧义、系统没有澄清就直接回答；需求要的是「操作指南」，语料里只有「概念说明」；或者答案需要尚未入库的新信息。还有一类是产品层问题：答案正确但太长、格式不对、没有引用位置，用户依然不认。边界判断见 [RAG 适用边界](../concept/rag-fit-boundaries.md)[^rag-failure-modes]。

# 排查入口

1. **先看检索**：把送给模型的上下文原样打印出来，人工判断答案在不在里面。不在，就是检索问题，此时调提示词是白费功夫[^rag-failure-modes]。
2. **再看提示**：上下文里有答案但模型没用，检查证据是否被埋在中间、是否缺少「只依据以下资料回答」的约束、是否被历史对话或前一轮的错误结论带偏[^rag-failure-modes]。
3. **最后看模型**：换更强模型或降低温度是否有改善。如果是知识型错误而非推理错误，优先补检索而不是换模型[^rag-failure-modes]。
4. **多跳与聚合走专门解法**：多跳用迭代检索（拿到中间实体后再查一次）或把问题分解成子问题；聚合要么预计算结构化指标，要么用 map-reduce 式逐段汇总，不要指望一次 top-k 检索答对「总数」类问题[^rag-failure-modes]。
5. **看监控指标**：空召回率长期偏高说明切分或索引有问题；引用率（答案中带锚点的比例）骤降往往意味着模型在自由发挥；用户反馈（点赞、点踩、追问）与「同一问题重复提问率」是最便宜的线上信号。还要看检索分布的形态：某类问题突然全部召回同一批文档，通常是索引污染或向量化服务异常；召回数量突然变多则可能是阈值失效，突然变少则可能是索引重建未完成。空召回率上涨同时引用率下降，基本可判定为索引层故障；两者都正常而点踩率上升，则更像生成或产品体验问题[^rag-failure-modes]。指标定义见 [RAG 评测指标](../concept/rag-evaluation-metrics.md)。
6. **留快照、建闭环**：给每次回答记录四段快照——查询、召回列表、组装后的上下文、最终输出，保留可回放能力；排障时不要靠猜，先复现再定位。把高频失败样本沉淀进评测集，形成「线上失败、进集、修复、回归」的闭环；排障记录本身也是资产，把「现象、定位到哪一层、修法」写成条目，下次遇到相似症状可以查表[^rag-failure-modes]。

按上述顺序执行的标准动作见 [RAG 失败排查流程](../procedure/rag-failure-triage.md)。排查前先确认「期望的答案在不在知识库中」，这一条不成立，后面的调优都没有意义[^rag-failure-modes]。

[^rag-failure-modes]: 67-rag-failure-modes.md —《RAG 常见失败模式与排查》，四类核心失败、多跳与聚合、排查顺序、监控指标、不一定是 RAG 的问题、实践建议各节。
