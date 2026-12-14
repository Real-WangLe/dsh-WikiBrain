---
type: Concept
title: 开放权重与闭源 API 的交付形态取舍
description: 从成本结构、数据边界、定制能力与锁定风险比较开放权重自托管与闭源 API，并补充「开放权重不等于开源」的许可边界与选型顺序。
tags:
  - 模型选型
  - 开放权重
  - 闭源API
  - 成本结构
  - 数据合规
  - 许可合规
  - 供应商锁定
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:08:18+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:14:51+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:33+08:00
x-wiki-brain-content-hash: sha256:eea01bf3cfbf951d493dcf4ad72671f83008b1d1ea1e1f9f5c2694db96b001f6
sources:
  - id: frontier-licensing
    resource: /raw/76-frontier-licensing.md
    title: 76-frontier-licensing.md
  - id: frontier-open-vs-closed
    resource: /raw/71-frontier-open-vs-closed.md
    title: 71-frontier-open-vs-closed.md
---

# 开放权重与闭源 API 的交付形态取舍

# 现象

选型时真正要回答的不是「哪个模型更强」，而是「用哪种交付形态」。开放权重（open weights）指权重文件可下载并自部署，闭源 API 指通过接口调用托管服务；两者在成本结构、数据边界、定制能力和锁定风险上的差别，往往比榜单上几分之差更能决定项目成败[^frontier-open-vs-closed]。

- **成本形态不同**：闭源 API 是纯变动成本，按输入/输出 token 计费，无请求则无成本；自托管是固定成本加运维，包含 GPU 采购或租用、机房与电力、推理框架调优、监控与值班、模型升级[^frontier-open-vs-closed]。
- **经济性取决于利用率**：只有把卡跑满，自托管的单位 token 成本才可能低于 API；利用率低时，自托管的实际成本往往是 API 的数倍[^frontier-open-vs-closed]。
- **存在被忽略的闲置成本**：为峰值并发准备的容量在低谷时仍然计费，因此常见做法是混合策略——基线流量自托管，突发流量走 API[^frontier-open-vs-closed]。
- **数据边界不同**：自托管时输入、输出、日志、缓存全在自己掌控的环境中，便于审计、脱敏与留存；闭源 API 需审查数据是否用于训练、保留多久、是否可关闭、子处理方是谁、跨境路径如何，且必须以服务条款与数据处理附录的合同文本为准，不能依据销售口头说明[^frontier-open-vs-closed]。
- **定制深度不同**：开放权重可以改结构、换分词器、做领域继续预训练、蒸馏到小模型；闭源 API 一般只提供有限的微调或提示层定制，且可能限制用其输出训练竞品模型[^frontier-open-vs-closed]。
- **锁定形式不同**：API 的锁定在提示词、工具协议、微调产物和计费模型上；开放权重的锁定在硬件与框架上，两边都有代价[^frontier-open-vs-closed]。
- **许可边界不同**：开放权重自带一份许可文本，商用门槛、竞品限制、衍生模型条款都写在里面；闭源 API 的约束则落在服务条款与可接受使用政策上[^frontier-licensing]。

# 可能原因

上述差异来自交付形态本身，而不是某个模型的优劣：

1. **「开放权重」不等于开源**。它只承诺权重可获取；完整开源还应包含训练代码、数据与配方，而多数所谓开放模型只发布权重、推理代码和模型卡[^frontier-open-vs-closed]。开放源代码促进会（OSI）的开源 AI 定义要求可自由使用、研究、修改、共享，并提供「首选修改形式」——对模型而言通常包括权重、推理代码，以及足以让他人重建或实质性修改系统的数据信息；训练数据未公开、许可含使用限制的模型，更准确的称呼是「开放权重模型」[^frontier-licensing]。术语不是文字游戏：它决定了你能做什么，以及能否称为「开源」对外宣传。判断维度见 [模型许可与开源定义](../concept/model-licensing-and-open-source-definition.md)。
2. **可用形态分三级**：自行推理（需准备 GPU、推理框架和运维）、自行微调（继续预训练、监督微调、偏好优化，或用 LoRA 这类参数高效方法）、平台托管（第三方托管开放权重模型，按 token 计费，省运维但不省锁定）[^frontier-open-vs-closed]。
3. **许可条款带来额外约束**：许可常对商用、再分发、蒸馏、输出用途有额外限制，且不同版本可能变化；上线前应逐条读许可，而不是默认「能下载就能商用」[^frontier-open-vs-closed]。常见限制条款包括：商用门槛（达到一定用户规模或营收后需单独申请商业许可，典型做法是设一个月活用户数阈值）、署名与命名要求、竞品限制（禁止用该模型或其输出去训练、改进与之竞争的模型）、传播相同许可（衍生模型必须沿用相同条款，对希望闭源的企业是硬约束）、可接受使用政策，以及许可方保留更新条款的权利[^frontier-licensing]。对照来看，Apache 2.0、MIT 这类传统许可限制最少，适合希望自由商用与闭源的场景；负责任 AI 许可一类在条款中直接写入使用限制；各家自研的社区许可介于两者之间，差异很大，必须逐条读[^frontier-licensing]。
4. **训练数据许可与输出权利要分开看**：训练数据许可指模型训练所用数据的版权与授权状况，影响模型能否合法发布，在数据来源不透明的条件下风险由发布方承担；输出权利指使用模型生成的内容归谁、能否商用，多数许可把输出权利让给使用者，但同时要求使用者对自己用输出做的事负责[^frontier-licensing]。实践中的模糊地带是「模型输出是否受版权保护」：多数司法辖区倾向认为纯机器生成内容难以获得版权，但这不意味着可以随意使用——如果输出复现了训练数据中的受保护片段，仍可能侵权，高风险场景（品牌文案、代码、图像）应做人工审核与来源核查[^frontier-licensing]。
5. **能力差距是动态的**：开放权重与闭源前沿之间通常存在数月到更久的代差，但开源阵营追赶速度不慢，选型结论需要定期复核[^frontier-open-vs-closed]。

常见误区可归纳为五条：把开放权重等同于免费（权重免费，算力和人是真金白银）；以为 API 一定更贵（中低流量、波动大的场景 API 通常更便宜，因为省掉了闲置容量）；忽视能力差距的动态性；忽略微调产物的归属与再分发限制（用自己的数据微调开放权重模型，输出模型的许可仍可能受上游条款约束）；把「开放权重」直接对外宣传成「开源」[^frontier-open-vs-closed][^frontier-licensing]。

# 排查入口

按优先级排一张清单，逐条排除：

1. **合规与数据边界**：不满足就直接排除，能力再强也不能用[^frontier-open-vs-closed]。许可审查应前置到选型阶段，而不是上线前；建立一份内部模型清单，记录每个模型的许可版本、限制条款、审查结论与复核时间；对含用户规模门槛的许可，提前估算增长曲线，避免超标后临时换模型[^frontier-licensing]。还要确认部署形态是否落在许可范围内——本地部署、托管服务、嵌入硬件，部分许可对「托管服务」有单独约定[^frontier-licensing]。相关判断见 [模型许可与开源定义](../concept/model-licensing-and-open-source-definition.md)、[数据采集与许可](../concept/data-collection-licensing.md) 与 [蒸馏的许可约束](../concept/distillation-licensing.md)，逐条核对用 [模型许可合规检查清单](../procedure/model-license-compliance-checklist.md)。
2. **任务能力**：用自己的评测集测，而不是公开榜单；差距在 1 到 2 个百分点内时，成本与工程因素应当占更大权重[^frontier-open-vs-closed]。评测维度见 [模型选型的评估维度](../concept/model-selection-dimensions.md)。
3. **单位经济学**：估算月 token 量、峰值并发、可接受延迟，分别算 API 账单与自托管的折旧+电力+人力[^frontier-open-vs-closed]。测算方法见 [推理成本模型](../concept/inference-cost-model.md)。
4. **迭代速度**：闭源通常更快拿到新能力；开放权重需要自己跟进权重、框架与 kernel[^frontier-open-vs-closed]。
5. **锁定风险**：按上文两种锁定形式分别评估，见 [供应商风险与版本漂移](../concept/vendor-risk-and-version-drift.md)。

落地时先做一个 2 到 4 周的对照实验：同一批真实请求分别走 API 与自托管，记录质量（人工或自动评分）、P95 延迟、每百万 token 成本、运维投入，用数据决定而不是用「自托管更安全」或「API 更强」这类先验；同时准备退出方案，把提示词、工具定义、评测集与微调数据与具体供应商解耦，降低切换成本[^frontier-open-vs-closed]。完整流程见 [模型选型工作流](../procedure/model-selection-workflow.md)。

[^frontier-licensing]: 76-frontier-licensing.md（模型许可与开源定义：权重、数据与商用限制）
[^frontier-open-vs-closed]: 71-frontier-open-vs-closed.md（开放权重 vs 闭源 API：能力、成本与合规）
