---
type: Concept
title: 具身智能的感知—决策—控制闭环
description: 机器人系统通常分感知、决策与控制三层，端到端路线把三层压成一个策略网络，分层路线保留显式规划并用大模型做任务分解、小模型做高频控制。
tags:
  - 具身智能
  - 世界模型
  - VLA
  - 仿真到现实
  - 机器人控制
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:12:10+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:48+08:00
x-wiki-brain-content-hash: sha256:38bd51ef8f69a1a4646cb9d5dee6f71dc3594cc92806e44d6fd7dab563857f54
sources:
  - id: frontier-world-models
    resource: /raw/74-frontier-world-models.md
    title: 74-frontier-world-models.md
---

# 具身智能的感知—决策—控制闭环

## 现象

机器人系统通常分三层：感知（视觉、触觉、本体感受）、决策（任务规划与技能选择）、控制（关节级指令）[^frontier-world-models]。围绕这三层，工程上有两条路线：端到端路线把三层压成一个策略网络，输入图像与指令直接输出动作；分层路线保留显式规划，用大模型做任务分解、用小模型做高频控制[^frontier-world-models]。

近期较有影响力的具体形态是视觉—语言—动作模型（Vision-Language-Action, VLA）：以预训练视觉语言模型为骨干，把动作离散成 token 或加一个动作头，用遥操作数据微调；它继承了语言模型的语义理解与指令泛化能力，代价是需要大量带动作标注的机器人数据[^frontier-world-models]。详见 [视觉—语言—动作模型](../concept/vision-language-action-models.md)。

闭环中的预测环节由世界模型承担：给定当前观测与将要执行的动作，预测接下来会发生什么，从而把「试错」从昂贵的真实世界搬到廉价的计算里——想象若干种走法，挑最好的再执行[^frontier-world-models]。资料层面的整体梳理见 [世界模型与具身智能](../source/frontier-world-models.md)。

## 可能原因

闭环之所以难以做稳，原文给出四类成因：

- **长时预测漂移**：一步预测的小误差会在几十步后累积成完全不同的场景，因此纯想象的 rollout 长度有限，通常要频繁用真实观测校正[^frontier-world-models]。
- **动作条件弱**：多数视频生成模型只能接受粗粒度条件，难以精确响应「向左转 15 度、夹爪闭合 3 厘米」这类低层指令，用于控制时精度不够[^frontier-world-models]。
- **现实差距**：在物理引擎里训练再迁移到真机是降成本的关键手段，但摩擦、形变、光照、传感器噪声都与仿真不同；常用对策是域随机化（随机化质量、摩擦、纹理、延迟）与系统辨识（用真机数据校准仿真参数）[^frontier-world-models]。展开见 [仿真到现实的现实差距](../concept/sim-to-real-reality-gap.md)。
- **数据与安全**：真机数据采集依赖遥操作，成本高、规模小、场景窄；而能在物理世界行动的模型，失败代价是实体损坏或人身风险，因此需要保守的安全层、人工接管机制与严格的作用域限制[^frontier-world-models]。

## 排查入口

评估一个声称具备感知—决策—控制闭环的系统（尤其是其世界模型部分）时，原文建议的可操作维度是[^frontier-world-models]：

1. 看预测误差随预测步长的增长曲线，而不是单步误差。
2. 看对反事实动作的响应是否正确——「如果我这样做而不是那样，结果是否不同」。
3. 看物理不变量是否被保持（物体数量、遮挡关系、碰撞）。
4. 看下游任务上的实际收益——用它做规划的智能体是否比不用更省样本、成功率更高。

若一个模型只展示了好看的生成视频，而没有上述任何一项度量，它离「可用的世界模型」还有距离[^frontier-world-models]。此外，「世界模型」一词被大量营销化使用，看到声称时应追问：它预测什么、条件是什么、误差如何度量、在多长的时域内可用[^frontier-world-models]。

[^frontier-world-models]: 74-frontier-world-models.md，《世界模型与具身智能》——「具身：感知—决策—控制的闭环」「局限与争议」「怎么判断一个世界模型好不好」三节。
