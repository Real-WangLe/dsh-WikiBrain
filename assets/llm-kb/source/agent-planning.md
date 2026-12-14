---
type: Source
title: 规划与任务分解：ReAct、Plan-and-Execute 等（资料摘要）
description: 一份讲 Agent 规划的资料来源：ReAct 与 Plan-and-Execute 的取舍、分解粒度与可验证产物、失败恢复手段及不适用复杂规划的场景。
tags:
  - Agent
  - 规划
  - 任务分解
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:39:15+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:06+08:00
x-wiki-brain-content-hash: sha256:95c15122f386ed5602c02c6ee12d7d685cf5cf1097c81dfef30209724d96107e
sources:
  - id: agent-planning
    resource: /raw/55-agent-planning.md
    title: 55-agent-planning.md
---

# 规划与任务分解：ReAct、Plan-and-Execute 等（资料摘要）

# 资料信息

本页是对原始资料《规划与任务分解：ReAct、Plan-and-Execute 等》的摘要。资料把「规划」定义为：在行动之前或行动之中，把目标拆成可执行的步骤，并在执行中调整；它决定了 Agent 能否处理「需要十几步、中间还要看结果」的任务[^agent-planning]。

原文未给出该资料的版本号、作者与生效日期。

# 覆盖范围

## 讲了什么

- **两类典型范式**：边想边做的 ReAct 与先定计划再执行的 Plan-and-Execute，以及实践中常见的混合形态——先出粗粒度计划（三到七步），执行时每步内部用 ReAct，遇到偏差再回到计划层[^agent-planning]。详见 [规划范式：ReAct 与 Plan-and-Execute](../concept/agent-planning-paradigms.md)。
- **分解粒度**：好的分解有三个特征——每步有明确完成判据、每步产物可检查、步与步之间依赖显式；粒度以「一步一个可验证产物」为准，而不是「一步一个 API 调用」[^agent-planning]。详见 [任务分解粒度与可验证产物](../concept/task-decomposition-granularity.md)。
- **失败恢复**：重规划、回滚、检查点、降级、放弃五种手段，其中重规划的触发条件必须显式（如两次同错、关键前提被推翻）[^agent-planning]。详见 [Agent 失败恢复](../concept/agent-failure-recovery.md)。
- **何时不该用复杂规划**：任务只有两三步、环境高度不确定、需求模糊、有确定性脚本可解、延迟敏感这几种情况下，复杂规划是负收益[^agent-planning]。
- **实践建议**：先做到「计划可见」，给计划加预算（最多几步、最多几次重规划），把「重规划」与「继续执行」做成两个明确分支，并用同一批任务对比不同范式的端到端成功率与总成本[^agent-planning]。可对照 [Agent 规划检查清单](../procedure/agent-planning-checklist.md) 使用。

## 没讲什么

- 原文未给出具体的步数上限、重规划次数上限等数值型预算取值，只提出「应设预算」这一原则[^agent-planning]。
- 原文未给出各范式的实测成功率或成本数据，只建议用同一批任务做端到端对比[^agent-planning]。
- 原文未展开规划与上下文窗口、工具编排之间的具体实现细节；相关背景可参考 [Agent Harness](../concept/agent-harness.md) 与 [Agent 上下文管理](../concept/agent-context-management.md)。

## 延伸阅读（原文列出）

- ReAct: Synergizing Reasoning and Acting in Language Models
- Plan-and-Solve Prompting
- Reflexion: Language Agents with Verbal Reinforcement Learning
- Tree of Thoughts: Deliberate Problem Solving with Large Language Models[^agent-planning]

[^agent-planning]: 55-agent-planning.md，《规划与任务分解：ReAct、Plan-and-Execute 等》
