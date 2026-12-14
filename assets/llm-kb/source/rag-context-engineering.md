---
type: Source
title: 上下文工程：预算、顺序与压缩（资料摘要）
description: 一份讲 RAG 最后一公里如何组织上下文的资料：窗口预算分配与硬上限、位置效应与证据重排、抽取式/摘要式/结构化三类压缩、证据冲突的组装期处理、引用锚点与可追溯，以及把上下文组装写成可测试纯函数的实践建议。
tags:
  - RAG
  - 上下文工程
  - 提示组装
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:54:44+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:54+08:00
x-wiki-brain-content-hash: sha256:cb392f983dff223bbf59f5bb7988ef6f46e0c36a7cb4e0a8671f7d3f62f5c46d
sources:
  - id: rag-context-eng
    resource: /raw/65-rag-context-engineering.md
    title: 65-rag-context-engineering.md
---

# 上下文工程：预算、顺序与压缩（资料摘要）

# 资料信息

- 原始文件：`/raw/65-rag-context-engineering.md`，标题《上下文工程：预算、顺序与压缩》[^rag-context-eng]
- 作者、版本号、生效日期：原文未给出[^rag-context-eng]
- 资料性质：面向 RAG 系统落地的方法性说明，不含具体产品参数或代码[^rag-context-eng]

# 覆盖范围

**这份资料讲了什么**

- 上下文工程的定义：在有限的上下文窗口里决定放什么、放多少、按什么顺序放；RAG 的最后一公里不是「检索到」，而是「模型真的用上了」[^rag-context-eng]
- 预算分配：先给窗口做预算再填内容，典型切分为系统提示与工具定义、检索证据（通常是最大的一块）、对话历史、输出预留；输出预留常被忽略，常见做法是给输出留一到两成空间，历史用滑动窗口或滚动摘要而非无限追加[^rag-context-eng]
- 硬上限：单条证据的最大长度、最多几条证据、历史最多几轮；没有硬上限的系统迟早会在某个长文档上崩溃[^rag-context-eng]
- 预算可视化：把每类内容实际占用的 token 打出来，长期越界的那一块往往就是质量退化的起点[^rag-context-eng]
- 位置效应：开头与结尾的信息更容易被采纳，中段容易被忽略；应把最关键的证据放在靠近问题的位置或按重要性重排[^rag-context-eng]
- 压缩与裁剪的三种手段：抽取式裁剪（只保留与问题相关的句子）、摘要式压缩（改写成分点）、结构化抽取（把段落转成字段）；判据是「删掉之后答案是否还成立」[^rag-context-eng]
- 证据冲突：按版本与权威性排序、标注日期与来源等级；无法消解时在提示里显式说明存在冲突，要求模型给出两种说法及各自依据[^rag-context-eng]
- 引用与可追溯：每个片段携带文档 ID、标题路径、页码或段落号等锚点，生成时按锚点引用，后处理校验锚点是否真实存在[^rag-context-eng]
- 实践建议：把上下文组装写成可测试的纯函数，先让静态版本可解释，再引入动态策略[^rag-context-eng]

**这份资料没讲什么**

- 没有给出任何具体的 token 数值、窗口大小、模型型号或评测指标，只给出「一到两成」这类比例性建议[^rag-context-eng]
- 没有提供代码实现、提示模板全文或 A/B 实验数据[^rag-context-eng]
- 没有讨论检索阶段本身的召回与排序算法，只涉及检索之后的组装环节[^rag-context-eng]

**本资料在知识库中的展开页面**

- 预算与顺序的完整方法：[上下文工程的预算与顺序](../concept/context-engineering-budget-and-order.md)
- 三类压缩手段的取舍：[上下文压缩的取舍](../concept/context-compression-tradeoffs.md)
- 组装期处理证据矛盾：[证据冲突的处理](../concept/evidence-conflict-handling.md)
- 锚点与可追溯性：[引用锚点与可追溯](../concept/citation-anchors-and-traceability.md)
- 落地检查清单：[上下文组装检查清单](../procedure/context-assembly-checklist.md)
- 位置效应的专门条目：[迷失在中间](../concept/lost-in-the-middle.md)
- 上游环节定位：[RAG 流程与各阶段](../concept/rag-pipeline-and-stages.md)

[^rag-context-eng]: 65-rag-context-engineering.md（《上下文工程：预算、顺序与压缩》）全文；原文未标注作者、版本与生效日期。
