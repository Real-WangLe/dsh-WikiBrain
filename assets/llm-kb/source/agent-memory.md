---
type: Source
title: Agent 记忆：工作记忆、长期存储与写入策略（资料摘要）
description: 一份讲 Agent 记忆设计的资料：工作记忆的四类压缩手段、长期记忆的四种形态（向量库/结构化记录/文件系统/图）、写入三问与暂存区、隐私作用域与删除，以及从结构化状态加全量日志起步的实践建议。
tags:
  - Agent记忆
  - 上下文管理
  - 长期存储
  - 隐私与作用域
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:40:39+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:03+08:00
x-wiki-brain-content-hash: sha256:cc376133f53421ab91920c616173b064841b2c6577e260e6c99ef7e615f10489
sources:
  - id: agent-memory
    resource: /raw/56-agent-memory.md
    title: 56-agent-memory.md
---

# Agent 记忆：工作记忆、长期存储与写入策略（资料摘要）

# 资料信息

- 原始文件：`/raw/56-agent-memory.md`，标题《Agent 记忆：短期上下文、长期存储与检索》[^agent-memory]
- 版本、作者、生效日期：原文未给出[^agent-memory]
- 主题定位：记忆让 Agent 在单次会话之外保留信息并在需要时取回；设计记忆本质上是在做「什么进上下文、什么留外面、怎么找回」的取舍[^agent-memory]

# 覆盖范围

## 讲了什么

- **记忆要解决的两个矛盾**：上下文窗口有限而任务所需信息可能很多；会话会结束而用户偏好与既往结论需要延续[^agent-memory]。
- **工作记忆与压缩手段**：工作记忆即当前上下文（系统提示、对话历史、工具结果、临时草稿），容量由模型上下文窗口决定，但真正的瓶颈往往是注意力的有效范围——塞得越满，模型越容易忽略中段内容[^agent-memory]。压缩手段从轻到重为滑动窗口、摘要、结构化状态、外置加检索；常见做法是组合使用（结构化状态常驻 + 近期对话原文 + 早期对话摘要 + 按需检索的档案），并始终保留「原文在外部可查」以便追溯[^agent-memory]。相关整理见 [Agent 记忆](../concept/agent-memory.md) 与 [上下文管理](../concept/agent-context-management.md)。
- **长期记忆的四种形态**：向量库（适合语义模糊的回忆，弱点是精确匹配差、块边界切断上下文、相似不等于有用）、结构化记录（字段明确，适合精确读取与更新，弱点是写入需要 schema、灵活性差）、文件系统（模型天然熟悉、可版本化、可人工编辑，缺点是要自己维护索引与命名规范）、图结构（适合多跳关联查询，工程复杂度最高）；很多系统混用：结构化库存「确定的事实」，向量库存「模糊的回忆」，文件库存「长文档与产物」[^agent-memory]。
- **写入策略三问**：什么值得记（稳定偏好、可复用结论、踩过的坑、用户明确要求；不值得记的是一次性中间结果、可从原始数据重新推导的内容、模型自己的猜测）、怎么去重（写入前先检索相似条目，做「新增、更新、忽略」判断，用规范化键如 `偏好.语言` 避免同义重复）、何时过期（加时间戳与可信度，区分「永久」与「临时」，设 TTL 或定期复核）[^agent-memory]。写入还应区分「模型提议」与「用户确认」：前者先入暂存区，后者才进长期库[^agent-memory]。
- **隐私、作用域与删除**：记忆要绑定到用户、项目、会话，跨作用域检索必须显式授权，多租户系统里检索层一定要带作用域过滤而不是检索后再过滤；最小化（不记录凭证、健康、身份类数据，能存摘要就不存原文）；可删除（覆盖索引与备份，向量库删除尤其容易残留）；可解释（回答时能指出用了哪条记忆）；合规按所在地区规则处理，不是模型能自行判断的部分[^agent-memory]。展开见 [记忆的隐私与作用域](../concept/agent-memory-privacy-and-scope.md)。
- **实践建议**：从「结构化状态加全量日志落盘」起步，比一上来就搭向量库更稳；给记忆加来源与时间并在检索结果里带上；定期做记忆体检（抽样看是否过期、是否自相矛盾、是否越权）；记忆系统的价值取决于检索精度，而不是存储容量[^agent-memory]。可操作化条目见 [Agent 记忆落地检查清单](../procedure/agent-memory-implementation-checklist.md)。
- **延伸阅读清单**：资料末尾列出 Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks、MemGPT: Towards LLMs as Operating Systems、Generative Agents: Interactive Simulacra of Human Behavior，以及 Model Context Protocol Specification（以资源与工具方式接入记忆）[^agent-memory]。

## 没讲什么

- 具体实现代码、框架与向量库产品选型对比：原文未给出[^agent-memory]。
- 嵌入模型、切块大小、TTL 时长等具体参数与数值：原文未给出[^agent-memory]。
- 合规的具体地区规则、留存期限与审计条款：原文只说明「按所在地区的规则处理」，未给出具体规定[^agent-memory]。

[^agent-memory]: /raw/56-agent-memory.md《Agent 记忆：短期上下文、长期存储与检索》
