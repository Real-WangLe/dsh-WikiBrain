---
type: Source
title: 世界模型与具身智能（资料摘要）
description: 一份讲世界模型的定义与形态、具身智能感知—决策—控制闭环、VLA 模型、sim-to-real 现实差距以及世界模型评估维度的资料。
tags:
  - 世界模型
  - 具身智能
  - VLA
  - sim-to-real
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:12:10+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:31+08:00
x-wiki-brain-content-hash: sha256:161f338ca027c5924fb76a038b41a582c9ff853b74b722187c64125a078b6272
sources:
  - id: frontier-world-models
    resource: /raw/74-frontier-world-models.md
    title: 74-frontier-world-models.md
---

# 世界模型与具身智能（资料摘要）

## 资料信息

- 标题：世界模型与具身智能。
- 版本、作者、生效日期：原文未给出。
- 资料形态：一份主题综述，按「定义与形态 → 具身闭环 → 局限与争议 → 评估维度 → 延伸阅读」组织，末尾列出四篇延伸阅读（World Models、Dreamer 系列、RT-2、Video generation models as world simulators）[^frontier-world-models]。
- 本页只做摘要与出处登记，具体知识拆到下列概念页维护[^frontier-world-models]。

## 覆盖范围

**讲了的：**

- 世界模型的定义：智能体内部对环境动态的预测模型，给定当前观测与将要执行的动作，预测接下来会发生什么；价值在于把试错从昂贵的真实世界搬到廉价的计算里[^frontier-world-models]。详见 [世界模型](../concept/world-models.md)。
- 三种形态：最小形态是状态转移模型 `s_{t+1} = f(s_t, a_t)` 配观测模型；按表示方式分显式预测像素（视频预测）与潜空间隐式预测；强化学习里的「想象 rollout」（代表为 Dreamer 系列，用循环状态空间模型在潜空间做长程想象）；以及把大规模视频生成模型当作「学到的模拟器」[^frontier-world-models]。
- 具身系统的三层结构：感知（视觉、触觉、本体感受）、决策（任务规划与技能选择）、控制（关节级指令）；端到端路线把三层压成一个策略网络，分层路线保留显式规划[^frontier-world-models]。详见 [具身智能的感知—决策—控制闭环](../concept/embodied-ai-perception-decision-control.md)。
- VLA 模型：以预训练视觉语言模型为骨干，把动作离散成 token 或加一个动作头，用遥操作数据微调；继承语言模型的语义理解与指令泛化能力，代价是需要大量带动作标注的机器人数据[^frontier-world-models]。详见 [视觉—语言—动作模型（VLA）](../concept/vision-language-action-models.md)。
- sim-to-real：在物理引擎里训练再迁移到真机，主要障碍是「现实差距」（摩擦、形变、光照、传感器噪声都与仿真不同），常用对策是域随机化（随机化质量、摩擦、纹理、延迟）与系统辨识（用真机数据校准仿真参数）[^frontier-world-models]。详见 [仿真到现实的现实差距](../concept/sim-to-real-reality-gap.md)。
- 局限与争议：长时预测漂移（一步预测的小误差在几十步后累积成完全不同的场景，纯想象 rollout 长度有限，需频繁用真实观测校正）；物理一致性未解决（违反守恒律、穿透、物体凭空出现）；动作条件弱（难以精确响应「向左转 15 度、夹爪闭合 3 厘米」这类低层指令）；真机数据采集依赖遥操作，成本高、规模小、场景窄；物理世界行动的失败代价是实体损坏或人身风险，需要保守的安全层、人工接管机制与作用域限制[^frontier-world-models]。
- 评估维度：预测误差随预测步长的增长曲线（而非单步误差）、对反事实动作的响应是否正确、物理不变量是否被保持（物体数量、遮挡关系、碰撞）、以及在下游任务上的实际收益（是否更省样本、成功率更高）[^frontier-world-models]。详见 [世界模型的评估维度](../concept/world-model-evaluation.md)。

**没讲的：**

- 原文未给出任何具体模型的结构参数、训练数据规模、算力开销或量化指标数值。
- 原文未给出各评估维度的具体阈值或度量公式，只给出「应当度量什么」的定性清单[^frontier-world-models]。
- 原文未给出机器人平台型号、传感器型号或物理引擎名称。

[^frontier-world-models]: 74-frontier-world-models.md，《世界模型与具身智能》全文（版本、作者、生效日期原文未给出）。
