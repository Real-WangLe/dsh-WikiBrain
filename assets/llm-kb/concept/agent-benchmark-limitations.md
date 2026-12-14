---
type: Concept
title: Agent 基准的局限：SWE-bench、τ-bench 与失败分布
description: SWE-bench 类基准受测试覆盖率、单点修复、仓库版本固定与可维护性判分限制，τ-bench 类基准受用户模拟器偏见与写死规则限制；二者适合比较同类能力，不宜直接换算生产力，且应要求失败类型统计。
tags:
  - Agent评测
  - 基准局限
  - SWE-bench
  - τ-bench
  - 失败分布
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:24:31+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:54:51+08:00
x-wiki-brain-content-hash: sha256:78ea76d173382582811dd95de98b7b1a234be86adc425d9279c427ce15772580
sources:
  - id: eval-agentic
    resource: /raw/47-eval-agentic.md
    title: 47-eval-agentic.md
---

# Agent 基准的局限：SWE-bench、τ-bench 与失败分布

# 现象

在 Agent 领域，「同一个基准、两份不同分数」是常态，因为结果依赖环境状态、工具版本、超时设置，甚至依赖当天网络是否可用[^eval-agentic]。因此基准分数本身并不构成可直接比较的绝对量。

更具体的现象是：SWE-bench 类与 τ-bench 类基准几乎都只报最终成功率，不报失败分布；两条成功率相同的曲线，一条可能是「大部分任务差一步」，另一条可能是「少数任务彻底跑飞」，对产品的含义完全不同[^eval-agentic]。

# 可能原因

## SWE-bench 类基准

SWE-bench 类基准用真实 issue 与单元测试判分，接近工程实践，但局限明显[^eval-agentic]：

- 测试覆盖率不足：可能改对了但没过测试，也可能过测试却改坏了别处[^eval-agentic]。
- 任务多为单点修复，而非长周期开发[^eval-agentic]。
- 仓库版本固定，导致过拟合[^eval-agentic]。
- 「通过测试」不等于代码可维护[^eval-agentic]。

## τ-bench 类基准

τ-bench 类基准模拟用户与工具交互（如客服、订票），强调规则遵循与多轮一致性，但其局限在于[^eval-agentic]：

- 用户模拟器本身是模型，会引入模拟器偏见[^eval-agentic]。
- 规则是写死的，而真实业务规则更模糊[^eval-agentic]。

## 共性问题

两类基准适合比较同类能力，不适合直接换算成生产力[^eval-agentic]。此外，只报成功率而不报失败分布，使读者无法区分「差一步」与「彻底跑飞」这两种截然不同的失败形态[^eval-agentic]。

# 排查入口

在采信或引用一个 Agent 基准分数之前，按以下入口逐项核对：

1. 确认环境是否可复现：容器化快照、初始状态固定（仓库提交、数据库快照、文件树、依赖版本）、工具版本固定、外部依赖隔离、预算（步数上限、token 预算、墙钟时间）写进任务定义[^eval-agentic]。
2. 确认是否只看了成功率：应同时记录平均步数与工具调用次数、token 与金额成本、墙钟延迟、无效动作比例以及副作用（是否删了不该删的文件、是否发了不该发的请求）[^eval-agentic]。
3. 交叉看指标：成功率升高而平均步数暴涨，通常意味着模型在「穷举试探」；成本下降而成功率持平，才是真正的效率改进[^eval-agentic]。
4. 检查是否存在过程作弊：结果正确但过程危险是 Agent 评测里最常见的假阳性，例如绕过权限、篡改测试、直接读答案文件、把测试改成永远通过；实践做法是「结果为主、过程设否决项」[^eval-agentic]。
5. 要求失败类型统计：要求基准提供失败类型统计，比要求它提高一点分数更有价值[^eval-agentic]。

相关页面：

- 原始资料摘要：[Agent 评测：任务环境、轨迹与成功率](../source/eval-agentic.md)
- 指标口径：[Agent 评测指标](../concept/agent-evaluation-metrics.md)
- 过程判分：[Agent 轨迹评估](../concept/agent-trajectory-evaluation.md)
- 分数到业务的换算边界：[基准分数与业务价值的映射](../concept/benchmark-to-business-mapping.md)
- 基准分类：[评测基准分类](../concept/eval-benchmark-taxonomy.md)

[^eval-agentic]: 47-eval-agentic.md，「SWE-bench 与 τ-bench 类基准的局限」「环境可复现性」「指标：不只看成功率」「轨迹评估：过程正确 vs 结果正确」各节。
