---
type: Procedure
title: Agent Harness 落地检查清单：循环、终止、权限与回归
description: 从把循环写对开始，依次检查上下文管理、工具执行、终止上限、最小权限与审批、轨迹记录与固定回归集。
tags:
  - Agent
  - Harness
  - 检查清单
  - 权限
  - 评测
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:36:29+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:59+08:00
x-wiki-brain-content-hash: sha256:181060138732efacfb984282c3607fd81c76c2bb9815aa094b515c791803b7f4
sources:
  - id: agent-harness
    resource: /raw/54-agent-harness.md
    title: 54-agent-harness.md
---

# Agent Harness 落地检查清单：循环、终止、权限与回归

# 适用条件

本清单适用于给模型外面搭一层工程代码（harness，也叫 agent runtime、agent loop）的场景：拼装提示、调用模型、解析工具调用、执行工具、把结果写回上下文，直到任务完成或触发终止条件[^agent-harness]。

当出现「Agent 不好用」的反馈时，先按本清单逐项核对 harness 这一层，再考虑换模型——模型能力相同时，harness 的差异能造成很大的效果差距，多数问题其实出在这一层[^agent-harness]。

相关背景页面：[Agent Harness（智能体运行时）](../concept/agent-harness.md)、[上下文管理](../concept/agent-context-management.md)、[权限与沙箱](../concept/agent-permissions-and-sandbox.md)、[可观测性与失败分类](../concept/agent-observability-and-failure-taxonomy.md)、[评测设计检查清单](../procedure/agent-eval-design-checklist.md)。

# 步骤

1. **先把循环写对，再优化提示。** 一次典型循环是：组装上下文（系统提示、历史消息、可用工具列表、检索到的资料）→ 调用模型得到文本和/或工具调用 → 若有工具调用则校验参数、检查权限、执行、把结果作为消息回填 → 判断终止 → 未终止则回到第一步[^agent-harness]。
2. **把四个部件拆开单独设计。** 模型调用层负责超时、重试、降级模型、流式输出、token 计量；工具执行层负责并发、超时、幂等、错误归一化、结果大小限制；此外还有上下文管理与控制层[^agent-harness]。
3. **给上下文定预算与回收手段。** 常见手段包括：截断（长工具结果保留头尾、中间标记省略，并告知模型「已截断，可用分页参数取更多」）、摘要（较早对话压成要点，原文留在外部需要时再取）、压缩（接近上限时用一次模型调用把历史改写成更短版本）、外置（大块内容放文件或检索库，上下文只留路径与摘要）、结构化状态（用显式任务清单代替散落在对话里的意图）[^agent-harness]。
4. **压缩后加检查点。** 压缩必须保留任务目标、已确认的事实、未完成的待办；判断压缩是否成功的标准是压缩后模型还能不能接着干，可在压缩后插一个「复述当前目标与下一步」的检查点[^agent-harness]。
5. **所有状态变更以工具返回值为准。** 不要把「模型说它做了」当成事实，关键节点要校验，例如写完文件后读回比对[^agent-harness]。
6. **按最小权限收紧读写与网络。** 读写范围限定在工作目录，敏感路径（凭证、配置、家目录）默认拒绝；网络出口按需开放，默认关闭或走允许列表[^agent-harness]。
7. **命令执行放进容器或沙箱**，限制资源与时长[^agent-harness]。
8. **做分级审批。** 只读操作自动放行；写操作与不可逆操作（删除、推送、付款、对外发送）要求确认；确认请求要展示具体动作与影响范围，而不是笼统的「是否允许」[^agent-harness]。
9. **留审计日志。** 记录时间、动作、参数摘要、批准来源、结果；日志本身要防篡改与脱敏[^agent-harness]。
10. **把终止条件当一等公民。** 步数、时长、成本三个上限同时设；控制层还要有循环检测、人工审批点、取消信号[^agent-harness]。
11. **记录完整轨迹（trace）。** 每轮的输入摘要、模型输出、工具调用与结果都要留，没有轨迹就无法归因[^agent-harness]。
12. **按三个维度统计成本**：模型 token、工具调用次数、墙钟时间，并按任务类型看长尾分布[^agent-harness]。
13. **建立失败分类**，把失败分成「工具选错」「参数错」「上下文丢失」「规划错误」「环境问题」「权限拒绝」「提前终止」——分类比总成功率有用得多[^agent-harness]。
14. **固定回归集。** 固定一批任务与固定的环境快照，每次改 harness 都跑一遍[^agent-harness]。
15. **定期人工抽检轨迹**，自动指标抓不到「看起来成功但做错事」[^agent-harness]。
16. **给每次运行留下可复现的种子与环境快照**，并让 harness 的改动走与业务代码相同的评审流程——它决定了模型能对真实系统做什么[^agent-harness]。

# 注意

- 常见误区是把「模型说它做了」当成事实；状态变更一律以工具返回值为准，并在关键节点做校验[^agent-harness]。
- 摘要的风险是丢细节，因此原文要留在外部，需要时再取[^agent-harness]。
- 环境漂移会让历史分数不可比，回归集必须配固定的环境快照[^agent-harness]。
- 自动指标抓不到「看起来成功但做错事」，人工抽检不能省[^agent-harness]。
- 原文未给出具体的步数、时长、成本上限数值，需按任务类型自行设定。

[^agent-harness]: 54-agent-harness.md（Agent Harness：循环、工具、上下文与权限）
