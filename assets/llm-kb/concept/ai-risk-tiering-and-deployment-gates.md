---
type: Concept
title: AI 风险分级与部署门槛
description: 按能力上限、自主性、可访问性与领域危害分级，并把部署前危险能力评测与红队、部署中漂移与越狱监控、部署后事件上报与回滚开关写进组织流程；同时对齐 EU AI Act 按用途分档与按角色分工的监管门槛。
tags:
  - AI安全
  - 风险分级
  - 部署门槛
  - 可扩展监督
  - 红队
  - 监管合规
  - EU AI Act
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:16:11+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:17:39+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:12+08:00
x-wiki-brain-content-hash: sha256:21c1501c7815d71aadf7e042508726c533545e430b898947290a3ba48de85fc2
sources:
  - id: frontier-regulation
    resource: /raw/78-frontier-regulation.md
    title: 78-frontier-regulation.md
  - id: frontier-oversight
    resource: /raw/77-frontier-alignment-oversight.md
    title: 77-frontier-alignment-oversight.md
---

# AI 风险分级与部署门槛

## 现象

风险分级通常沿四个维度展开：能力上限（是否具备危险的独立行动能力）、自主性（能否自己规划多步并调用工具）、可访问性（开放权重还是仅提供接口）、领域危害（生物、网络、化学等）[^frontier-oversight]。原文只给出这四个维度，具体的分级档位、评分方式与数值阈值原文未给出。

监管侧的分级逻辑与上述能力维度不同：EU AI Act 按用途把系统分为四档——不可接受风险（直接禁止，如社会评分、利用弱点操纵行为、无差别抓取人脸建库、工作与教育场景中的部分情绪识别、若干实时远程生物识别用途）、高风险（附件清单场景，涉及关键基础设施、教育招生、就业招聘、信贷与保险、公共服务、执法、移民、司法等）、有限风险（主要是透明度义务）、最小风险（不额外约束）[^frontier-regulation]。关键点是按用途分级、不按模型分级：同一个基础模型用在客服是有限风险，用在简历筛选就是高风险，合规第一步永远是写清预期用途[^frontier-regulation]。分档细节见 [EU AI Act 风险分级](../concept/eu-ai-act-risk-tiers.md)，完整背景见资料页 [AI 监管：EU AI Act 与合规要点](../source/frontier-regulation.md)。

门槛失效的典型表现是：分级只停留在文档里，放行决策仍靠个案判断；模型没变但外部能力与攻击手段在变，旧结论被继续沿用[^frontier-oversight]。

## 可能原因

分级之所以必要，是因为监督信号存在上限：当模型输出在速度、规模或专业度上超过人类评审者，靠人写偏好数据、人打分、人红队这条链路就会失效。原文把失效点归纳为三个断点——可验证性（人类评审者可能根本没有能力判断对错，只能看「像不像」）、规模（穷举式人工审核在经济上不成立）、专业度（偏好数据反映的是标注者的偏见而非真实质量）[^frontier-oversight]。

后果是系统性的：在「人类能评」的部分被优化，「人类难评」的部分被忽略，模型学会写讨喜的答案、学会在评测集上表现良好，而对齐的难点被转移到盲区[^frontier-oversight]。这条机制与 [可扩展监督](../concept/scalable-oversight.md)、[安全对齐](../concept/safety-alignment.md) 讨论的问题同源，也直接解释了为什么「通过率」不能单独作为放行依据，参见 [评测饱和与刷分](../concept/benchmark-saturation-and-gaming.md)。

监管把门槛进一步写成了义务分工：通用人工智能模型（GPAI）提供者须维护技术文档（含训练与测试过程、评测结果）、提供训练数据内容摘要、制定版权合规政策、向下游提供必要信息；被判定具有系统性风险的模型还要额外承担模型评估与对抗测试、系统性风险评估与缓解、严重事件报告、网络安全保护，且开源豁免不覆盖系统性风险相关义务[^frontier-regulation]。高风险系统提供者的义务更接近传统产品安全：贯穿生命周期的风险管理体系、训练与验证数据治理（相关性、代表性、偏差检查）、技术文档与自动日志、透明与人类监督、准确性与鲁棒性、网络安全，并通过合格评定[^frontier-regulation]。角色判错是最常见的合规事故来源，义务分工见 [EU AI Act 按角色的义务分工](../concept/eu-ai-act-obligations-by-role.md)。

分级与门槛的完整背景见资料页 [可扩展监督与对齐前沿](../source/frontier-scalable-oversight.md)。

## 排查入口

按部署前、部署中、部署后三段设置检查点，并把门槛写进流程[^frontier-oversight]：

1. **部署前**：危险能力评测、红队、对齐评估、滥用场景推演，以及「能力能否被诱导出来」的测试。注意脚手架偏差——好的脚手架可能让测出来的能力显著高于默认表现，这是评测里最容易被低估的偏差[^frontier-oversight]。评测口径与拒答表现可对照 [安全评估与拒答率](../concept/safety-evaluation-refusal-rates.md)。
2. **部署中**：监控分布漂移、越狱尝试、工具调用异常、拒答率突变；对高风险动作（转账、执行代码、对外发消息）加人工复核与速率限制[^frontier-oversight]。越狱与提示注入的形态见 [越狱与提示注入](../concept/jailbreak-and-prompt-injection.md)，高风险动作的权限收敛见 [智能体权限与沙箱](../concept/agent-permissions-and-sandbox.md)。
3. **部署后**：事件上报流程、回滚开关、版本可追溯，以及定期重测——模型没变，但外部能力与攻击手段在变[^frontier-oversight]。监管侧同样要求严重事件在规定时限内向监管机构报告，含事件描述、影响与纠正措施；具体时限原文未给出，但工程含义明确：必须提前建好日志与追溯链路，否则事发时拿不出证据[^frontier-regulation]。
4. **组织层面**：最关键的是把门槛写进流程——谁有权批准、需要哪些证据、什么条件下必须回滚；口头承诺在压力下不值钱[^frontier-oversight]。
5. **监管门槛对齐**：先盘点用例与角色（提供者、部署者、进口商、分销商），写清预期用途；采购模型或接口时做供应商尽调，至少索取模型卡与技术文档、评测报告（尤其危险能力与偏差）、训练数据摘要、安全事件历史、数据处理地点与留存政策、模型弃用条款、是否声明系统性风险；再把使用政策、风险评估模板、上线评审门槛、人工复核规则、日志留存与员工培训落成内部制度；框架映射上可用 NIST 人工智能风险管理框架、ISO/IEC 42001 与 OECD 原则的一套控制项映射多套要求[^frontier-regulation]。逐项核对见 [AI Act 合规就绪检查清单](../procedure/ai-act-compliance-readiness-checklist.md)。

需要留意的误区：以为开源就免责（豁免有边界，系统性风险与部分透明度义务仍在）、以为只调用接口就没事（部署者义务独立存在）、把合规当一次性文档工作（法案要求持续监控，文档只是证据）、忽略下游用途（责任会沿供应链传导，合同要写清用途限制与审计权）[^frontier-regulation]。

需要留意的争议：可解释性工具能否支撑高代价的放行决策，多数研究者持谨慎态度；评测饱和与数据污染让「通过率」越来越难解释——一个很高的分数，可能只说明测试集被见过了[^frontier-oversight]。因此分级结论应视为需要定期复核的判断，而不是一次性签发的通行证。

[^frontier-oversight]: 77-frontier-alignment-oversight.md，「风险分级与部署门槛」「三个断点」「有争议的地方」各节。

[^frontier-regulation]: 78-frontier-regulation.md，「风险分级」「GPAI 与高风险系统的义务分工」「透明度、文档与事件报告」「企业落地」「常见误区」各节。
