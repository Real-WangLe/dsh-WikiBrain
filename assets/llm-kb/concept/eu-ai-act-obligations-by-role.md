---
type: Concept
title: EU AI Act 义务分工：GPAI 提供者、高风险系统提供者与部署者
description: GPAI 提供者需技术文档、训练数据摘要、版权政策与下游信息；系统性风险模型另需评估、对抗测试、事件报告与网络安全；高风险系统提供者与部署者各有生命周期义务。
tags:
  - AI监管
  - EU-AI-Act
  - GPAI
  - 合规义务
  - 角色判定
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:17:39+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:49+08:00
x-wiki-brain-content-hash: sha256:367fa9eb13e75d82bb0b6dd43f77e698de9f5225a25162d9a2f547587ce809e1
sources:
  - id: frontier-regulation
    resource: /raw/78-frontier-regulation.md
    title: 78-frontier-regulation.md
---

# EU AI Act 义务分工：GPAI 提供者、高风险系统提供者与部署者

## 现象

EU AI Act 的核心不是「管模型」，而是「按用途定风险、按风险定义务」；因此同一部法律对不同角色开出的是不同的义务清单，而不是一套统一要求[^frontier-regulation]。义务至少分成三组：通用人工智能模型（GPAI）提供者、高风险系统提供者、部署者[^frontier-regulation]。

**GPAI 提供者的独立义务**包括：维护技术文档（含训练与测试过程、评测结果）、提供训练数据内容摘要、制定版权合规政策、向下游提供必要信息以便其履行义务[^frontier-regulation]。

被判定具有**系统性风险**的通用模型还要额外承担：模型评估与对抗测试、系统性风险评估与缓解、严重事件报告、网络安全保护[^frontier-regulation]。开源豁免对自由开源的权重模型适用，但系统性风险相关的义务不豁免[^frontier-regulation]。义务分阶段落地，具体生效时间表原文未给出，规划时应查最新官方文本[^frontier-regulation]。

**高风险系统提供者**的义务更接近传统产品安全：贯穿生命周期的风险管理体系、训练与验证数据治理（相关性、代表性、偏差检查）、技术文档与自动日志、透明与人类监督、准确性与鲁棒性、网络安全，并通过合格评定[^frontier-regulation]。哪些用途落入高风险，见 [EU AI Act 风险分级](../concept/eu-ai-act-risk-tiers.md)。

**部署者也不是旁观者**：按说明使用、指派具备能力的人类监督、监控运行、保留日志、对受影响人员告知；企业用第三方接口搭应用，通常落在部署者位置[^frontier-regulation]。

透明度与事件报告是跨角色的共同要求：技术文档至少要能回答能力与局限、训练数据的来源与处理、评测方法与结果（含失败案例）、已知失效模式、适用的输入分布；模型卡与系统卡是面向外部的摘要，写明用途、限制、评测结论与已知风险[^frontier-regulation]。严重事件要在规定时限内向监管机构报告，含事件描述、影响与纠正措施，但原文未给出具体时限数值[^frontier-regulation]。生成内容标识要求合成内容带机器可读标记、深度伪造显式披露，具体技术标准仍不统一[^frontier-regulation]。

## 可能原因

义务错配的根源在于分级维度与角色维度被混为一谈：法案按用途分级、不按模型分级，同一个基础模型用在客服是有限风险，用在简历筛选就是高风险，因此合规第一步永远是写清预期用途[^frontier-regulation]。分级逻辑与上线闸门的对应关系见 [AI 风险分级与上线闸门](../concept/ai-risk-tiering-and-deployment-gates.md)。

角色判错是最常见的合规事故来源：第一步盘点就要确认自己处于提供者、部署者、进口商还是分销商，角色决定义务[^frontier-regulation]。

原文列出的四类典型误区，正是义务被低估的常见成因[^frontier-regulation]：

- 以为开源就免责——豁免有边界，系统性风险与部分透明度义务仍在，边界判定参见 [模型许可与开源定义](../concept/model-licensing-and-open-source-definition.md)。
- 以为只调用接口就没事——部署者义务独立存在。
- 把合规当一次性文档工作——法案要求持续监控，文档只是证据。
- 忽略下游用途——责任会沿供应链传导，合同要写清用途限制与审计权。

此外，采购第三方模型或接口时若拿不到模型卡、评测报告、训练数据摘要等材料，风险实际上被转移给了使用方，这与 [供应商风险与版本漂移](../concept/vendor-risk-and-version-drift.md) 描述的问题同源[^frontier-regulation]。

## 排查入口

按原文给出的企业落地顺序逐项核对，可把「我该承担哪些义务」落到可验证的动作上[^frontier-regulation]：

1. 盘点与角色判定：列出有哪些 AI 用例、预期用途是什么、自己处于提供者、部署者、进口商还是分销商。
2. 数据治理：训练与微调数据的来源合法性、版权、个人信息保护、质量与偏差；用第三方数据要留授权凭证。
3. 供应商尽调：采购模型或接口时至少索取模型卡与技术文档、评测报告（尤其危险能力与偏差）、训练数据摘要、安全事件历史、数据处理地点与留存政策、模型弃用条款、是否声明系统性风险。
4. 内部制度：使用政策、风险评估模板、上线评审门槛、人工复核规则、日志留存、员工培训；小团队可借用成熟框架的控制项。
5. 框架映射：NIST 人工智能风险管理框架、ISO/IEC 42001 管理体系、OECD 原则与法案要求大量重叠，用一套控制项映射多套要求。

工程侧的前置条件是日志与追溯链路：严重事件报告要求拿出事件描述、影响与纠正措施，若不提前建好日志与追溯链路，事发时拿不出证据[^frontier-regulation]。

逐项可执行的核对表见 [AI Act 合规就绪检查清单](../procedure/ai-act-compliance-readiness-checklist.md)；本页所依据的原始资料摘要见 [78-frontier-regulation.md](../source/frontier-regulation.md)。

[^frontier-regulation]: 78-frontier-regulation.md，《AI 监管：EU AI Act 与合规要点》——风险分级、GPAI 与高风险系统的义务分工、透明度/文档/事件报告、企业落地与常见误区各节。
