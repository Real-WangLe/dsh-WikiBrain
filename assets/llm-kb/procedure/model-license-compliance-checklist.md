---
type: Procedure
title: 模型许可合规检查清单：许可类型、限制、义务与供应链
description: 从许可类型与版本、使用限制、义务、部署形态、数据与输出、供应链、地域与行业七个方面审查模型许可，并把审查前置到选型阶段。
tags:
  - 模型许可
  - 合规
  - 开源定义
  - 开放权重
  - 供应链
  - EU AI Act
  - 监管角色
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:14:51+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:17:39+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:27+08:00
x-wiki-brain-content-hash: sha256:ece59360562951441f548602e1d91e90035cac434b9b446b996b6c791fce9dbb
sources:
  - id: frontier-regulation
    resource: /raw/78-frontier-regulation.md
    title: 78-frontier-regulation.md
  - id: frontier-licensing
    resource: /raw/76-frontier-licensing.md
    title: 76-frontier-licensing.md
---

# 模型许可合规检查清单：许可类型、限制、义务与供应链

## 适用条件

- 在选型阶段引入任何第三方模型之前，无论形态是开放权重、社区许可还是托管推理服务[^frontier-licensing]。
- 已上线模型的许可版本发生变更，或到达内部约定的复核时间时[^frontier-licensing]。
- 对外宣传中准备使用「开源」一词之前[^frontier-licensing]。
- 产品面向欧盟市场，或下游客户在欧盟境内使用该模型时：许可审查之外还要叠加监管义务审查，先判定自己在法案下处于什么角色[^frontier-regulation]。

判断许可时需要先分清三种常被混为一谈的东西：真正的开源（代码、数据、权重都按被认可的开源许可发布）、开放权重（权重可下载但许可带限制）、仅开放推理服务。把「开放权重但限制商用」的模型直接装进产品，是常见的踩坑方式[^frontier-licensing]。术语辨析见 [模型许可与开源定义](../concept/model-licensing-and-open-source-definition.md)，形态差异见 [开放权重与闭源 API](../concept/open-weights-vs-closed-api.md)。

许可与监管是两条独立的审查线：许可回答「能不能用、要履行什么义务」，监管回答「这个用途允不允许、要交什么证据」。欧盟《人工智能法案》的核心不是「管模型」，而是「按用途定风险、按风险定义务」[^frontier-regulation]。

## 步骤

1. 判定监管角色：盘点有哪些 AI 用例、预期用途是什么，确认自己处于提供者、部署者、进口商还是分销商；角色决定义务，判错角色是最常见的合规事故来源[^frontier-regulation]。企业用第三方接口搭应用，通常落在部署者位置[^frontier-regulation]。角色分工详见 [EU AI Act 按角色的义务分工](../concept/eu-ai-act-obligations-by-role.md)。
2. 按预期用途定风险等级：法案按风险从高到低分不可接受风险（直接禁止）、高风险（附件清单场景，须满足整套合规要求）、有限风险（主要是透明度义务）、最小风险（不额外约束）四档；关键点是按用途分级、不按模型分级，同一个基础模型用在客服是有限风险，用在简历筛选就是高风险[^frontier-regulation]。合规第一步永远是写清预期用途[^frontier-regulation]。
3. 确认许可类型与版本：记录具体是哪个许可、哪个版本，是否允许商用，是否允许闭源分发[^frontier-licensing]。
4. 核对使用限制：检查是否存在用户规模或营收门槛、竞品限制、可接受使用政策；门槛类条款原文只说明「设一个月活用户数阈值」的典型做法，具体数值原文未给出，须以许可原文为准[^frontier-licensing]。
5. 清点义务：署名要求、许可文本随附、衍生模型许可沿用（传播相同许可）、变更说明[^frontier-licensing]。
6. 核对部署形态：本地部署、托管服务、嵌入硬件是否都落在许可范围内，部分许可对「托管服务」有单独约定[^frontier-licensing]。
7. 审查数据与输出：训练数据来源是否可追溯；输出用于训练其他模型是否被允许[^frontier-licensing]。
8. 核查供应链：模型卡、第三方组件许可、量化或微调后的衍生版本是否仍受原许可约束[^frontier-licensing]。
9. 核对地域与行业：所在地区的 AI 监管要求（如透明度、风险评估义务）是否叠加额外责任[^frontier-licensing]。面向欧盟时逐项对照法案义务——高风险系统提供者需建立贯穿生命周期的风险管理体系、训练与验证数据治理（相关性、代表性、偏差检查）、技术文档与自动日志、透明与人类监督、准确性与鲁棒性、网络安全，并通过合格评定；部署者则要按说明使用、指派具备能力的人类监督、监控运行、保留日志、对受影响人员告知[^frontier-regulation]。
10. 建立内部模型清单：记录每个模型的许可版本、限制条款、审查结论与复核时间；对含用户规模门槛的许可，提前估算增长曲线，避免超标后临时换模型[^frontier-licensing]。
11. 补齐文档与追溯链路：技术文档至少要能回答能力与局限、训练数据的来源与处理、评测方法与结果（含失败案例）、已知失效模式、适用的输入分布；严重事件须在规定时限内向监管机构报告，因此必须提前建好日志与追溯链路，否则事发时拿不出证据[^frontier-regulation]。
12. 做供应商尽调与框架映射：采购模型或接口时至少索取模型卡与技术文档、评测报告（尤其危险能力与偏差）、训练数据摘要、安全事件历史、数据处理地点与留存政策、模型弃用条款、是否声明系统性风险；拿不到这些材料的供应商，等于把风险转移给你[^frontier-regulation]。同时用一套控制项映射 NIST 人工智能风险管理框架、ISO/IEC 42001 与 OECD 原则，比分别做三套文档现实得多[^frontier-regulation]。

许可条款可能随版本更新，长期项目需评估条款变更风险，相关风险面见 [供应商风险与版本漂移](../concept/vendor-risk-and-version-drift.md)[^frontier-licensing]。

## 注意

- **开放权重不等于开源**：OSI 的开源 AI 定义要求可自由使用、研究、修改、共享，并提供「首选修改形式」——对模型而言通常包括权重、推理代码，以及足以让他人重建或实质性修改系统的数据信息；多数所谓「开源大模型」只满足前一半[^frontier-licensing]。
- **许可光谱差异很大**：Apache 2.0、MIT 这类传统许可限制最少，适合希望自由商用与闭源的场景；负责任 AI 许可一类在条款中直接写入使用限制；各家自研的社区许可介于两者之间，必须逐条读[^frontier-licensing]。
- **训练数据许可与输出权利要分开看**：前者影响模型能否合法发布，数据来源不透明时风险由发布方承担；后者多数许可把输出权利让给使用者，但同时要求使用者对自己用输出做的事负责[^frontier-licensing]。
- **输出未必可自由使用**：多数司法辖区倾向认为纯机器生成内容难以获得版权，但若输出复现了训练数据中的受保护片段，仍可能侵权；品牌文案、代码、图像等高风险场景应做人工审核与来源核查[^frontier-licensing]。
- **宣传口径**：对外宣传时用「开放权重」而非「开源」，既准确也降低法律风险[^frontier-licensing]。
- **开源不等于免责**：法案对自由开源的权重模型有豁免，但豁免有边界，系统性风险相关义务与部分透明度义务仍然存在[^frontier-regulation]。
- **只调用接口不等于没事**：部署者义务独立存在，不因为模型由供应商托管而消失[^frontier-regulation]。
- **合规不是一次性文档工作**：法案要求持续监控，文档只是证据；把合规当成上线前交一次材料，是最常见的误判之一[^frontier-regulation]。
- **不要忽略下游用途**：责任会沿供应链传导，合同要写清用途限制与审计权[^frontier-regulation]。
- **GPAI 提供者有独立义务**：维护技术文档（含训练与测试过程、评测结果）、提供训练数据内容摘要、制定版权合规政策、向下游提供必要信息；被判定具有系统性风险的通用模型还要额外承担模型评估与对抗测试、系统性风险评估与缓解、严重事件报告、网络安全保护，且这些系统性风险义务不适用开源豁免[^frontier-regulation]。
- **生成内容标识**：有限风险场景下聊天机器人须告知用户在与 AI 交互，深度伪造内容要标注，生成内容宜带机器可读标识；具体技术标准仍不统一[^frontier-regulation]。
- 本清单的许可部分原始出处摘要见 [模型许可与开源定义：权重、数据与商用限制](../source/frontier-licensing.md)[^frontier-licensing]；监管部分见 [AI 监管：EU AI Act 与合规要点](../source/frontier-regulation.md)[^frontier-regulation]。

[^frontier-licensing]: 76-frontier-licensing.md —《模型许可与开源定义：权重、数据与商用限制》，含「企业合规检查清单」与「实践建议」两节。
[^frontier-regulation]: 78-frontier-regulation.md —《AI 监管：EU AI Act 与合规要点》，含「风险分级」「GPAI 与高风险系统的义务分工」「透明度、文档与事件报告」「企业落地」「常见误区」各节。
