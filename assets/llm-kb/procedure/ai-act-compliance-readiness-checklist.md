---
type: Procedure
title: EU AI Act 合规落地检查清单：角色、数据、供应商与制度
description: 从盘点 AI 用例与判定提供者/部署者角色开始，依次做数据治理、供应商尽调、内部制度与框架映射，并保留日志与事件报告链路。
tags:
  - AI合规
  - EU-AI-Act
  - 供应商管理
  - 流程
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:17:39+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:03+08:00
x-wiki-brain-content-hash: sha256:e8338fb898bceb294b706df4ad8c9bf5385adb418b6a4a979e4ced50e4405a47
sources:
  - id: frontier-regulation
    resource: /raw/78-frontier-regulation.md
    title: 78-frontier-regulation.md
---

# EU AI Act 合规落地检查清单：角色、数据、供应商与制度

## 适用条件

- 适用于计划上线或已经上线 AI 用例、需要按欧盟《人工智能法案》（AI Act）自证合规的企业团队。法案的核心不是「管模型」，而是「按用途定风险、按风险定义务」，实际变化是需要一套能说清「系统干什么、风险多高、凭什么证据放行」的文档体系，以及持续监控与事件报告流程[^frontier-regulation]。
- 用第三方接口搭应用的企业，通常落在部署者位置，部署者义务独立存在[^frontier-regulation]。
- 义务分阶段落地，规划时应查最新官方文本[^frontier-regulation]。
- 风险分级口径见 [EU AI Act 风险分级](../concept/eu-ai-act-risk-tiers.md)，各角色的义务分工见 [EU AI Act 按角色的义务分工](../concept/eu-ai-act-obligations-by-role.md)。

## 步骤

1. 盘点 AI 用例，逐个写清预期用途。合规第一步永远是写清预期用途，因为分级按用途、不按模型：同一个基础模型用在客服是有限风险，用在简历筛选就是高风险[^frontier-regulation]。
2. 判定自身角色：提供者、部署者、进口商还是分销商。角色决定义务，判错角色是最常见的合规事故来源[^frontier-regulation]。
3. 做数据治理：核对训练与微调数据的来源合法性、版权、个人信息保护、质量与偏差；使用第三方数据要留授权凭证[^frontier-regulation]。
4. 做供应商尽调：采购模型或接口时至少索取模型卡与技术文档、评测报告（尤其危险能力与偏差）、训练数据摘要、安全事件历史、数据处理地点与留存政策、模型弃用条款、是否声明系统性风险；拿不到这些材料的供应商，等于把风险转移给你[^frontier-regulation]。版本与依赖侧的持续跟踪见 [供应商风险与版本漂移](../concept/vendor-risk-and-version-drift.md)。
5. 建内部制度：使用政策、风险评估模板、上线评审门槛、人工复核规则、日志留存、员工培训；小团队可借用成熟框架的控制项[^frontier-regulation]。
6. 做框架映射：NIST 人工智能风险管理框架、ISO/IEC 42001 管理体系、OECD 原则与法案要求大量重叠，用一套控制项映射多套要求，比分别做三套文档现实得多；跨境还要看规则矩阵，不同辖区的分级、备案、标识要求不同[^frontier-regulation]。
7. 准备技术文档与对外摘要：技术文档至少要能回答能力与局限、训练数据的来源与处理、评测方法与结果（含失败案例）、已知失效模式、适用的输入分布；模型卡与系统卡是面向外部的摘要，写用途、限制、评测结论与已知风险[^frontier-regulation]。
8. 建日志与事件报告链路：严重事件要在规定时限内向监管机构报告，含事件描述、影响与纠正措施；必须提前建好日志与追溯链路，否则事发时拿不出证据[^frontier-regulation]。原文未给出具体时限数值。
9. 若涉及开源权重模型，核对豁免边界：开源豁免对自由开源的权重模型适用，但系统性风险相关的义务不豁免[^frontier-regulation]。开源判定与许可口径见 [模型许可与开源定义](../concept/model-licensing-and-open-source-definition.md)，逐项核对见 [模型许可合规检查清单](../procedure/model-license-compliance-checklist.md)。

## 注意

- 以为开源就免责：豁免有边界，系统性风险与部分透明度义务仍在[^frontier-regulation]。
- 以为只调用接口就没事：部署者义务独立存在[^frontier-regulation]。
- 把合规当一次性文档工作：法案要求持续监控，文档只是证据[^frontier-regulation]。
- 忽略下游用途：责任会沿供应链传导，合同要写清用途限制与审计权[^frontier-regulation]。
- 生成内容标识要求合成内容带机器可读标记、深度伪造显式披露，具体技术标准仍不统一[^frontier-regulation]。
- 本页只覆盖落地动作清单；法案条文原文、风险分级清单与 GPAI 义务细节请回查 [AI 监管：EU AI Act 与合规要点](../source/frontier-regulation.md)。

[^frontier-regulation]: 78-frontier-regulation.md —「AI 监管：EU AI Act 与合规要点」
