---
type: Concept
title: Agent 失败恢复：重规划、回滚与检查点
description: 规划执行中的五类恢复手段：显式触发条件的重规划、写操作前的回滚、关键步骤后的检查点、保守做法的降级，以及到预算上限就停止并汇报的放弃。
tags:
  - Agent
  - 规划
  - 失败恢复
  - 任务分解
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:39:15+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:54:56+08:00
x-wiki-brain-content-hash: sha256:d62946dd281d6a12e3af58ff3bf12b89691f9af368bc5f90c9e093c2600ac4a0
sources:
  - id: agent-planning
    resource: /raw/55-agent-planning.md
    title: 55-agent-planning.md
---

# Agent 失败恢复：重规划、回滚与检查点

# 现象

规划执行偏离预期时，通常先表现为可观测的异常信号，而不是直接的任务失败：

- **某一步连续失败**，或观测结果与计划中的假设冲突，剩余步骤已不成立[^agent-planning]。
- **局部打转**：边想边做的执行方式缺少全局视野，步数一多就漂移，每步还要一次模型调用[^agent-planning]。
- **破坏性写操作无法撤销**：没有回滚能力的 Agent 一旦执行写操作，失败后只能带伤继续[^agent-planning]。
- **中断后无法续跑**：任务被打断时没有记录「已完成什么、环境状态如何」，只能从头再来，也不便于人工接管[^agent-planning]。
- **无限重试**：没有预算上限时，Agent 会反复尝试同一个失败步骤而不汇报进展[^agent-planning]。

这些信号本身属于失败分类与可观测性范畴，参见 [Agent 可观测性与失败分类](../concept/agent-observability-and-failure-taxonomy.md)。

# 可能原因

恢复机制之所以必要，根源在规划范式自身的取舍：

- **初始计划可能基于错误假设**。先定计划再执行的范式结构清晰、可预先审查、无依赖步骤可并行、成本更可控，但一旦环境与预期不符就要付出重规划代价[^agent-planning]。
- **环境高度不确定**，信息只能边做边获得，计划必然在执行中被推翻[^agent-planning]。
- **分解粒度不当**：过细则步数与调用数爆炸、管理开销超过收益；过粗则一步错、步步错，无法定位[^agent-planning]。经验法则是「一步的失败应当能独立观测与重试」[^agent-planning]。
- **缺少显式触发条件**：重规划若没有明确触发条件，模型会频繁抖动[^agent-planning]。

范式层面的对比见 [ReAct 与 Plan-and-Execute 等规划范式](../concept/agent-planning-paradigms.md)，粒度取舍见 [任务分解粒度](../concept/task-decomposition-granularity.md)。

# 排查入口

按原文给出的五类恢复手段逐项检查：

1. **重规划**：当某步连续失败，或观测与假设冲突，回到计划层修改剩余步骤。触发条件要显式，例如「两次同错」「关键前提被推翻」，否则模型会频繁抖动[^agent-planning]。
2. **回滚**：写操作前留快照（git 分支、文件备份、事务），失败时回滚到检查点再试；没有回滚能力的 Agent 不应被授予破坏性权限[^agent-planning]。
3. **检查点**：在关键步骤后记录「已完成什么、环境状态如何」，使任务能从中断处续跑，也便于人工接管[^agent-planning]。
4. **降级**：把难步骤换成更保守的做法，如人工确认、只读探查、跳过并标注[^agent-planning]。
5. **放弃**：设定预算上限，到限就停下并汇报进展，而不是无限重试[^agent-planning]。

配套的工程做法：把计划写成含状态（待办、进行中、完成、失败）的结构化待办列表，便于程序检查、压缩后保留、多智能体共享[^agent-planning]；给计划加预算（最多几步、最多几次重规划），并把「重规划」与「继续执行」做成两个明确分支，而不是让模型自由发挥[^agent-planning]。

**先判断是否值得复杂规划**。以下情况复杂规划是负收益：任务只有两三步且下一步取决于上一步结果；环境高度不确定、信息只能边做边获得；需求本身模糊；有确定性脚本可解决；延迟敏感[^agent-planning]。原文的判断是：如果你能用一句话说清做法，就别让模型先写计划[^agent-planning]。

**验证恢复策略是否有效**，要用同一批任务对比不同范式，看端到端成功率与总成本，而不是单步质量[^agent-planning]，方法见 [Agent 轨迹评估](../concept/agent-trajectory-evaluation.md)。落地检查项见 [Agent 规划检查清单](../procedure/agent-planning-checklist.md)，原文出处见 [55-agent-planning.md](../source/agent-planning.md)。

[^agent-planning]: 55-agent-planning.md，「失败恢复」「分解粒度与可验证中间产物」「何时不该用复杂规划」「实践建议」各节。
