---
type: Concept
title: RAG 与长上下文、微调的取舍
description: 长上下文不是 RAG 的替代品，微调改变行为与风格而非可靠事实记忆；知识用检索、格式与语气用微调。
tags:
  - RAG
  - 长上下文
  - 微调
  - 上下文工程
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:48:11+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:54+08:00
x-wiki-brain-content-hash: sha256:b88508efe9ce4fe98bbe9a5816c08544a87874639d63f6de966d2fac287b327c
sources:
  - id: rag-basics
    resource: /raw/61-rag-basics.md
    title: 61-rag-basics.md
---

# RAG 与长上下文、微调的取舍

## 现象

- 把全部文档直接塞进上下文窗口，成本随长度上升，且模型对中段信息的利用率明显下降，即所谓「迷失在中间」[^rag-basics]。
- 把频繁变动的事实塞进模型权重做微调，既贵又难更新，还容易让模型在旧知识上过度自信[^rag-basics]。
- 三者常被当成互斥选项来讨论，而原文给出的结论是它们可以叠加使用[^rag-basics]。

## 可能原因

- 混淆了两类需求：微调改变的是行为与风格，不是可靠的事实记忆；把知识更新交给权重，等于用最贵、最难维护的方式存事实[^rag-basics]。
- 把长上下文当成 RAG 的替代品。原文明确否定了这一点：长上下文不是 RAG 的替代品，成本与中段信息利用率都会随长度恶化[^rag-basics]。
- 把 RAG 的效果问题归因到模型或提示词上。原文强调离线阶段决定上限，在线阶段只能逼近上限；解析与切分造成的损失，后面再强的模型也救不回来[^rag-basics]。

## 排查入口

1. 先判断问题类型：如果答案能基本从某一段文档里摘出来，RAG 就划算；如果需要模型自己推理、跨源对比或做算术，就要额外设计工具与校验[^rag-basics]。
2. 需要「缩小范围」时走检索：RAG 负责把候选范围缩小，具体链路见 [RAG 基础：索引、检索、生成三阶段](../source/rag-basics.md)[^rag-basics]。
3. 需要「一次任务真正需要的完整材料」时走长上下文：常见分工是 RAG 负责缩小范围、长上下文负责容纳完整材料[^rag-basics]。评估长窗口是否真的被用上，参见 [迷失在中间](../concept/lost-in-the-middle.md) 与 [有效上下文长度](../concept/effective-context-length.md)。
4. 需要固定输出格式与语气时走微调：工程共识是知识用检索、格式与语气用微调，两者可以叠加[^rag-basics]。具体做法参见 [监督微调](../concept/supervised-fine-tuning.md)。
5. 无论选哪条路，先建一个二十到五十条真实问题的评测集再动手调参；没有评测集的优化都是猜测[^rag-basics]。
6. 始终保留「检索不到就明说」的兜底路径，这比编一个像样的答案更有价值；上线后持续收集失败样本，回流进评测集[^rag-basics]。

[^rag-basics]: 61-rag-basics.md，《RAG 基础：索引、检索、生成三阶段》「与长上下文、微调的取舍」「适合与不适合」「实践建议」各节。
