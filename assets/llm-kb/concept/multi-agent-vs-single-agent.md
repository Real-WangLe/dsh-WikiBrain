---
type: Concept
title: 多智能体与单智能体的取舍边界
description: 多智能体是工程折中而非能力升级：可并行的只读子任务最适合拆分，步数少、强顺序依赖、需频繁共享隐式上下文、预算或延迟敏感、缺少可靠验证手段时应留在单智能体。
tags:
  - 多智能体
  - 单智能体
  - 架构取舍
  - 编排
  - 成本控制
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:44:36+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:18+08:00
x-wiki-brain-content-hash: sha256:31bf1e5de96318072cd42f9b227262f8f14b7efa1672e59f9b1d68d9436bb257
sources:
  - id: agent-multi-agent
    resource: /raw/59-agent-multi-agent.md
    title: 59-agent-multi-agent.md
---

# 多智能体与单智能体的取舍边界

多智能体（multi-agent）指把任务拆给多个模型实例，各自持有独立的上下文与角色，通过消息或共享状态协作；它的动机是并行、上下文隔离与分工，代价是通信开销、协调复杂度与成本放大。多数情况下「多智能体」不是能力升级，而是一种工程折中[^agent-multi-agent]。

# 现象

把多智能体当成默认升级路径时，通常会出现这些可观察的迹象：

- 实例数乘轮数乘上下文长度，token 消耗常是单智能体的数倍，需要预算上限与提前停止[^agent-multi-agent]。
- 子代理之间不共享上下文，只共享显式传递的内容，于是「按上次说的做」这类交接直接失效[^agent-multi-agent]。
- 强顺序依赖的任务被拆开后，文风与决策不一致；上游错误结论被下游当成事实，越传越确定[^agent-multi-agent]。
- 多个实例给出相同的错误答案，被当作交叉验证通过——即一致性幻觉，是最危险的一种，因为看起来像共识[^agent-multi-agent]。

# 可能原因

选择依据是：任务能否并行、子任务是否独立、错误代价多大。**可并行的只读子任务**最适合多智能体；强顺序依赖的写作类任务通常单智能体更好[^agent-multi-agent]。

原文明确列出「何时单智能体更好」的五种情形[^agent-multi-agent]：

1. 任务步数少、上下文装得下——多智能体只增加开销。
2. 强顺序依赖，需要统一文风或统一决策——拆分会导致不一致。
3. 需要频繁共享隐式上下文——交接成本高于收益。
4. 预算或延迟敏感。
5. 缺少可靠的验证手段——多智能体放大的不只是产能，还有错误。

一个实用判断：如果子任务之间需要来回讨论超过两次，就该合并成一个智能体[^agent-multi-agent]。

# 排查入口

判断该不该拆，按下面的顺序走：

1. 先用单智能体跑通，量化瓶颈：是上下文不够、并行度不够，还是角色需要隔离[^agent-multi-agent]。
2. 只有确认瓶颈是「角色需要隔离」才拆；否则留在单智能体[^agent-multi-agent]。
3. 拆的时候先做两三个角色的最小拓扑，把交接格式固定下来，再加人[^agent-multi-agent]。
4. 给整个系统设总预算与总时限，防止成本爆炸[^agent-multi-agent]。
5. 把「谁做了什么、依据是什么」记进轨迹——多智能体的调试成本几乎全在归因上[^agent-multi-agent]。

具体拓扑怎么选，见[多智能体常见拓扑](../concept/multi-agent-topologies.md)；拆分后要防的典型问题见[多智能体失败模式](../concept/multi-agent-failure-modes.md)；单智能体侧的运行外壳与工具边界见[Agent Harness（智能体运行外壳）](../concept/agent-harness.md)；逐项落地的检查项见[多智能体引入检查清单](../procedure/multi-agent-adoption-checklist.md)。本页结论的原始出处见[多智能体协作：编排、通信与失败模式](../source/agent-multi-agent.md)。

[^agent-multi-agent]: 59-agent-multi-agent.md，《多智能体协作：编排、通信与失败模式》——「多智能体协作」引言、「常见拓扑」选择依据、「通信」关键原则、「失败模式」、「何时单智能体更好」、「实践建议」各节。
