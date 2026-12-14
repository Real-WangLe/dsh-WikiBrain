---
type: Concept
title: Agent 上下文管理：截断、摘要、压缩与外置
description: Agent 运行中控制上下文预算的五类手段：截断长工具结果、摘要早期对话、接近上限时压缩历史、把大块内容外置到文件或检索库、用结构化任务清单保存状态；并补充记忆视角下的常见组合、多智能体场景下子代理不共享上下文因而交接必须自包含，以及「原文在外部可查」的底线。
tags:
  - Agent
  - 上下文管理
  - harness
  - 压缩
  - 上下文预算
  - 记忆
  - 检索
  - 多智能体
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:36:29+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:40:39+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:44:36+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:54:52+08:00
x-wiki-brain-content-hash: sha256:ee9b3eab2388d98e947ae6fc019d4b5f4a65e0ed6e27cf4d6d5b45822fb1ad65
sources:
  - id: agent-multi-agent
    resource: /raw/59-agent-multi-agent.md
    title: 59-agent-multi-agent.md
  - id: agent-memory
    resource: /raw/56-agent-memory.md
    title: 56-agent-memory.md
  - id: agent-harness
    resource: /raw/54-agent-harness.md
    title: 54-agent-harness.md
---

# Agent 上下文管理：截断、摘要、压缩与外置

上下文管理是 [Agent Harness：循环、工具、上下文与权限](../concept/agent-harness.md) 的四个核心部件之一，负责预算分配、压缩与召回；原文明确指出「上下文是最容易失控的资源」[^agent-harness]。从记忆的角度看，它要同时解决两个矛盾：上下文窗口有限而任务所需信息可能很多，会话会结束而用户偏好与既往结论需要延续；设计记忆本质上是在做「什么进上下文、什么留外面、怎么找回」的取舍[^agent-memory]。本页的五类手段与 [Agent 记忆：短期上下文、长期存储与检索](../concept/agent-memory.md) 中的工作记忆压缩、长期存储形态互为表里，资料摘要见 [Agent 记忆（资料摘要）](../source/agent-memory.md)。

多智能体把「上下文隔离」当成拆分的动机之一：每个实例持有独立上下文与角色，通过消息或共享状态协作；代价是通信开销、协调复杂度与成本放大[^agent-multi-agent]。因此上下文管理在多智能体里不只是压缩问题，还包括「哪些内容必须显式跨实例传递」，参见 [多智能体通信：消息、共享文件与任务板](../concept/multi-agent-communication.md) 与资料摘要 [多智能体协作：编排、通信与失败模式（资料摘要）](../source/agent-multi-agent.md)。

## 现象

- 长工具结果（日志、文件内容、检索结果）一次性回填，迅速吃掉窗口预算[^agent-harness]。
- 早期对话细节在压缩后消失，模型接不上原来的任务[^agent-harness]。
- 任务意图散落在多轮对话里，一旦历史被改写就丢失[^agent-harness]。
- 上下文塞得越满，模型越容易忽略中段内容；真正的瓶颈往往是注意力的有效范围，而不只是窗口容量[^agent-memory]。
- 只保留最近若干轮的滑动窗口做法简单，但会丢掉早期约定[^agent-memory]。
- 判断压缩是否成功的标准很简单：压缩后模型还能不能接着干；可以在压缩后插一个「复述当前目标与下一步」的检查点来验证[^agent-harness]。
- 多智能体场景下子代理**不共享上下文**，只共享显式传递的内容；交接里写「按上次说的做」直接失效，下游拿不到任何隐式背景[^agent-multi-agent]。
- 成本随实例数、轮数与上下文长度相乘放大，多智能体的 token 消耗常是单体的数倍[^agent-multi-agent]。

## 可能原因

- 工具执行层没有对结果大小做限制，长输出直接进入上下文[^agent-harness]。
- 历史消息只增不减，没有对较早的对话做摘要[^agent-harness]。
- 大块资料被整段塞进提示，而不是放在外部按需取用[^agent-harness]。
- 没有显式的任务状态，目标与待办只能靠对话历史承载[^agent-harness]。
- 早期决策与约束没有落到结构化状态或摘要里，只靠滑动窗口截断近期对话[^agent-memory]。
- 摘要一旦失真，外部又没有保留原文，就无法追溯和纠正[^agent-memory]。
- 把需要频繁共享隐式上下文的任务拆成多智能体，交接成本高于收益[^agent-multi-agent]。
- 交接只给自由文本、不带证据与置信度，上游的错误结论被下游当成事实，越传越确定[^agent-multi-agent]。

## 排查入口

按原文列出的五类手段逐项检查[^agent-harness]；记忆资料则把压缩手段按「从轻到重」排成滑动窗口、摘要、结构化状态、外置加检索[^agent-memory]。两者可以对照使用：

1. **截断**：对长工具结果保留头尾，中间标记省略，并告知模型「已截断，可用分页参数取更多」[^agent-harness]。
2. **摘要**：把较早的对话压成要点；风险是丢细节，因此原文要留在外部，需要时再取[^agent-harness]。摘要应保留决策、约束与未完成事项[^agent-memory]。
3. **压缩（compaction）**：接近上限时，用一次模型调用把历史改写成更短的版本再继续；必须保留任务目标、已确认的事实、未完成的待办[^agent-harness]。
4. **外置**：把大块内容放文件或检索库，上下文里只留路径与摘要，即「文件系统即记忆」的思路[^agent-harness]；与 [渐进式披露与上下文预算](../concept/progressive-disclosure-context-budget.md) 属同一类预算控制思路。外置存储有几种形态：向量库适合语义模糊的回忆，但精确匹配差、块边界会切断上下文、相似不等于有用；结构化记录字段明确，适合精确读取与更新；文件系统模型天然熟悉、可版本化、可人工编辑，但需要自己维护索引与命名规范；图结构适合多跳关联查询，工程复杂度最高；很多系统混用，结构化库存「确定的事实」，向量库存「模糊的回忆」，文件库存「长文档与产物」[^agent-memory]。
5. **结构化状态**：用一份显式的任务清单代替散落在对话里的意图，压缩之后也不易丢失[^agent-harness]；把关键事实抽成键值对或待办清单，与对话分离存放、每轮注入，也是记忆资料推荐的做法[^agent-memory]。

常见组合是：结构化状态常驻，加上近期对话原文、早期对话摘要与按需检索的档案[^agent-memory]。无论采用哪种组合，都要保留「原文在外部可查」这一条，否则摘要一旦失真就无法追溯[^agent-memory]。若外置记忆需要写入，还要先回答什么值得记、怎么去重、何时过期，并区分「模型提议」与「用户确认」——让模型自由写长期记忆，很容易积累错误并自我强化[^agent-memory]。

**多智能体场景的额外检查项。** 上下文不共享意味着交接内容要自包含，逐项核对：

- **交接格式**：子任务结束时返回固定字段（结论、证据、未决问题），而不是自由文本，便于主管汇总[^agent-multi-agent]。
- **共享任务板**：一份带状态的待办列表，谁领取谁更新；这是最抗故障的方式——某个实例挂了，任务可以被重新领取，也顺带缓解重复劳动[^agent-multi-agent]。
- **证据与置信度**：交接时带证据与置信度，下游对关键前提做独立校验，防止错误传播[^agent-multi-agent]。
- **预算与终止**：给整个系统设总预算与总时限，并设最大轮数与明确终止判据，避免成本爆炸与收敛失败[^agent-multi-agent]。
- **一致性幻觉**：多个实例给出相同的错误答案会被当作交叉验证通过，这是最危险的一种，因为看起来像共识[^agent-multi-agent]。
- **是否该拆**：如果子任务之间需要来回讨论超过两次，就该合并成一个智能体；先用单智能体跑通并量化瓶颈，确认是上下文不够、并行度不够还是角色需要隔离，再决定拆分[^agent-multi-agent]。

若压缩后仍频繁丢失目标，应结合轨迹记录归因，参见 [Agent 可观测性与失败分类](../concept/agent-observability-and-failure-taxonomy.md)：原文把「上下文丢失」列为独立的失败类别，并强调没有轨迹就无法归因[^agent-harness]。多智能体同样如此——调试成本几乎全在归因上，要把「谁做了什么、依据是什么」记进轨迹[^agent-multi-agent]。

[^agent-multi-agent]: 59-agent-multi-agent.md，「通信」「失败模式」「何时单智能体更好」「实践建议」四节。
[^agent-harness]: 54-agent-harness.md，「上下文管理」与「评测与可观测性」两节。
[^agent-memory]: 56-agent-memory.md，「工作记忆与摘要压缩」「长期记忆的几种形态」「写入策略」三节。
