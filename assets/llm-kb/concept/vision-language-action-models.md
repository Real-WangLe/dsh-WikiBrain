---
type: Concept
title: 视觉—语言—动作模型（VLA）
description: VLA 以预训练视觉语言模型为骨干，把动作离散成 token 或加动作头，用遥操作数据微调，继承语义理解与指令泛化能力但依赖大量带动作标注的机器人数据。
tags:
  - 具身智能
  - VLA
  - 世界模型
  - 机器人
  - 端到端策略
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:12:10+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:49+08:00
x-wiki-brain-content-hash: sha256:aa9c9491c222889d7720187c391996337d6681a45129bb693443ae46e5441945
sources:
  - id: frontier-world-models
    resource: /raw/74-frontier-world-models.md
    title: 74-frontier-world-models.md
---

# 视觉—语言—动作模型（VLA）

## 现象

VLA（Vision-Language-Action）是近期较有影响力的一种具身智能形态：以预训练视觉语言模型为骨干，把动作离散成 token，或者额外加一个动作头，再用遥操作数据做微调[^frontier-world-models]。它的外部表现是「输入图像与指令、直接输出动作」，属于端到端路线——把感知、决策、控制三层压成一个策略网络，而不是保留显式规划的分层路线[^frontier-world-models]。这一形态处在 [具身智能的感知—决策—控制闭环](../concept/embodied-ai-perception-decision-control.md) 的端到端分支上。

## 可能原因

VLA 之所以有效，是因为骨干本身是 [多模态架构与融合](../concept/multimodal-architecture-and-fusion.md) 意义上的视觉语言模型，它继承了语言模型的语义理解与指令泛化能力，因此对没见过的指令也能给出合理响应[^frontier-world-models]。

代价同样明确：需要大量带动作标注的机器人数据[^frontier-world-models]。数据瓶颈的根源在于真机数据采集依赖遥操作，成本高、规模小、场景窄[^frontier-world-models]。

## 排查入口

评估或选型一个 VLA 时，可以从以下几个入口追问：

1. **动作条件精度**：多数视频生成模型只能接受粗粒度条件，难以精确响应「向左转 15 度、夹爪闭合 3 厘米」这类低层指令，用于控制时精度不够[^frontier-world-models]。VLA 的动作头/token 化是否解决了这一点，需要单独验证。
2. **数据来源与规模**：遥操作数据的成本、规模与场景覆盖，直接决定能力边界[^frontier-world-models]。
3. **安全层与接管机制**：能在物理世界行动的模型，失败代价是实体损坏或人身风险，因此需要保守的安全层、人工接管机制与严格的作用域限制[^frontier-world-models]。
4. **与分层路线的对比**：分层路线保留显式规划，用大模型做任务分解、用小模型做高频控制；端到端路线则把三层合一[^frontier-world-models]。两条路线的取舍应按任务的长时程程度与精度要求判断。
5. **上游资料**：完整背景见 [世界模型与具身智能（原文）](../source/frontier-world-models.md)。

[^frontier-world-models]: 74-frontier-world-models.md，「具身：感知—决策—控制的闭环」与「局限与争议」两节
