---
type: Source
title: Agent Harness：循环、工具、上下文与权限（资料摘要）
description: 一份讲 Agent Harness 的资料：循环五步、模型调用/工具执行/上下文管理/控制四层部件、上下文压缩与外置、最小权限与分级审批、轨迹与失败分类。
tags:
  - Agent
  - Harness
  - 上下文管理
  - 权限与沙箱
  - 可观测性
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:36:29+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:01+08:00
x-wiki-brain-content-hash: sha256:78f6ce7b38f73173ebb1dab99faec1c7825fe22dcd1a2ed10c5fb715f170ae35
sources:
  - id: agent-harness
    resource: /raw/54-agent-harness.md
    title: 54-agent-harness.md
---

# Agent Harness：循环、工具、上下文与权限（资料摘要）

# 资料信息

- 资料标题：Agent Harness：循环、工具、上下文与权限[^agent-harness]
- 原始文件：`/raw/54-agent-harness.md`[^agent-harness]
- 版本、作者、生效日期：原文未给出[^agent-harness]
- 资料性质：工程实践类说明文，围绕「包在模型外面的那层工程代码」展开，属于方法论而非具体产品手册[^agent-harness]

# 覆盖范围

## 讲了什么

**Harness 的定位。** Harness（也可称 agent runtime、agent loop）是包在模型外面的那层工程代码：拼装提示、调用模型、解析工具调用、执行工具、把结果写回上下文，直到任务完成或触发终止条件。资料强调：模型能力相同时，harness 的差异能造成很大的效果差距，多数「Agent 不好用」的问题其实出在这一层，而不在模型本身[^agent-harness]。详见 [Agent Harness](../concept/agent-harness.md)。

**一次典型循环的五个步骤。** ①组装上下文（系统提示、历史消息、可用工具列表、检索到的资料）；②调用模型，得到文本和/或工具调用；③若有工具调用，校验参数、检查权限、执行、把结果作为消息回填；④判断终止（模型给出最终答案，或达到步数、时间、成本上限，或需要人工介入）；⑤未终止则回到第 1 步[^agent-harness]。

**四个值得单独设计的部件。** 模型调用层（超时、重试、降级模型、流式输出、token 计量）；工具执行层（并发、超时、幂等、错误归一化、结果大小限制）；上下文管理（预算分配、压缩、召回）；控制层（步数上限、循环检测、人工审批点、取消信号）[^agent-harness]。

**上下文管理手段。** 资料把上下文称为「最容易失控的资源」，列出五种手段：截断（长工具结果保留头尾、中间标记省略，并告知模型「已截断，可用分页参数取更多」）；摘要（把较早对话压成要点，风险是丢细节，原文要留在外部）；压缩 compaction（接近上限时用一次模型调用把历史改写成更短版本再继续，必须保留任务目标、已确认的事实、未完成的待办）；外置（大块内容放文件或检索库，上下文只留路径与摘要，即「文件系统即记忆」）；结构化状态（用显式任务清单代替散落在对话里的意图）[^agent-harness]。判断压缩是否成功的标准是「压缩后模型还能不能接着干」，可在压缩后插一个「复述当前目标与下一步」的检查点[^agent-harness]。详见 [Agent 上下文管理](../concept/agent-context-management.md)。

**权限与沙箱。** 默认应当最小权限：读写范围限定在工作目录，敏感路径（凭证、配置、家目录）默认拒绝；网络出口按需开放，默认关闭或走允许列表；命令执行放进容器或沙箱，限制资源与时长；分级审批——只读操作自动放行，写操作与不可逆操作（删除、推送、付款、对外发送）要求确认，确认请求要展示具体动作与影响范围而不是笼统的「是否允许」；审计日志记录时间、动作、参数摘要、批准来源、结果，日志本身要防篡改与脱敏[^agent-harness]。资料特别点出一个误区：把「模型说它做了」当成事实，所有状态变更应以工具返回值为准，并在关键节点做校验，例如写完文件后读回比对[^agent-harness]。详见 [Agent 权限与沙箱](../concept/agent-permissions-and-sandbox.md)。

**评测与可观测性。** 轨迹（trace）完整记录每轮输入摘要、模型输出、工具调用与结果，没有轨迹就无法归因；成本分模型 token、工具调用次数、墙钟时间三个维度统计，按任务类型看长尾分布；失败分类把失败分成「工具选错」「参数错」「上下文丢失」「规划错误」「环境问题」「权限拒绝」「提前终止」，分类比总成功率有用得多；回归集用固定一批任务与固定环境快照，每次改 harness 都跑一遍，环境漂移会让历史分数不可比；人工抽检用于抓「看起来成功但做错事」，需要定期抽样读轨迹[^agent-harness]。详见 [Agent 可观测性与失败分类](../concept/agent-observability-and-failure-taxonomy.md)。

**实践建议。** 先把循环写对，再优化提示；给每次运行留下可复现的种子与环境快照；把终止条件当一等公民，步数、时长、成本三个上限同时设；harness 的改动应走与业务代码相同的评审流程，因为它决定了模型能对真实系统做什么[^agent-harness]。可对照 [Agent Harness 实施检查清单](../procedure/agent-harness-implementation-checklist.md) 逐项落地。

## 没讲什么

- 没有给出任何具体阈值、步数上限、超时秒数、token 预算数值或成本数字，原文均未给出[^agent-harness]。
- 没有绑定具体模型、框架或产品实现，属于通用工程原则[^agent-harness]。
- 没有给出可直接运行的代码示例与配置样例[^agent-harness]。
- 延伸阅读仅列出条目名称（ReAct、SWE-agent、Building Effective Agents、Model Context Protocol Specification），未展开内容[^agent-harness]。

[^agent-harness]: 54-agent-harness.md（`/raw/54-agent-harness.md`）
