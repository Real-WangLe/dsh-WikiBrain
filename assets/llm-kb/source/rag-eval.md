---
type: Source
title: RAG 评测：检索指标与端到端指标（资料摘要）
description: 一份讲 RAG 评测必须分检索层与生成层两层的资料：recall@k/MRR/nDCG、忠实度/答案相关性/引用正确率、评测集分层与离线在线验证。
tags:
  - RAG
  - 评测
  - 检索指标
  - 生成指标
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:57:24+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:55+08:00
x-wiki-brain-content-hash: sha256:a25f3406e1b6ad6814594c6216298a9a4efbad38e2ffbb694ef9967897eb18f1
sources:
  - id: rag-eval
    resource: /raw/66-rag-eval.md
    title: 66-rag-eval.md
---

# RAG 评测：检索指标与端到端指标（资料摘要）

# 资料信息

- 资料文件：`/raw/66-rag-eval.md`，标题《RAG 评测：检索指标与端到端指标》[^rag-eval]
- 版本、作者、生效日期：原文未给出[^rag-eval]
- 资料性质：方法论说明，含指标定义、评测集构造与离线/在线验证建议[^rag-eval]

# 覆盖范围

## 讲了什么

- 核心主张：RAG 是两段式系统，评测必须分两层——检索层看「该找到的找到了吗」，生成层看「找到之后说对了吗」；只评端到端准确率会导致出问题时分不清是召回还是生成[^rag-eval]
- 检索指标：recall@k（前 k 条是否包含正确证据，最适合做第一道门槛）、MRR（第一个正确结果排在第几名，适合「只需要一条」的场景）、nDCG（考虑多级相关性并做位置折扣，适合有分级标注的排序评估）[^rag-eval]
- 标注成本是真正的瓶颈：常见做法是标注到段落级而非句子级，或先用强模型预标注再人工抽检；几十条问题的小集合只要覆盖真实提问方式就比没有强，不必一开始就追求上千条[^rag-eval]
- 指标按场景选用：单跳问答看 recall@k 基本够用，只有真要优化排序时才需要 nDCG[^rag-eval]
- 生成指标三项：忠实度（答案中每个断言能否在给定上下文中找到支持，通常用 LLM-as-judge 判定，再用人工抽检校准判定器本身）、答案相关性（是否真的回答了问题）、引用正确率（引用的片段是否真的支持对应断言）；三者要分开看，因为答案可以「忠实但无关」或「相关但编造」[^rag-eval]
- 端到端与人工评分：任务成功率按业务定义（客服场景是「是否解决」，检索问答是「是否正确且可核查」），定义必须写到可判定；人工评分用固定量表，例如 1 到 5 分并为每档写锚点描述，同时让两名评分者独立打分并计算一致性，一致性过低应先改量表[^rag-eval]
- 评测集构造：按问题类型分层——单跳事实、多跳推理、聚合统计、否定与边界、无法回答；最后两类最容易缺也最能暴露幻觉，「无法回答」类应占一定比例以验证系统敢不敢拒答；难例应来自线上真实提问与失败样本回流；每次改动切分、模型或提示都要重跑同一套集合[^rag-eval]
- 离线评测与在线验证：离线集回答「这版比上版好吗」，线上 A/B 回答「真用户满意吗」，两者不能互相替代；务实做法是离线看相对变化，线上只看少数几个粗指标（如点踩率、追问率），并保证每次只改一个变量，指标同时变好才敢全量[^rag-eval]
- 实践建议：先建指标再看板，指标不超过五个；把评测跑进持续集成，关键变更必须过基线；对 judge 模型本身也要抽检（若判定器偏爱长答案，整个评测会被带偏）；定期用新样本换掉一部分旧题，避免过拟合评测集[^rag-eval]

## 没讲什么

- 未给出任何具体阈值、基线数值或指标目标值[^rag-eval]
- 未给出具体工具/框架的配置与代码实现[^rag-eval]
- 未给出各指标的计算公式细节与 k 的取值建议[^rag-eval]
- 延伸阅读仅列标题（RAGAS、Cumulated gain-based evaluation of IR techniques、BEIR、Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks），未展开内容[^rag-eval]

# 关联页面

- 指标定义与选用：[RAG 评测指标](../concept/rag-evaluation-metrics.md)
- 落地执行清单：[RAG 评测实施清单](../procedure/rag-eval-implementation-checklist.md)

[^rag-eval]: /raw/66-rag-eval.md《RAG 评测：检索指标与端到端指标》全文
