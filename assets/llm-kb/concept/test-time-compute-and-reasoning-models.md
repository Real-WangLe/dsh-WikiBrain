---
type: Concept
title: 推理时计算与推理模型：长思维链、可验证奖励与思考预算
description: 把更多算力从训练搬到推理时：用长中间推理、可验证奖励强化学习、拒绝采样蒸馏与推理阶段搜索提升数学代码等任务正确率，并关注收益边界、理由真实性与思考预算控制。
tags:
  - 推理模型
  - 推理时计算
  - 可验证奖励
  - 思考预算
  - 效率
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:51:51+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:42+08:00
x-wiki-brain-content-hash: sha256:dcf51c3f468d2fcc9ee20d463ad7237bba1942de40682525b1c24c11558f8311
sources:
  - id: frontier-agenda-2026
    resource: /raw/79-frontier-research-agenda.md
    title: 79-frontier-research-agenda.md
---

# 推理时计算与推理模型：长思维链、可验证奖励与思考预算

# 现象

- 让模型在给出答案之前生成更长的中间推理，在数学、代码、科学题上可以显著提升正确率；这种收益在一定区间内可与扩大参数规模相比[^frontier-agenda-2026]。
- 输出形态随之改变：模型从「直接给答案」变成「先写推理过程再给答案」，单次请求的生成长度明显变长；这与 Agent 需要更多轮次、更多工具调用叠加，共同推高推理侧开销[^frontier-agenda-2026]。
- 工程侧随之出现一个新问题：推理 token 的成本如何计入产品定价[^frontier-agenda-2026]。
- 原文未给出具体的长度阈值、收益拐点数值或单位任务成本的量化数据，只给出「在某一区间内收益可与扩大参数规模相比」的定性判断[^frontier-agenda-2026]。

# 可能原因

实现长链推理的路径，原文列出三条[^frontier-agenda-2026]：

1. **强化学习训练自发长链推理**：用强化学习让模型自己产生长链推理，奖励来自可验证信号（答案正确、单元测试通过）。奖励设计与可验证性的细节见 [可验证奖励强化学习（RLVR）](../concept/rlvr-verifiable-rewards.md)。
2. **拒绝采样 + 蒸馏**：先用拒绝采样构造高质量的推理轨迹，再把轨迹蒸馏回模型，从而把「会采样出好轨迹」变成「能稳定生成好轨迹」。见 [拒绝采样与 Best-of-N](../concept/rejection-sampling-and-best-of-n.md)。
3. **推理阶段搜索**：在推理时做搜索，包括多次采样投票、树搜索、自我修正。见 [拒绝采样与 Best-of-N](../concept/rejection-sampling-and-best-of-n.md)。

与训练信号相关的取舍见 [过程奖励与结果奖励](../concept/process-vs-outcome-reward.md)；推理侧开销如何折算成成本见 [推理成本模型](../concept/inference-cost-model.md)。

原文同时点出三个尚未定论的争议[^frontier-agenda-2026]：

- 收益是否随推理长度持续增长（还是存在饱和区间）；
- 写出来的理由是否真实反映模型的决策过程；
- 推理 token 的成本如何计入产品定价。

# 排查入口

- **思考预算的可控性**：工程上首先要能按任务难度动态分配思考预算，而不是一律长思考[^frontier-agenda-2026]。这是判断一套推理模型能否上生产的第一道检查项。
- **收益是否越界**：先确认当前任务是否落在「加长推理有收益」的区间内；原文只说存在这样的区间，未给出边界值，需自行以任务集实测[^frontier-agenda-2026]。
- **理由真实性**：不要默认长推理文本等于真实决策过程，原文将其列为争议点之一[^frontier-agenda-2026]。
- **成本折算**：把推理 token 计入单位任务成本，再与其他手段（效率优化、模型规模）比较，见 [推理成本模型](../concept/inference-cost-model.md)。
- **跟踪方式**：按「能力—成本—可靠性」三轴记录进展，而不是只看榜单第一；原文建议关注三类信号——新基准是否解决旧基准的饱和与污染、单位任务成本是否下降、失败模式是否收敛[^frontier-agenda-2026]。
- **背景与出处**：本页观点来自 [前沿研究议程 2026（资料页）](../source/frontier-research-agenda-2026.md)，三条技术主线的整体串讲见 [前沿研究议程 2026（总览）](../overview/frontier-research-agenda-2026.md)。

[^frontier-agenda-2026]: 《79-frontier-research-agenda.md》「推理时计算与推理模型」与「怎么跟踪这条线」两节。
