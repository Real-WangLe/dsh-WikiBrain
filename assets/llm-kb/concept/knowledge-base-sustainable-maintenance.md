---
type: Concept
title: 知识库可持续维护：工作流、模板、自动化与责任人
description: 把知识库接入日常调研与复盘、用固定小节模板降低写作门槛、用自动化检查死链缺字段与超期页面、每季度做删减评审并明确 owner。
tags:
  - 知识库维护
  - 知识管理
  - 流程治理
  - 评审机制
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:53:06+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:38+08:00
x-wiki-brain-content-hash: sha256:58e578aa80deaeddff71966a9e4b12d648a3c25546cdfe83fab087dfb420222a
sources:
  - id: kb-curation
    resource: /raw/80-frontier-knowledge-curation.md
    title: 80-frontier-knowledge-curation.md
---

# 知识库可持续维护：工作流、模板、自动化与责任人

# 现象

- 知识库「看起来完整、实际误导人」：AI 领域知识半衰期很短，模型版本按季度更替，接口与工具规范一年内可能改两版，去年的「最佳实践」今年可能已被推翻[^kb-curation]。
- 同一句话在十页里出现十个版本：同一事实没有固定在一处详写，而是被多页各自复制并各自演进[^kb-curation]。
- 结构腐化：存在没有任何入链的孤页，以及指向不存在页面的死链；原文指出这两项检查「能发现大部分结构腐化」[^kb-curation]。
- 搜索漏检：同义术语没有建别名表，换个说法就搜不到[^kb-curation]。
- 旧结论被直接删掉：失效原因本身是有价值的知识，直接删除等于丢掉「为什么过时」[^kb-curation]。

# 可能原因

- **维护成本高于收益**：原文的硬判断是，维护成本必须低于收益，否则一定停摆[^kb-curation]。
- **没有责任人**：没有 owner 的知识库不会更新[^kb-curation]。
- **没接入日常工作流**：知识库游离在日常工作之外，只能靠额外的「专门时间」维护，于是被无限推后；可行做法是每次调研、每次复盘都产出或修订一页[^kb-curation]。
- **写作门槛过高**：页面没有固定结构，每写一页都要重新决定「写什么小节」，写作者容易放弃[^kb-curation]。
- **只增不删的惯性**：只做新增、不做删减评审，内容越积越旧；原文认为删掉不再成立的内容比新增更重要[^kb-curation]。
- **机械检查靠人肉**：死链、缺字段、超期页面这类检查如果不自动化，就不会被稳定执行[^kb-curation]。

# 排查入口

按「四个抓手」逐项对照：

1. **工作流**：知识库是否接入了每次调研与复盘？没有产出或修订页面的调研视为未闭环[^kb-curation]。
2. **模板**：新页是否套用固定小节模板（是什么、机制、取舍、实践、延伸阅读）[^kb-curation]。
3. **自动化**：死链、缺字段、超期页面是否由机器定期检查；超期阈值原文举例为六个月，并按最后核对日期排序进入复核队列，优先复核高频访问页[^kb-curation]。
4. **删减评审**：是否每季度做一次删减评审[^kb-curation]。
5. **责任人**：是否指定了明确的 owner[^kb-curation]。

各环节的展开页面：

- 资料出处与原文全貌：[资料摘要：如何维护一份不过时的 AI 知识库](../source/knowledge-base-curation.md)
- 概念页 / 主题页分工、单一事实只详写一处、孤页与死链检查、别名表：[知识库的结构与去重](../concept/knowledge-base-structure-and-dedup.md)
- 最后核对日期、适用版本范围、前提条件、易变区块与「历史」标记：[知识库的时效与版本化](../concept/knowledge-base-freshness-versioning.md)
- 事实核查、过期清理、冲突标注与变更留痕的落地步骤：[知识库评审与维护流程](../procedure/knowledge-base-review-and-maintenance.md)

[^kb-curation]: 如何维护一份不过时的 AI 知识库（/raw/80-frontier-knowledge-curation.md）：开篇「知识库的核心不是写完」、来源分层、时效标记与版本化、交叉引用与去重、评审流程、「让维护可持续」各节
