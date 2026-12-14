---
type: Procedure
title: Agent 规划落地检查清单：计划可见、预算与重规划分支
description: 从把计划打印出来给人看开始，给计划加步数与重规划预算，把重规划与继续执行做成明确分支，并用同一批任务对比不同范式的端到端成功率与总成本。
tags:
  - Agent
  - 规划
  - 任务分解
  - 失败恢复
  - 评测
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:39:15+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:01+08:00
x-wiki-brain-content-hash: sha256:65e50f97330ad4f21b8452ea51284afcfa73121637717132d38108423e9fdb34
sources:
  - id: agent-planning
    resource: /raw/55-agent-planning.md
    title: 55-agent-planning.md
---

# Agent 规划落地检查清单：计划可见、预算与重规划分支

# 适用条件

本清单用于给一个已经能跑通单步工具调用的 Agent 补上「规划层」，或用于审查现有规划实现是否可交付。原文给出的判断前提是：只有当任务需要十几步、中间还要看结果时，规划才真正决定成败[^agent-planning]。

先确认不属于「不该用复杂规划」的情形，否则本清单是负收益：任务只有两三步且下一步取决于上一步结果、环境高度不确定只能边做边获得信息、需求本身模糊、有确定性脚本可解、或延迟敏感[^agent-planning]。原文的务实判断是：如果你能用一句话说清做法，就别让模型先写计划[^agent-planning]。

范式选择参见 [ReAct 与 Plan-and-Execute 两类规划范式](../concept/agent-planning-paradigms.md)；分解粒度的取舍参见 [任务分解粒度与可验证中间产物](../concept/task-decomposition-granularity.md)。

# 步骤

1. **先做到「计划可见」**：把计划打印出来给人看。原文指出多数问题在计划阶段就能被发现，这是投入最小、收益最先兑现的一步[^agent-planning]。
2. **选定范式并写下理由**：边想边做的 ReAct 贴合观测、能随时纠偏，但缺少全局视野、容易在局部打转、步数一多就漂移，且每步都要一次模型调用；Plan-and-Execute 结构清晰、计划可预先审查、无依赖步骤可并行、成本更可控，但初始计划可能基于错误假设，环境与预期不符时要付出重规划代价[^agent-planning]。
3. **采用混合形态**：先出粗粒度计划（三到七步），执行时每步内部用 ReAct，遇到偏差再回到计划层[^agent-planning]。
4. **按「一步一个可验证产物」定粒度**，而不是「一步一个 API 调用」；判据是这一步的失败能否被独立观测与重试[^agent-planning]。
5. **逐条检查分解的三个特征**：每步有明确的完成判据（「找到定义该函数的文件」优于「理解代码库」）；每步的产物可检查（文件、测试结果、查询结果，而不是「已分析」）；步与步之间的依赖显式写出，标明哪些可并行、哪些必须等待[^agent-planning]。
6. **把计划写成结构化待办列表**，带状态（待办、进行中、完成、失败），而不是散文；这样它能被程序检查、被压缩后保留、也能被多个智能体共享[^agent-planning]。
7. **给计划加预算**：明确最多几步、最多几次重规划[^agent-planning]。
8. **把「重规划」与「继续执行」做成两个明确分支**，而不是让模型自由发挥[^agent-planning]。
9. **为重规划写显式触发条件**，例如两次同错、关键前提被推翻；原文强调触发条件不显式，模型就会频繁抖动[^agent-planning]。
10. **补齐失败恢复的其余手段**：写操作前留快照以便回滚（git 分支、文件备份、事务），关键步骤后记录检查点以支持续跑与人工接管，把难步骤降级为人工确认、只读探查或跳过并标注，并设定预算上限，到限就停下汇报进展而不是无限重试[^agent-planning]。没有回滚能力的 Agent 不应被授予破坏性权限[^agent-planning]。
11. **用同一批任务对比不同范式**，看端到端成功率与总成本，而不是单步质量[^agent-planning]。评测口径与用例设计参见 [Agent 评测设计检查清单](../procedure/agent-eval-design-checklist.md)。

# 注意

- 分解过细会让步数与调用数爆炸，管理开销超过收益；过粗则一步错、步步错，无法定位[^agent-planning]。
- 重规划不是免费的：Plan-and-Execute 的初始计划一旦基于错误假设，环境与预期不符就要付出重规划代价[^agent-planning]。
- 失败恢复的完整手段（重规划、回滚、检查点、降级、放弃）见 [Agent 失败恢复](../concept/agent-failure-recovery.md)；本清单只负责把它们落到计划与预算上。
- 本页内容整理自 [55-agent-planning.md](../source/agent-planning.md)，原文未给出具体的步数上限、重规划次数上限与成本阈值，落地时需按任务自行标定。

[^agent-planning]: 55-agent-planning.md，《规划与任务分解：ReAct、Plan-and-Execute 等》
