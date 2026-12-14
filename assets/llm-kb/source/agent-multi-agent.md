---
type: Source
title: 多智能体协作：拓扑、通信与失败模式（资料摘要）
description: 一份讲多智能体协作的资料：五种常见拓扑与选择依据、四种通信方式与「子代理不共享上下文」原则、六类失败模式，以及何时单智能体更好与实践建议。
tags:
  - 多智能体
  - 协作拓扑
  - 通信
  - 失败模式
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:44:36+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:04+08:00
x-wiki-brain-content-hash: sha256:0236ca8983cab9f25ca48f4ee7490034aec3574c8a33fca9a82a9da664d7f947
sources:
  - id: agent-multi-agent
    resource: /raw/59-agent-multi-agent.md
    title: 59-agent-multi-agent.md
---

# 多智能体协作：拓扑、通信与失败模式（资料摘要）

# 资料信息

- 原始文件：`/raw/59-agent-multi-agent.md`，标题《多智能体协作：编排、通信与失败模式》[^agent-multi-agent]
- 版本、作者、生效日期：原文未给出[^agent-multi-agent]
- 主题：多智能体的动机与代价、五种常见拓扑、四种通信方式、六类失败模式、单智能体更合适的条件与实践建议[^agent-multi-agent]
- 原文对多智能体的基本定位：把任务拆给多个模型实例，各自持有独立的上下文与角色，通过消息或共享状态协作；动机是并行、上下文隔离与分工，代价是通信开销、协调复杂度与成本放大，多数情况下「多智能体」不是能力升级，而是一种工程折中[^agent-multi-agent]

# 覆盖范围

**讲了什么**

- 拓扑 → [多智能体常见拓扑](../concept/multi-agent-topologies.md)：主管-工人（supervisor-worker）、流水线（pipeline）、辩论（debate）、群体或群聊（swarm、group chat）、层级（hierarchical）五种，各自的适用场景与主要风险；选择依据是任务能否并行、子任务是否独立、错误代价多大，可并行的只读子任务最适合多智能体[^agent-multi-agent]
- 通信 → [多智能体通信方式](../concept/multi-agent-communication.md)：消息传递、共享文件、共享任务板、结构化交接四种方式及其代价；关键原则是子代理不共享上下文，只共享显式传递的内容，因此交接必须自包含[^agent-multi-agent]
- 失败模式 → [多智能体失败模式](../concept/multi-agent-failure-modes.md)：串话、重复劳动、错误传播、成本爆炸、收敛失败、一致性幻觉六类，每类都给出了缓解方向[^agent-multi-agent]
- 选型 → [多智能体与单智能体的取舍](../concept/multi-agent-vs-single-agent.md)：五类单智能体更好的情形（步数少、强顺序依赖、需频繁共享隐式上下文、预算或延迟敏感、缺少可靠验证手段），以及「子任务之间需要来回讨论超过两次就该合并成一个智能体」的实用判断[^agent-multi-agent]
- 落地 → [多智能体引入检查清单](../procedure/multi-agent-adoption-checklist.md)：先用单智能体跑通并量化瓶颈，确认瓶颈是角色需要隔离才拆；拆时先做两三个角色的最小拓扑、固定交接格式，再给系统设总预算与总时限，并把「谁做了什么、依据是什么」记进轨迹[^agent-multi-agent]

**没讲什么**

- 原文未给出具体模型、框架版本、token 预算数值、轮数上限或性能基准，相关阈值均需按实际系统自行设定[^agent-multi-agent]
- 延伸阅读只列出四条外部文献（AutoGen、MetaGPT、多智能体辩论、Anthropic 多智能体研究系统工程博客），未展开其内容[^agent-multi-agent]

[^agent-multi-agent]: 59-agent-multi-agent.md（《多智能体协作：编排、通信与失败模式》）
