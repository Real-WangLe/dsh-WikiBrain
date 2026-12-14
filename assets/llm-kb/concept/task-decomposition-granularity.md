---
type: Concept
title: 任务分解粒度与可验证中间产物
description: 好的任务分解要求每步有明确完成判据、产物可检查、依赖显式；粒度以一步一个可验证产物为准，并把计划写成带状态的结构化待办列表。
tags:
  - 任务分解
  - 规划
  - Agent
  - 可验证产物
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:39:15+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:41+08:00
x-wiki-brain-content-hash: sha256:22e849288418a248a61f32e5f10c817c436ba2868f302281fa32603ce07c4e0b
sources:
  - id: agent-planning
    resource: /raw/55-agent-planning.md
    title: 55-agent-planning.md
---

# 任务分解粒度与可验证中间产物

## 现象

- 分解过细：步数与调用数爆炸，管理开销超过收益[^agent-planning]。
- 分解过粗：一步错、步步错，失败无法定位[^agent-planning]。
- 步骤产物不可检查：写成「理解代码库」「已分析」这类描述，而不是文件、测试结果、查询结果[^agent-planning]。
- 计划写成散文而非结构化待办列表，无法被程序检查、被压缩后保留，也无法被多个智能体共享[^agent-planning]。
- 边想边做（ReAct）形态下步数一多就漂移，容易在局部打转[^agent-planning]。

## 可能原因

- 粒度基准选错：以「一步一个 API 调用」为准，而不是「一步一个可验证产物」[^agent-planning]。
- 缺少明确的完成判据，例如「找到定义该函数的文件」比「理解代码库」可验证[^agent-planning]。
- 步与步之间的依赖没有显式写进计划：哪些能并行、哪些必须等待未标注[^agent-planning]。
- 计划没有状态字段，无法区分待办、进行中、完成、失败[^agent-planning]。
- 在不该用复杂规划的场景硬上规划：任务只有两三步且下一步取决于上一步结果、环境高度不确定、需求本身模糊、有确定性脚本可解决、延迟敏感[^agent-planning]。

## 排查入口

先按好的分解的三个特征逐条核对：每步有明确完成判据、每步产物可检查、步与步之间依赖显式[^agent-planning]。经验法则是「一步的失败应当能独立观测与重试」，用这一条判断粒度是否合适[^agent-planning]。

再检查计划形态：把计划写成结构化的待办列表（含状态：待办、进行中、完成、失败），比写成散文更好，因为它可以被程序检查、被压缩后保留、也能被多个智能体共享[^agent-planning]。实践里常见混合形态——先出粗粒度计划（三到七步），执行时每步内部用 ReAct，遇到偏差再回到计划层[^agent-planning]。

最后检查失败恢复分支是否显式：重规划的触发条件要写明（如两次同错、关键前提被推翻），否则模型会频繁抖动；同时确认是否有回滚快照、检查点、降级与预算上限[^agent-planning]。先做到「计划可见」，把计划打印出来给人看，并给计划加预算（最多几步、最多几次重规划）[^agent-planning]。一个务实判断：如果你能用一句话说清做法，就别让模型先写计划[^agent-planning]。

相关页面：规划范式的取舍见 [Agent 规划范式（ReAct 与 Plan-and-Execute）](../concept/agent-planning-paradigms.md)；计划的压缩与保留见 [Agent 上下文管理](../concept/agent-context-management.md)；执行环境与工具边界见 [Agent Harness](../concept/agent-harness.md)；落地核对见 [Agent 规划检查清单](../procedure/agent-planning-checklist.md)；原始资料摘要见 [55-agent-planning.md](../source/agent-planning.md)。

[^agent-planning]: 55-agent-planning.md「规划与任务分解：ReAct、Plan-and-Execute 等」中「分解粒度与可验证中间产物」「失败恢复」「何时不该用复杂规划」「实践建议」各节。
