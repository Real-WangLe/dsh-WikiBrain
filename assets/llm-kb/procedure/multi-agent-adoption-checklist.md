---
type: Procedure
title: 多智能体拆分落地检查清单
description: 从单智能体跑通并量化瓶颈开始，确认瓶颈是角色隔离需求后再拆；先做两三个角色的最小拓扑、固定交接格式、设总预算与总时限，并把「谁做了什么、依据是什么」记进轨迹。
tags:
  - 多智能体
  - 编排
  - 检查清单
  - 落地
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:44:36+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:31+08:00
x-wiki-brain-content-hash: sha256:53d8016d160874d64efe6dab836c6bb6a2a1cd2972a80b156892e97a4beba118
sources:
  - id: agent-multi-agent
    resource: /raw/59-agent-multi-agent.md
    title: 59-agent-multi-agent.md
---

# 多智能体拆分落地检查清单

## 适用条件

- 已经用**单智能体跑通**了任务，并且能说清瓶颈到底在哪：是上下文装不下、并行度不够，还是角色需要隔离[^agent-multi-agent]。
- 只有确认瓶颈属于「角色需要隔离」这一类，才值得拆成多智能体；多智能体多数情况下不是能力升级，而是一种工程折中[^agent-multi-agent]。
- 任务中存在**可并行的只读子任务**时最适合拆分；强顺序依赖、需要统一文风或统一决策的任务通常单智能体更好[^agent-multi-agent]。
- 如果子任务之间需要来回讨论超过两次，就该合并回一个智能体[^agent-multi-agent]。

## 步骤

1. 先用单智能体跑通全流程，记录基线表现，不要一上来就拆[^agent-multi-agent]。
2. 量化瓶颈并归类：上下文不够、并行度不够，还是角色需要隔离；只有最后一类才进入后续步骤[^agent-multi-agent]。
3. 按任务性质选拓扑：可并行、子任务独立、错误代价可控时优先多智能体；拓扑形态参见[多智能体常见拓扑](../concept/multi-agent-topologies.md)[^agent-multi-agent]。
4. 先做**两三个角色**的最小拓扑，跑通后再加人[^agent-multi-agent]。
5. 把交接格式固定下来：子任务结束时返回固定字段（结论、证据、未决问题），而不是自由文本，便于主管汇总[^agent-multi-agent]。
6. 选定通信方式并约束拓扑：消息传递通常采用星型结构而非全连接，或用共享文件、共享任务板；细节参见[多智能体通信方式](../concept/multi-agent-communication.md)[^agent-multi-agent]。
7. 给整个系统设**总预算与总时限**，并配置提前停止条件[^agent-multi-agent]。
8. 设定终止判据：最大轮数、明确终止条件，以及「无法达成一致就上报」的兜底[^agent-multi-agent]。
9. 把「谁做了什么、依据是什么」记进轨迹，保证事后可归因[^agent-multi-agent]。
10. 上线前对照[多智能体失败模式](../concept/multi-agent-failure-modes.md)逐项检查串话、重复劳动、错误传播、成本爆炸、收敛失败与一致性幻觉的缓解措施是否到位[^agent-multi-agent]。

## 注意

- **子代理不共享上下文**，只共享显式传递的内容；交接必须自包含，「按上次说的做」在多智能体里是失效的[^agent-multi-agent]。
- 交接时要带证据与置信度，下游对关键前提做独立校验，否则上游错误会被越传越确定[^agent-multi-agent]。
- 多智能体的 token 消耗常是单智能体的数倍，成本随实例数、轮数与上下文长度相乘放大，没有预算上限不要上线[^agent-multi-agent]。
- 多个实例给出相同错误答案会被误当作交叉验证通过，这是最危险的失败模式，不能只靠「多方一致」当验证手段[^agent-multi-agent]。
- 缺少可靠验证手段时不要拆：多智能体放大的不只是产能，还有错误[^agent-multi-agent]。
- 拆分决策的取舍依据见[多智能体与单智能体的取舍](../concept/multi-agent-vs-single-agent.md)；任务规划环节可配合[智能体规划检查清单](../procedure/agent-planning-checklist.md)，工程落地环节配合[智能体 Harness 落地检查清单](../procedure/agent-harness-implementation-checklist.md)。
- 本清单的原始出处与完整论述见[多智能体协作：编排、通信与失败模式](../source/agent-multi-agent.md)[^agent-multi-agent]。

[^agent-multi-agent]: 59-agent-multi-agent.md，《多智能体协作：编排、通信与失败模式》「实践建议」「何时单智能体更好」「通信」「失败模式」各节。
