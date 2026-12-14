---
type: Concept
title: 供应商风险与版本漂移
description: 选型要评估供应商可用性历史、限流与区域部署、数据是否用于训练与日志保留、合规认证，以及不改名更新模型造成的版本漂移和锁定风险；API 锁定在提示词、工具协议、微调产物与计费模型上，开放权重锁定在硬件与框架上。监管侧还需判定提供者/部署者角色、按清单做供应商尽调并建好日志追溯链路。
tags:
  - 模型选型
  - 供应商风险
  - 版本漂移
  - 合规
  - 锁定风险
  - EU AI Act
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:29:45+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:08:18+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:17:39+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:45+08:00
x-wiki-brain-content-hash: sha256:40fa9731d179671864ab0521b99f0c1f873fbecd5ca5a4b5e7dccb1c4565ffa1
sources:
  - id: frontier-regulation
    resource: /raw/78-frontier-regulation.md
    title: 78-frontier-regulation.md
  - id: frontier-open-vs-closed
    resource: /raw/71-frontier-open-vs-closed.md
    title: 71-frontier-open-vs-closed.md
  - id: eval-model-selection
    resource: /raw/50-eval-model-selection.md
    title: 50-eval-model-selection.md
---

# 供应商风险与版本漂移

选型的目标不是「选最强的模型」，而是「在给定约束下选最合适的模型」；公开榜单能给出能力区间，但决定项目成败的往往是榜单不测的东西，供应商风险就是其中一类[^eval-model-selection]。交付形态（开放权重还是闭源 API）会改变风险的形式，但不会消除风险：两边都有代价，只是形式不同[^frontier-open-vs-closed]。在受监管行业，供应商风险还会以监管义务的形式出现：法案按用途定风险、按风险定义务，供应商材料与角色判定直接决定合规能否放行[^frontier-regulation]。

# 现象

供应商风险在项目里通常表现为以下几类可观察现象：

- **行为突变**：供应商可能在不改名的前提下更新模型，导致同一提示词下的输出行为发生变化，而调用方代码与配置毫无改动[^eval-model-selection]。
- **可用性与吞吐波动**：稳定性取决于可用性历史、限流策略与区域部署，限流或区域覆盖不足会直接表现为调用失败或排队[^eval-model-selection]。
- **数据政策不确定**：输入是否用于训练、日志保留多久、是否支持零保留、有哪些合规认证，都属于需要事先确认的数据政策项[^eval-model-selection]。
- **迁移成本高企**：锁定风险包括专有接口的迁移成本、私有部署可行性与扩展性[^eval-model-selection]。
- **锁定点随交付形态转移**：API 的锁定在提示词、工具协议、微调产物和计费模型上；开放权重的锁定在硬件与框架上[^frontier-open-vs-closed]。
- **许可条款随版本变化**：许可条款常对商用、再分发、蒸馏、输出用途有额外限制，且不同版本可能变化，上线前应逐条读许可，而不是默认「能下载就能商用」[^frontier-open-vs-closed]。
- **监管角色错位**：企业用第三方接口搭应用，通常落在部署者位置，部署者义务独立存在；判错角色是最常见的合规事故来源[^frontier-regulation]。
- **供应商材料缺口**：采购模型或接口时若拿不到模型卡与技术文档、评测报告、训练数据摘要、安全事件历史、数据处理地点与留存政策、模型弃用条款、是否声明系统性风险，等于把风险转移给自己[^frontier-regulation]。
- **责任沿供应链传导**：忽略下游用途会带来风险，合同需写清用途限制与审计权[^frontier-regulation]。

# 可能原因

- **版本漂移**：原文明确指出这是「常被低估的风险」，根因是供应商侧的模型更新不受调用方控制，且更新不一定伴随名称变化[^eval-model-selection]。
- **锁定风险**：专有接口带来的迁移成本、私有部署可行性与扩展性限制，使更换供应商的代价被低估[^eval-model-selection]。
- **数据与合规约束**：训练用途、日志保留时长、零保留支持与合规认证的差异，构成受监管行业的否决项[^eval-model-selection]。
- **稳定性设计差异**：可用性历史、限流策略与区域部署是供应商侧的能力差异，而非调用方可以完全弥补的问题[^eval-model-selection]。
- **成本结构决定议价权**：闭源 API 是纯变动成本，价格由供应商决定；自托管是固定成本加运维，且存在为峰值并发准备、低谷仍计费的「闲置成本」，利用率低时自托管实际成本往往是 API 的数倍[^frontier-open-vs-closed]。
- **能力差距是动态的**：开放权重与闭源前沿之间通常存在数月到更久的代差，开源阵营追赶速度不慢，因此任何选型结论都会随时间失效，需要定期复核[^frontier-open-vs-closed]。
- **微调产物归属受限**：用自己的数据微调开放权重模型，输出模型的许可仍可能受上游条款约束，再分发与商用可能被限制[^frontier-open-vs-closed]。
- **豁免被误读为免责**：开源豁免对自由开源的权重模型适用，但系统性风险相关义务不豁免，部分透明度义务仍在[^frontier-regulation]。
- **合规被当成一次性文档工作**：法案要求持续监控，文档只是证据；严重事件需在规定时限内报告，具体时限原文未给出，规划时应查最新官方文本[^frontier-regulation]。
- **义务分阶段落地**：GPAI 与高风险系统的义务分阶段生效，监管要求本身也会漂移，规划时应查最新官方文本[^frontier-regulation]。

# 排查入口

1. **固定具体快照**：应对版本漂移的第一条措施是固定到具体快照，而不是跟随浮动别名[^eval-model-selection]。
2. **建立回归评测**：用回归评测持续发现行为突变，把「模型是否被供应商更新」变成可检测项[^eval-model-selection]。
3. **保留切换能力**：保留切换到备用供应商的能力，避免单一供应商成为单点[^eval-model-selection]。
4. **核对数据政策**：逐项确认输入是否用于训练、日志保留多久、是否支持零保留、有哪些合规认证[^eval-model-selection]。
5. **评估锁定成本**：评估专有接口的迁移成本、私有部署可行性与扩展性[^eval-model-selection]。
6. **纳入决策矩阵**：把稳定性与合规作为维度参与加权打分，权重由业务约束决定——受监管行业合规是否决项[^eval-model-selection]。
7. **按季度复盘**：上线后按季度复盘任务分布是否变化、模型是否被供应商更新、成本是否超预算、有没有更便宜且够用的替代品；选型不是一次性决策，而是需要持续维护的配置[^eval-model-selection]。
8. **先过合规与数据边界**：把合规与数据边界放在清单第一位，不满足就直接排除，能力再强也不能用；闭源 API 需审查数据是否用于训练、保留多久、是否可关闭、子处理方是谁、跨境路径如何，并以服务条款与数据处理附录的合同文本为准，不能依据销售口头说明[^frontier-open-vs-closed]。
9. **准备退出方案**：把提示词、工具定义、评测集与微调数据与具体供应商解耦，降低切换成本，这是对 API 锁定与开放权重锁定都有效的动作[^frontier-open-vs-closed]。
10. **做对照实验再定**：先做 2 到 4 周的对照实验，同一批真实请求分别走 API 与自托管，记录质量（人工或自动评分）、P95 延迟、每百万 token 成本、运维投入，用数据而不是先验决定[^frontier-open-vs-closed]。
11. **差距小时看工程因素**：用自己的评测集测任务能力，差距在 1 到 2 个百分点内时，成本与工程因素应当占更大权重[^frontier-open-vs-closed]。
12. **考虑混合策略**：很多团队采用基线流量自托管、突发流量走 API 的混合方式，以缓解闲置成本与峰值容量之间的矛盾[^frontier-open-vs-closed]。
13. **先盘点再定角色**：列出有哪些 AI 用例、预期用途是什么，判定自己处于提供者、部署者、进口商还是分销商；角色决定义务，判错角色是最常见的合规事故来源[^frontier-regulation]。
14. **做数据治理**：确认训练与微调数据的来源合法性、版权、个人信息保护、质量与偏差；用第三方数据要留授权凭证[^frontier-regulation]。
15. **按清单做供应商尽调**：采购模型或接口时至少索取模型卡与技术文档、评测报告（尤其危险能力与偏差）、训练数据摘要、安全事件历史、数据处理地点与留存政策、模型弃用条款、是否声明系统性风险；拿不到这些材料的供应商，等于把风险转移给你[^frontier-regulation]。
16. **建日志与追溯链路**：严重事件报告需含事件描述、影响与纠正措施，必须提前建好日志与追溯链路，否则事发时拿不出证据[^frontier-regulation]。
17. **做框架映射**：NIST 人工智能风险管理框架、ISO/IEC 42001 管理体系、OECD 原则与法案要求大量重叠，用一套控制项映射多套要求，比分别做三套文档现实得多[^frontier-regulation]。
18. **跨境看规则矩阵**：不同辖区的分级、备案、标识要求不同，跨境部署需逐辖区核对[^frontier-regulation]。

相关页面：本页是 [模型选型维度](../concept/model-selection-dimensions.md) 中的一个维度，交付形态层面的对比见 [开放权重与闭源 API](../concept/open-weights-vs-closed-api.md)，落地动作见 [模型选型流程](../procedure/model-selection-workflow.md)，原文出处见 [50-eval-model-selection.md](../source/eval-model-selection.md)。监管侧的角色划分见 [EU AI Act 按角色的义务划分](../concept/eu-ai-act-obligations-by-role.md)，合规落地动作见 [AI Act 合规就绪清单](../procedure/ai-act-compliance-readiness-checklist.md)，监管原文出处见 [78-frontier-regulation.md](../source/frontier-regulation.md)。

[^eval-model-selection]: 50-eval-model-selection.md，《如何为业务选模型：评测之外的维度》「供应商风险」「决策矩阵与复盘」两节。
[^frontier-open-vs-closed]: 71-frontier-open-vs-closed.md，《开放权重 vs 闭源 API：能力、成本与合规》「数据驻留、定制与合规」「怎么选」「常见误区」「实践建议」各节。
[^frontier-regulation]: 78-frontier-regulation.md，《AI 监管：EU AI Act 与合规要点》「GPAI 与高风险系统的义务分工」「企业落地」「常见误区」各节。
