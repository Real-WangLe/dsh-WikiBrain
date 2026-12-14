---
type: Concept
title: 上下文工程的预算分配与位置效应
description: 先给上下文窗口做预算再填内容：系统提示与工具定义、检索证据、对话历史、输出预留四类切分，配单条证据长度/证据条数/历史轮数的硬上限与占用可视化；并按开头结尾更易被采纳、中段易被忽略的位置效应把关键证据靠近问题放置或按重要性重排。
tags:
  - 上下文工程
  - RAG
  - 上下文窗口
  - 提示组装
  - 位置效应
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:54:44+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:29+08:00
x-wiki-brain-content-hash: sha256:5ddc7d6f8119df7e550fcc29508a5842dc75965e64af2ad9ae60bae6dac71f2b
sources:
  - id: rag-context-eng
    resource: /raw/65-rag-context-engineering.md
    title: 65-rag-context-engineering.md
---

# 上下文工程的预算分配与位置效应

上下文工程（context engineering）指的是：在有限的上下文窗口里，决定放什么、放多少、按什么顺序放。RAG 的最后一公里不是「检索到」，而是「模型真的用上了」——同一批证据，组织方式不同，答案质量可以差出一个档次[^rag-context-eng]。

# 现象

- 同一批检索证据，换一种组织方式后答案质量明显分层，说明瓶颈已不在召回而在组装[^rag-context-eng]。
- 窗口快满才开始生成时，模型容易截断或草率收尾[^rag-context-eng]。
- 没有硬上限的系统，迟早会在某个长文档上崩溃[^rag-context-eng]。
- 开头与结尾的信息更容易被采纳，中段容易被忽略，即[迷失在中间](../concept/lost-in-the-middle.md)[^rag-context-eng]。
- 塞入的证据越多、越似是而非，模型越倾向于折中与含糊，忠实度被噪声主动拉低[^rag-context-eng]。
- 多段证据互相矛盾时，把冲突原样塞给模型，结果通常是随机挑一个或含糊折中[^rag-context-eng]。

# 可能原因

**没有先做预算，而是写一段拼一段。** 典型切分应包含四类：系统提示与工具定义（相对固定）、检索证据（通常是最大的一块）、对话历史（按需）、输出预留（必须留）[^rag-context-eng]。缺少这层切分时，任何一类内容都可能挤占其他类的空间。

**输出预留被忽略。** 常见做法是给输出留一到两成空间；历史则用滑动窗口或滚动摘要，而不是无限追加[^rag-context-eng]。历史无限追加属于[Agent 上下文管理](../concept/agent-context-management.md)要解决的问题。

**预算没有硬上限。** 硬上限至少包括三项：单条证据的最大长度、最多几条证据、历史最多几轮[^rag-context-eng]。

**没有做占用可视化。** 把每类内容实际占用的 token 打出来，长期越界的那一块往往就是质量退化的起点[^rag-context-eng]；token 口径本身可参考[Token 数量估算](../concept/token-count-estimation.md)。

**忽略了位置效应。** 模型对上下文不同位置的利用并不均匀，因此把最关键的证据放在靠近问题的位置，或按重要性重排，比简单堆叠更有效[^rag-context-eng]。

**压缩手段选错。** 三种手段各有代价：抽取式裁剪（只保留与问题相关的句子）最安全，不易引入新错误；摘要式压缩（改写成分点）压缩比高，但可能丢细节或引入偏差；结构化抽取（把段落转成字段）适合字段明确的文档[^rag-context-eng]。取舍细节见[上下文压缩的取舍](../concept/context-compression-tradeoffs.md)。

**证据冲突未在组装阶段处理。** 旧版本文档、不同地区口径、草稿与正式稿并存，在真实语料里是常态[^rag-context-eng]。

# 排查入口

1. **先画预算表。** 按系统提示与工具定义、检索证据、对话历史、输出预留四类切分窗口，确认输出预留确实留出了一到两成空间[^rag-context-eng]。检索证据这一块的大小，取决于[检索流水线](../concept/rag-pipeline-and-stages.md)上游各阶段的产出。
2. **补三条硬上限。** 单条证据最大长度、最多证据条数、历史最多轮数，逐项写死并检查是否被越界[^rag-context-eng]。
3. **打开占用可视化。** 打印每类内容的实际 token 占用，盯住长期越界的那一类[^rag-context-eng]。
4. **按位置重排证据。** 把最关键证据放到靠近问题的位置，或整体按重要性排序，避免关键内容落在中段[^rag-context-eng]。
5. **给每段证据加编号与来源标签。** 并要求「回答后标注引用了哪几段」：这既改善定位，也让引用可核查，编号本身还给了模型一个稳定的指代对象[^rag-context-eng]。锚点应包含文档 ID、标题路径、页码或段落号，生成后还要校验锚点是否真实存在[^rag-context-eng]，做法见[引用锚点与可追溯性](../concept/citation-anchors-and-traceability.md)。
6. **用「删掉之后答案是否还成立」做压缩判据。** 宁可少放两段高质量证据，也不要塞十段似是而非的内容[^rag-context-eng]。
7. **冲突在组装阶段就处理。** 按版本与权威性排序，给每条证据标注日期与来源等级；冲突无法消解时，在提示里显式说明「以下资料存在冲突」，要求模型给出两种说法及各自依据[^rag-context-eng]。
8. **把上下文组装写成可测试的纯函数。** 输入查询与候选片段、输出最终提示，这样可以单独做 A/B；稳定后再引入动态策略——简单问题少放证据，复杂问题分层多放，别一上来就做自适应[^rag-context-eng]。

[^rag-context-eng]: 65-rag-context-engineering.md，《上下文工程：预算、顺序与压缩》
