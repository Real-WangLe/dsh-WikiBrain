---
type: Procedure
title: 知识库评审与过期清理流程
description: 新页或大改先做事实核查，按最后核对日期把超期页面送入复核队列，冲突并列两种说法并留变更记录，再配合自动化检查与季度删减维持知识库。
tags:
  - 知识库
  - 评审
  - 过期清理
  - 流程
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:53:06+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:20+08:00
x-wiki-brain-content-hash: sha256:da45be84df7f225390c5392de8614a9fb72b57039ca4903278f87dbb162d78cd
sources:
  - id: kb-curation
    resource: /raw/80-frontier-knowledge-curation.md
    title: 80-frontier-knowledge-curation.md
---

# 知识库评审与过期清理流程

本流程把「写完」之后的维护动作固定下来：核查、过期清理、冲突标注、留痕与周期性删减。AI 领域知识半衰期很短，模型版本按季度更替，接口与工具规范一年内可能改两版，去年的「最佳实践」今年可能已被推翻，因此维护的核心是设计一套让内容能被质疑、被更新、被追溯的机制，否则知识库会退化成一份看起来完整、实际误导人的文档。[^kb-curation]

# 适用条件

- 新建页面，或对已有页面做大改之后：先进入事实核查环节。[^kb-curation]
- 定期巡检：按最后核对日期排序，把超期页面送进复核队列。[^kb-curation]
- 两个来源对同一问题给出不同结论时：进入冲突标注环节，而不是二选一。[^kb-curation]
- 每季度一次的删减评审：判断哪些内容已不再成立。[^kb-curation]
- 页面的来源标注是否合规，按[来源分层](../concept/knowledge-base-source-tiers.md)的规则检查；时效标记与版本范围按[时效标记与版本化](../concept/knowledge-base-freshness-versioning.md)检查；结构性腐化按[交叉引用与去重](../concept/knowledge-base-structure-and-dedup.md)检查。[^kb-curation]

# 步骤

1. **事实核查**：由第二人核对关键结论是否有来源支撑；核对的是「来源是否说了这件事」，而不只是「来源是否存在」。[^kb-curation]
2. **排定复核队列**：按最后核对日期排序页面，超过阈值的页面进入复核队列（原文举例为六个月，具体阈值原文未给出确定值）；优先复核高频访问页。[^kb-curation]
3. **更新易变区块**：价格、上下文长度、榜单名次、接口参数等易变内容应单独设区块，更新时只改这一块，并在页首记录变更。[^kb-curation]
4. **标注冲突**：两个来源给出不同结论时，不要悄悄选一个，而应并列写出两种说法、各自的条件与证据强度，并标注存在争议。[^kb-curation]
5. **留下变更记录**：记录谁在何时改了什么、依据是什么，便于回溯。[^kb-curation]
6. **处理过时页面**：不要直接删除，标记为「历史」并说明被什么取代——旧结论的失效原因本身是有价值的知识。[^kb-curation]
7. **结构检查**：定期做孤页检查（没有任何入链的页面）与死链检查，这两项能发现大部分结构腐化。[^kb-curation]
8. **跑自动化机械检查**：用工具检查死链、缺字段、超期页面，减少人工负担。[^kb-curation]
9. **季度删减评审**：删掉不再成立的内容比新增更重要。[^kb-curation]

# 注意

- 结论性表述尽量挂一手来源；把「常见做法」与「已验证的事实」分开写；对无法核实的内容，宁可删掉也不要用模糊措辞含糊带过。[^kb-curation]
- 每页至少写清三件事：最后核对日期、适用的模型或版本范围、以及这条结论依赖的前提（原文举例：「在 32K 上下文内」）。[^kb-curation]
- 模型名写具体快照而非泛称；引用规范时写版本号。[^kb-curation]
- 同一事实只在一个地方详写，其它地方链接过去，避免同一句话在十页里出现十个版本；对同义术语建别名表，否则搜索会漏。[^kb-curation]
- 明确责任人：没有 owner 的知识库不会更新。维护成本必须低于收益，否则一定停摆——把知识库接入日常工作流、用模板降低写作门槛，是可参考的做法，详见[可持续维护](../concept/knowledge-base-sustainable-maintenance.md)。[^kb-curation]
- 本流程的整体背景与出处摘要见[知识库维护方法（资料摘要）](../source/knowledge-base-curation.md)。[^kb-curation]

[^kb-curation]: 《如何维护一份不过时的 AI 知识库》（/raw/80-frontier-knowledge-curation.md）「评审流程」「时效标记与版本化」「交叉引用与去重」「来源分层」「让维护可持续」各节。
