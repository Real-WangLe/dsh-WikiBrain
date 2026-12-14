---
type: Concept
title: Agent 权限与沙箱：最小权限、分级审批与审计
description: Agent 默认按最小权限运行：限定读写范围、按需开放网络、把命令执行放进沙箱，并对写操作与不可逆操作做分级审批和审计日志。
tags:
  - Agent
  - 权限
  - 沙箱
  - 审批
  - 审计
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:36:29+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:03+08:00
x-wiki-brain-content-hash: sha256:2ea56d809201fdb78289384391398a785ce7a6df12fdba8df12fec0e4c707d79
sources:
  - id: agent-harness
    resource: /raw/54-agent-harness.md
    title: 54-agent-harness.md
---

# Agent 权限与沙箱：最小权限、分级审批与审计

Agent 会写文件、跑命令、发请求，因此权限设计不是可选项，而是 harness 控制层的一部分：默认应当按最小权限运行[^agent-harness]。本页把「Agent 越权或误操作」当作一类故障模式，按现象、原因、排查入口组织。

相关页面：[Agent Harness：循环、工具、上下文与权限](../concept/agent-harness.md)、[MCP 安全边界](../concept/mcp-security-boundaries.md)、[越狱与提示注入](../concept/jailbreak-and-prompt-injection.md)。

# 现象

- Agent 读到了工作目录之外的敏感路径（凭证、配置、家目录），或把内容带进了上下文与输出[^agent-harness]。
- Agent 在无人确认的情况下执行了写操作或不可逆操作（删除、推送、付款、对外发送）[^agent-harness]。
- Agent 发起了预期之外的网络请求，而任务本身并不需要外网[^agent-harness]。
- 命令执行长时间占用资源或超出预期时长，缺少资源与时长限制[^agent-harness]。
- 事后无法归因：没有记录时间、动作、参数摘要、批准来源与结果，或日志本身可被篡改、未脱敏[^agent-harness]。
- 出现「看起来成功但做错事」：模型声称已完成，实际状态并未变更[^agent-harness]。

# 可能原因

- **权限范围未收窄**：读写范围没有限定在工作目录，敏感路径没有默认拒绝[^agent-harness]。
- **网络默认放开**：出口没有默认关闭或走允许列表，而是按需全开[^agent-harness]。
- **缺少沙箱**：命令执行没有放进容器或沙箱，因而没有资源与时长约束[^agent-harness]。
- **审批粒度错误**：没有分级审批——只读操作本可自动放行，写操作与不可逆操作本应要求确认；或者确认请求只问笼统的「是否允许」，没有展示具体动作与影响范围[^agent-harness]。
- **审计缺失**：没有记录时间、动作、参数摘要、批准来源、结果，或日志未做防篡改与脱敏[^agent-harness]。
- **把模型自述当事实**：所有状态变更应以工具返回值为准，缺少关键节点校验（例如写完文件后读回比对）就会误判成功[^agent-harness]。
- **控制层缺位**：步数上限、循环检测、人工审批点、取消信号没有作为一等公民设计，导致异常行为无法被及时截断[^agent-harness]。

# 排查入口

1. **查读写范围**：确认是否限定在工作目录，敏感路径（凭证、配置、家目录）是否默认拒绝[^agent-harness]。
2. **查网络出口**：确认是否默认关闭或走允许列表，开放项是否与任务实际需要对应[^agent-harness]。
3. **查沙箱**：确认命令执行是否在容器或沙箱内，是否限制了资源与时长[^agent-harness]。
4. **查审批分级**：只读操作是否自动放行；写操作与不可逆操作（删除、推送、付款、对外发送）是否要求确认；确认请求是否展示具体动作与影响范围[^agent-harness]。
5. **查审计日志**：是否记录时间、动作、参数摘要、批准来源、结果；日志是否防篡改与脱敏[^agent-harness]。
6. **查状态校验**：关键节点是否以工具返回值核对实际状态，而非采信模型自述[^agent-harness]。
7. **查轨迹**：读取每轮的输入摘要、模型输出、工具调用与结果；没有轨迹就无法归因，失败分类中「权限拒绝」应作为独立类别统计[^agent-harness]。

权限与沙箱属于 harness 控制层与工具执行层的职责，改动应走与业务代码相同的评审流程——它决定了模型能对真实系统做什么[^agent-harness]。

[^agent-harness]: 54-agent-harness.md，「权限与沙箱」「组成」「评测与可观测性」「实践建议」各节。
