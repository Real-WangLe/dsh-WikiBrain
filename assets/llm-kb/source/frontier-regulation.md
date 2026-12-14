---
type: Source
title: AI 监管：EU AI Act 与合规要点（资料摘要）
description: 一份讲 EU AI Act 按用途分四档风险、GPAI 与高风险系统义务分工、透明度与事件报告，以及企业角色判定、数据治理、供应商尽调和框架映射的资料。
tags:
  - AI监管
  - 合规
  - EU-AI-Act
  - 风险管理
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:17:39+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:28+08:00
x-wiki-brain-content-hash: sha256:7017a87ac547bd4cc971122a4e9bf6f2c85bd9bae6070e453206f31cd8e38881
sources:
  - id: frontier-regulation
    resource: /raw/78-frontier-regulation.md
    title: 78-frontier-regulation.md
---

# AI 监管：EU AI Act 与合规要点（资料摘要）

# 资料信息

- 标题：AI 监管：EU AI Act 与合规要点
- 版本、作者、生效日期：原文未给出
- 资料性质：面向企业落地的法案要点梳理，不是官方法规文本；原文明确提示「义务分阶段落地，规划时应查最新官方文本」[^frontier-regulation]
- 本页定位：只做摘要与索引，具体结论以原文和官方文本为准

# 覆盖范围

**讲了什么**

- 立法定位：欧盟《人工智能法案》（AI Act）试图统一覆盖 AI 全生命周期，核心思路是「按用途定风险、按风险定义务」，而不是「管模型」[^frontier-regulation]。
- 风险分级：按风险从高到低分四档——不可接受风险（直接禁止，如社会评分、利用弱点操纵行为、无差别抓取人脸建库、工作与教育场景中的部分情绪识别、若干实时远程生物识别用途）、高风险（附件清单场景，涉及关键基础设施、教育招生、就业招聘、信贷与保险、公共服务、执法、移民、司法等）、有限风险（主要是透明度义务）、最小风险（垃圾邮件过滤、游戏 AI 等，不额外约束）。关键点是按用途分级、不按模型分级：同一个基础模型用在客服是有限风险，用在简历筛选就是高风险，合规第一步永远是写清预期用途[^frontier-regulation]。详见 [EU AI Act 风险分级](../concept/eu-ai-act-risk-tiers.md)。
- 义务分工：通用人工智能模型（GPAI）提供者需维护技术文档（含训练与测试过程、评测结果）、提供训练数据内容摘要、制定版权合规政策、向下游提供必要信息；被判定具有系统性风险的通用模型还要额外承担模型评估与对抗测试、系统性风险评估与缓解、严重事件报告、网络安全保护。高风险系统提供者的义务更接近传统产品安全：贯穿生命周期的风险管理体系、训练与验证数据治理（相关性、代表性、偏差检查）、技术文档与自动日志、透明与人类监督、准确性与鲁棒性、网络安全，并通过合格评定。部署者同样有独立义务：按说明使用、指派具备能力的人类监督、监控运行、保留日志、对受影响人员告知；企业用第三方接口搭应用，通常落在部署者位置[^frontier-regulation]。详见 [EU AI Act 按角色划分的义务](../concept/eu-ai-act-obligations-by-role.md)。
- 透明度、文档与事件报告：技术文档至少要能回答能力与局限、训练数据的来源与处理、评测方法与结果（含失败案例）、已知失效模式、适用的输入分布；模型卡与系统卡是面向外部的摘要。严重事件要在规定时限内向监管机构报告，含事件描述、影响与纠正措施，因此必须提前建好日志与追溯链路。生成内容标识要求合成内容带机器可读标记、深度伪造显式披露，但具体技术标准仍不统一[^frontier-regulation]。
- 企业落地五步：①盘点与角色判定（提供者、部署者、进口商还是分销商，角色决定义务，判错角色是最常见的合规事故来源）；②数据治理（来源合法性、版权、个人信息保护、质量与偏差，用第三方数据要留授权凭证）；③供应商尽调（索取模型卡与技术文档、评测报告、训练数据摘要、安全事件历史、数据处理地点与留存政策、模型弃用条款、是否声明系统性风险）；④内部制度（使用政策、风险评估模板、上线评审门槛、人工复核规则、日志留存、员工培训）；⑤框架映射（NIST 人工智能风险管理框架、ISO/IEC 42001 管理体系、OECD 原则与法案要求大量重叠，用一套控制项映射多套要求）[^frontier-regulation]。这五步对应 [AI Act 合规就绪检查清单](../procedure/ai-act-compliance-readiness-checklist.md)。
- 分级与放行：原文强调文档体系要能说清「系统干什么、风险多高、凭什么证据放行」，并配持续监控与事件报告流程，这与上线门槛的设计直接相关，见 [AI 风险分级与上线门槛](../concept/ai-risk-tiering-and-deployment-gates.md)[^frontier-regulation]。
- 开源豁免的边界：开源豁免对自由开源的权重模型适用，但系统性风险相关的义务不豁免；原文把「以为开源就免责」列为常见误区之一，见 [模型许可与开源定义](../concept/model-licensing-and-open-source-definition.md)[^frontier-regulation]。
- 供应链风险：责任会沿供应链传导，合同要写清用途限制与审计权；拿不到尽调材料的供应商，等于把风险转移给你，见 [供应商风险与版本漂移](../concept/vendor-risk-and-version-drift.md)[^frontier-regulation]。
- 常见误区：以为开源就免责；以为只调用接口就没事（部署者义务独立存在）；把合规当一次性文档工作（法案要求持续监控，文档只是证据）；忽略下游用途[^frontier-regulation]。

**没讲什么**

- 具体条款编号、生效日期、过渡期时间表：原文未给出。
- 罚则金额与执法机构分工：原文未给出。
- 各成员国执行细则、跨境规则矩阵的具体辖区清单：原文只提到「不同辖区的分级、备案、标识要求不同」，未列举具体辖区[^frontier-regulation]。
- 生成内容标识的技术标准与具体参数：原文明确「具体技术标准仍不统一」，未给出数值[^frontier-regulation]。
- 原文末尾列出的延伸阅读（AI Act 官方文本与欧盟委员会配套指南、GPAI Code of Practice、NIST AI Risk Management Framework、ISO/IEC 42001、Model Cards for Model Reporting）只给名称，未给链接与版本[^frontier-regulation]。

[^frontier-regulation]: 78-frontier-regulation.md，《AI 监管：EU AI Act 与合规要点》全文（风险分级、GPAI 与高风险系统义务分工、透明度与事件报告、企业落地、常见误区、延伸阅读各节）
