---
type: Source
title: 如何维护一份不过时的 AI 知识库（资料摘要）
description: 一份讲 AI 知识库如何通过来源分层、时效标记、交叉引用、评审流程与可持续维护避免过时的资料。
tags:
  - 知识库
  - 文档维护
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:53:06+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:39+08:00
x-wiki-brain-content-hash: sha256:4bd275fa7d086cbc09036414c38b177b0e84eeda4efb4968a5fb343b2a8befcd
sources:
  - id: kb-curation
    resource: /raw/80-frontier-knowledge-curation.md
    title: 80-frontier-knowledge-curation.md
---

# 如何维护一份不过时的 AI 知识库（资料摘要）

# 资料信息

- 原始文件：`/raw/80-frontier-knowledge-curation.md`，标题《如何维护一份不过时的 AI 知识库》[^kb-curation]
- 作者、发布方、版本号与生效日期：原文未给出[^kb-curation]
- 资料性质：方法论说明文，讨论 AI 知识库如何通过机制设计避免随时间过时，而非某一产品的使用手册[^kb-curation]
- 全文结构：来源分层、时效标记与版本化、交叉引用与去重、评审流程、让维护可持续、延伸阅读[^kb-curation]

# 覆盖范围

讲了什么：

- 立论前提：AI 领域知识半衰期很短，模型版本按季度更替、接口与工具规范一年内可能改两版，去年的「最佳实践」今年可能已被推翻；因此知识库的核心不是「写完」，而是设计一套让内容能被质疑、被更新、被追溯的机制[^kb-curation]。
- 来源分层：把来源按可信度与时效性分为一手材料、二手综述、工程博客与经验帖、榜单与排行榜四层，并要求在每页标注来源类型；结论性表述尽量挂一手来源，把「常见做法」与「已验证的事实」分开写，无法核实的内容宁可删掉[^kb-curation]。详见 [知识库来源分层](../concept/knowledge-base-source-tiers.md)。
- 时效标记与版本化：每页至少包含最后核对日期、适用的模型或版本范围、结论依赖的前提（原文举例「在 32K 上下文内」）；易变内容单独设区块；模型名写具体快照而非泛称，引用规范时写版本号；过时页面标记为「历史」并说明被什么取代，而不是直接删除[^kb-curation]。详见 [时效标记与版本化](../concept/knowledge-base-freshness-versioning.md)。
- 交叉引用与去重：知识库应有两类页面——概念页（一个概念一页，相对稳定）与主题页（面向任务的导航，更新频繁）；同一事实只在一个地方详写，其它地方链接过去；链接要有方向，主题页指向概念页，概念页之间用「相关概念」互链；定期做孤页检查与死链检查，并为同义术语建别名表[^kb-curation]。详见 [交叉引用与去重](../concept/knowledge-base-structure-and-dedup.md)。
- 评审流程：包含事实核查（核对的是「来源是否说了这件事」，而不只是「来源是否存在」）、过期清理（按最后核对日期排序，超过阈值例如六个月进入复核队列，优先复核高频访问页）、冲突标注（并列写出两种说法、各自条件与证据强度）、变更留痕四项[^kb-curation]。详见 [知识库评审与维护流程](../procedure/knowledge-base-review-and-maintenance.md)。
- 可持续维护：维护成本必须低于收益；做法包括接入日常工作流、用固定小节模板降低写作门槛、用自动化做机械检查（死链、缺字段、超期页面）、每季度做一次删减评审，并明确责任人（没有 owner 的知识库不会更新）[^kb-curation]。详见 [可持续维护](../concept/knowledge-base-sustainable-maintenance.md)。

没讲什么：

- 未给出任何具体工具、平台或知识库产品的实现与对比[^kb-curation]。
- 未给出模板的具体字段清单、自动化检查的脚本实现或度量指标[^kb-curation]。
- 除「六个月」「32K 上下文」「一年内可能改两版」「按季度更替」「每季度一次删减评审」外，未给出其它量化阈值或统计口径[^kb-curation]。
- 延伸阅读仅列出三个外部条目（Diátaxis 文档分类框架、The Turing Way 手册、Model Context Protocol 规范的版本化发布方式），未展开论述[^kb-curation]。

[^kb-curation]: 《如何维护一份不过时的 AI 知识库》，`/raw/80-frontier-knowledge-curation.md`，来源分层 / 时效标记与版本化 / 交叉引用与去重 / 评审流程 / 让维护可持续 / 延伸阅读 各节。
