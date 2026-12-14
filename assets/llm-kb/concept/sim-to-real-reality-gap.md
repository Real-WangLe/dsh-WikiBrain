---
type: Concept
title: 仿真到现实的现实差距与对策
description: sim-to-real 在物理引擎里训练再迁移到真机，主要障碍是摩擦、形变、光照与传感器噪声造成的现实差距，常用域随机化与系统辨识缓解。
tags:
  - 仿真到现实
  - 世界模型
  - 具身智能
  - 域随机化
  - 系统辨识
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:12:10+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:20+08:00
x-wiki-brain-content-hash: sha256:19ac28d3a92c67af4ad2e67688b15d54441593d8d61fc113cd72122b45bc52c3
sources:
  - id: frontier-world-models
    resource: /raw/74-frontier-world-models.md
    title: 74-frontier-world-models.md
---

# 仿真到现实的现实差距与对策

仿真到现实（sim-to-real）指在物理引擎里训练策略，再迁移到真机执行，是降低具身智能数据成本的关键手段[^frontier-world-models]。

# 现象

迁移到真机后，仿真里训练好的策略表现下降，根源是「现实差距」：摩擦、形变、光照、传感器噪声都与仿真不同[^frontier-world-models]。

这一差距与具身系统的三层闭环直接相关——感知层受光照与传感器噪声影响，控制层受摩擦与形变影响，可参见 [具身智能的感知—决策—控制闭环](../concept/embodied-ai-perception-decision-control.md)[^frontier-world-models]。

# 可能原因

- 物理参数不一致：摩擦、质量、形变在仿真与真机之间存在差异[^frontier-world-models]。
- 感知条件不一致：光照条件与传感器噪声在仿真中难以复现[^frontier-world-models]。
- 时序因素：原文在域随机化的随机化项中列出了延迟，说明执行与感知延迟也是差距来源之一[^frontier-world-models]。

# 排查入口

原文给出两类常用对策，可作为缩小现实差距的入手点[^frontier-world-models]：

1. 域随机化（domain randomization）：随机化质量、摩擦、纹理、延迟，让策略在参数扰动下仍稳健[^frontier-world-models]。
2. 系统辨识：用真机数据校准仿真参数，使仿真更贴近真实系统[^frontier-world-models]。

评估侧可结合世界模型的通用判据：预测误差随预测步长的增长曲线、对反事实动作的响应、物理不变量是否保持，以及在下游任务上的实际收益[^frontier-world-models]。世界模型本身的定义与形态见 [世界模型与具身智能](../source/frontier-world-models.md)[^frontier-world-models]。

原文未给出具体的随机化区间、辨识精度指标或迁移成功率的数值[^frontier-world-models]。

[^frontier-world-models]: 74-frontier-world-models.md，《世界模型与具身智能》「具身：感知—决策—控制的闭环」「局限与争议」「怎么判断一个世界模型好不好」各节。
