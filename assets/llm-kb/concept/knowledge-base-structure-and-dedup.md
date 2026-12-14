---
type: Concept
title: 知识库结构、交叉引用与去重
description: 概念页负责机制与取舍、主题页负责任务导航，同一事实只详写一处其余链接过去，并用孤页、死链检查与别名表控制结构腐化。
tags:
  - 知识库
  - 交叉引用
  - 去重
  - 结构治理
  - 文档维护
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:53:06+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:36+08:00
x-wiki-brain-content-hash: sha256:1e520c73ee93a8af7609fcea39c7ce21420dbbfe48287cb843e34d446c17b906
sources:
  - id: kb-curation
    resource: /raw/80-frontier-knowledge-curation.md
    title: 80-frontier-knowledge-curation.md
---

# 知识库结构、交叉引用与去重

## 现象

知识库规模变大后，最典型的结构腐化表现不是「内容不够」，而是同一件事被反复重写：同一句结论在多个页面里出现多个版本，读者无法判断哪一版是当前有效的[^kb-curation]。与之伴随的还有两类结构性症状——存在没有任何入链的孤页，以及链接指向已不存在页面或已改名页面的死链；原文认为这两项检查就能发现大部分结构腐化[^kb-curation]。

另一类症状出在检索侧：同一概念存在多种叫法时没有统一入口，用不同术语搜索会互相漏检，因此需要为同义术语建立别名表[^kb-curation]。

## 可能原因

- **缺少页面分工**。原文要求知识库至少区分两类页面：概念页（一个概念一页，解释机制与取舍，相对稳定）与主题页（面向任务的导航，链接多个概念页，更新频繁）。没有这层分工时，写作位置就变得随意，重复与遗漏同时出现[^kb-curation]。
- **事实被多处详写**。正确做法是同一事实只在一个地方详写，其它地方链接过去；一旦违反，同一句话就会在多个页面里演化成多个版本[^kb-curation]。
- **链接没有方向**。原文规定链接要有方向：主题页指向概念页，概念页之间用「相关概念」互链；方向缺失会让导航层与机制层互相污染[^kb-curation]。
- **缺少机械检查**。死链与孤页检查、以及面向缺字段与超期页面的自动化检查，都属于可自动化完成的机械工作；不做这些检查，结构问题不会被主动暴露[^kb-curation]。

## 排查入口

1. **先判定页面类型**：确认该内容属于概念页还是主题页；机制与取舍写进概念页，导航与任务入口写进主题页[^kb-curation]。
2. **做去重**：定位同一事实被详写的所有位置，只保留一处详细表述，其余位置改为链接[^kb-curation]。
3. **检查链接方向**：确认主题页指向概念页、概念页之间通过「相关概念」互链，而不是反向承载导航[^kb-curation]。
4. **跑孤页与死链检查**：孤页即没有任何入链的页面；这两项检查是发现结构腐化的主要手段[^kb-curation]。
5. **补别名表**：为同义术语建立别名，避免搜索漏检[^kb-curation]。
6. **注意时效与版本标记的配套**：结构清晰的页面仍可能因内容过时而误导人，需配合最后核对日期、适用模型或版本范围与结论前提的标注一起看[^kb-curation]；这部分机制详见[时效标记与版本化](../concept/knowledge-base-freshness-versioning.md)。
7. **把结构维护放进流程**：将知识库接入日常工作流、用固定小节模板降低写作门槛、用自动化做机械检查，并明确责任人，否则结构治理本身会停摆[^kb-curation]；可持续性方面详见[知识库的可持续维护](../concept/knowledge-base-sustainable-maintenance.md)，具体执行见[知识库评审与维护流程](../procedure/knowledge-base-review-and-maintenance.md)。

本页所依据的原始资料摘要见[资料：AI 知识库策展与维护](../source/knowledge-base-curation.md)[^kb-curation]。

[^kb-curation]: 80-frontier-knowledge-curation.md，「交叉引用与去重」「评审流程」「让维护可持续」三节。
