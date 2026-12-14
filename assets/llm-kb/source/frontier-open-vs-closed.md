---
type: Source
title: 开放权重 vs 闭源 API：能力、成本与合规（资料摘要）
description: 一份比较开放权重自托管与闭源 API 的资料：成本结构、数据边界、定制能力、锁定风险、选型清单与常见误区。
tags:
  - 开放权重
  - 闭源API
  - 模型选型
  - 成本
  - 合规
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:08:18+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:27+08:00
x-wiki-brain-content-hash: sha256:53f568029b8067374a32d9cf923ca0c1df58507e220d5f45b5276826a58d0230
sources:
  - id: frontier-open-vs-closed
    resource: /raw/71-frontier-open-vs-closed.md
    title: 71-frontier-open-vs-closed.md
---

# 开放权重 vs 闭源 API：能力、成本与合规（资料摘要）

# 资料信息

- 原始文件：`/raw/71-frontier-open-vs-closed.md`，标题《开放权重 vs 闭源 API：能力、成本与合规》[^frontier-open-vs-closed]
- 版本、作者、生效日期：原文未给出[^frontier-open-vs-closed]
- 资料性质：面向选型决策的对比性说明，不是产品手册或标准条款[^frontier-open-vs-closed]

# 覆盖范围

## 讲了什么

- **核心命题**：选型真正要回答的不是「哪个模型更强」，而是「用哪种交付形态」；开放权重指权重文件可下载并自部署，闭源 API 指通过接口调用托管服务[^frontier-open-vs-closed]。
- **开放权重的可用形态**：分三级——自行推理（需准备 GPU、推理框架与运维）、自行微调（继续预训练、监督微调、偏好优化，或用 LoRA 这类参数高效方法）、平台托管（第三方托管开放权重模型，按 token 计费，省运维但不省锁定）[^frontier-open-vs-closed]。资料强调「开放权重」只承诺权重可获取，不等于开源；完整开源还应包含训练代码、数据与配方[^frontier-open-vs-closed]。
- **成本结构**：闭源 API 是纯变动成本，按输入/输出 token 计费，无请求则无成本；自托管是固定成本加运维（GPU 采购或租用、机房与电力、推理框架调优、监控与值班、模型升级），经济性取决于利用率，利用率低时自托管实际成本往往是 API 的数倍[^frontier-open-vs-closed]。资料另点出常被忽略的「闲置成本」：为峰值并发准备的容量在低谷时仍然计费，因此不少团队采用基线自托管、突发走 API 的混合策略[^frontier-open-vs-closed]。
- **数据驻留与合规**：自托管的最大优势是数据不出边界，输入、输出、日志、缓存都在自己掌控的环境里，便于审计、脱敏与留存；闭源 API 需审查数据是否用于训练、保留多久、是否可关闭、子处理方是谁、跨境路径如何，且必须以服务条款与数据处理附录的合同文本为准，不能依据销售口头说明[^frontier-open-vs-closed]。
- **定制能力**：开放权重可改结构、换分词器、做领域继续预训练、蒸馏到小模型；闭源 API 一般只提供有限的微调或提示层定制，且可能限制用其输出训练竞品模型[^frontier-open-vs-closed]。
- **选型清单（按优先级）**：合规与数据边界 → 任务能力（用自己的评测集测，差距在 1 到 2 个百分点内时成本与工程因素应占更大权重）→ 单位经济学（估算月 token 量、峰值并发、可接受延迟，分别算 API 账单与自托管的折旧+电力+人力）→ 迭代速度 → 锁定风险[^frontier-open-vs-closed]。
- **锁定风险的两面**：API 的锁定在提示词、工具协议、微调产物和计费模型上；开放权重的锁定在硬件与框架上，两边都有代价，只是形式不同[^frontier-open-vs-closed]。
- **四条常见误区**：把开放权重等同于免费；以为 API 一定更贵；忽视「能力差距是动态的」（开放权重与闭源前沿之间通常存在数月到更久的代差，选型结论需定期复核）；忽略微调产物的归属与再分发限制[^frontier-open-vs-closed]。
- **实践建议**：先做 2 到 4 周的对照实验，同一批真实请求分别走 API 与自托管，记录质量、P95 延迟、每百万 token 成本与运维投入；同时准备退出方案，把提示词、工具定义、评测集与微调数据与具体供应商解耦[^frontier-open-vs-closed]。

## 没讲什么

- 许可条款的具体差异与逐条判断方法，资料本身未展开，只指向《76-frontier-licensing：模型许可与开源定义》一篇[^frontier-open-vs-closed]。
- 未给出任何具体模型的价格、参数量、上下文长度或榜单分数；文中出现的量化表述仅有「1 到 2 个百分点」「2 到 4 周」「数月到更久」三处[^frontier-open-vs-closed]。
- 未给出自托管与 API 的成本计算公式或参数取值，只给出应纳入计算的成本项清单[^frontier-open-vs-closed]。
- 未涉及具体推理框架、GPU 型号或部署拓扑[^frontier-open-vs-closed]。

## 本资料支撑的页面

- [开放权重与闭源 API 的取舍](../concept/open-weights-vs-closed-api.md)：交付形态差异、成本结构与锁定风险的两面性。
- [模型选型维度](../concept/model-selection-dimensions.md)：合规、能力、单位经济学、迭代速度、锁定风险五维清单。
- [推理成本模型](../concept/inference-cost-model.md)：变动成本 vs 固定成本加运维、闲置成本与混合策略。
- [供应商风险与版本漂移](../concept/vendor-risk-and-version-drift.md)：能力差距是动态的、许可与版本可能变化、退出方案。
- [模型选型流程](../procedure/model-selection-workflow.md)：按优先级排的选型清单与 2 到 4 周对照实验。

[^frontier-open-vs-closed]: 71-frontier-open-vs-closed.md《开放权重 vs 闭源 API：能力、成本与合规》全文；该文件未标注版本、作者与生效日期。
