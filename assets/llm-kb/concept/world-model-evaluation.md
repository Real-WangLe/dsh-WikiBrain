---
type: Concept
title: 世界模型的评估维度：误差增长、反事实与物理不变量
description: 判断世界模型要看预测误差随步长的增长曲线、对反事实动作的响应、物理不变量是否保持，以及在下游规划任务上是否真正省样本、提成功率。
tags:
  - 世界模型
  - 具身智能
  - 模型评估
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:12:10+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:50+08:00
x-wiki-brain-content-hash: sha256:8cfb879ba32229e037be4840b71f6680c9eaf97f69ea5eb331e31b07c5ee294e
sources:
  - id: frontier-world-models
    resource: /raw/74-frontier-world-models.md
    title: 74-frontier-world-models.md
---

# 世界模型的评估维度：误差增长、反事实与物理不变量

世界模型指智能体内部对环境动态的预测模型：给定当前观测与将要执行的动作，预测接下来会发生什么；其价值在于把「试错」从昂贵的真实世界搬到廉价的计算里[^frontier-world-models]。因此「好不好」不能靠画面观感判断，而要落到可操作的度量上。

## 现象

- **长时预测漂移**：一步预测的小误差会在几十步后累积成完全不同的场景，纯想象的 rollout 长度有限，通常要频繁用真实观测校正[^frontier-world-models]。
- **物理一致性未解决**：生成模型会产出看似合理但违反守恒律、穿透、物体凭空出现的画面[^frontier-world-models]。
- **动作条件弱**：多数视频生成模型只能接受粗粒度条件，难以精确响应「向左转 15 度、夹爪闭合 3 厘米」这类低层指令，用于控制时精度不够[^frontier-world-models]。
- **只有好看的生成视频**：若一个模型只展示了生成视频，而没有误差增长、反事实、物理不变量、下游收益中的任何一项度量，它离「可用的世界模型」还有距离[^frontier-world-models]。

## 可能原因

- **表示方式的取舍**：显式预测像素（视频预测）直观、便于人检查，但会把容量浪费在纹理细节上；隐式在潜空间预测计算便宜、适合做规划[^frontier-world-models]。评估口径需与表示方式匹配。
- **数据瓶颈**：真机数据采集依赖遥操作，成本高、规模小、场景窄，模型难以覆盖足够多的动作条件[^frontier-world-models]。
- **现实差距（sim-to-real）**：摩擦、形变、光照、传感器噪声都与仿真不同；常用对策是域随机化（随机化质量、摩擦、纹理、延迟）与系统辨识（用真机数据校准仿真参数）[^frontier-world-models]。
- **概念被营销化使用**：「世界模型」一词被大量营销化使用，声称本身不构成证据[^frontier-world-models]。

## 排查入口

评估一个世界模型时，按以下四个维度逐项追问[^frontier-world-models]：

1. **误差增长曲线**：看预测误差随预测步长的增长曲线，而不是只看单步误差。
2. **反事实响应**：对反事实动作的响应是否正确——「如果我这样做而不是那样，结果是否不同」。
3. **物理不变量**：物体数量、遮挡关系、碰撞等不变量是否被保持。
4. **下游任务收益**：用它做规划的智能体是否比不用更省样本、成功率更高。

配套的追问清单：它预测什么、条件是什么、误差如何度量、在多长的时域内可用[^frontier-world-models]。

相关页面：[74-frontier-world-models.md](../source/frontier-world-models.md)、[世界模型（World Model）](../concept/world-models.md)。

[^frontier-world-models]: 74-frontier-world-models.md，「怎么判断一个世界模型好不好」「局限与争议」「定义与几种形态」「具身：感知—决策—控制的闭环」各节。
