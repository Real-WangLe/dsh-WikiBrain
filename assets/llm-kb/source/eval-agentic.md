---
type: Source
title: Agent 评测：任务环境、轨迹与成功率（资料摘要）
description: 一份讲 Agent 评测如何构造可复现环境、除成功率外还应记录哪些指标、轨迹评估与否决项，以及 SWE-bench/τ-bench 类基准局限与自建评测做法的资料。
tags:
  - Agent评测
  - 基准测试
  - 轨迹评估
  - 环境可复现性
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:24:31+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:10+08:00
x-wiki-brain-content-hash: sha256:00a15c0fd0665d2cee4d74b18ad6970d5e99ba17335cc106baa897e13d4b2819
sources:
  - id: eval-agentic
    resource: /raw/47-eval-agentic.md
    title: 47-eval-agentic.md
---

# Agent 评测：任务环境、轨迹与成功率（资料摘要）

# 资料信息

- 标题：Agent 评测：任务环境、轨迹与成功率[^eval-agentic]
- 版本：原文未给出[^eval-agentic]
- 作者：原文未给出[^eval-agentic]
- 生效日期：原文未给出[^eval-agentic]
- 原始文件：`/raw/47-eval-agentic.md`[^eval-agentic]

本资料的核心判断是：Agent 评测衡量的是模型在获得工具与环境后能否自主完成多步任务，它比单轮问答评测复杂一个量级，结果依赖环境状态、工具版本、超时设置，甚至依赖当天网络是否可用；因此在 Agent 领域「同一个基准、两份不同分数」是常态，评测设计的重点从「出题」转向「造一个可复现的环境」[^eval-agentic]。

# 覆盖范围

## 讲了什么

1. **环境可复现性**：容器化（每个任务一个干净快照、任务结束后销毁）、初始状态固定（仓库提交、数据库快照、文件树、依赖版本锁定，镜像用摘要固定比用标签可靠）、工具版本固定（浏览器、编译器、包管理器、命令行工具）、外部依赖隔离（网络请求拦截或限制到白名单）、预算写进任务定义（步数上限、token 预算、墙钟时间）[^eval-agentic]。
2. **指标**：成功率是主指标，但单独看会掩盖成本与风险；建议同时记录平均步数与工具调用次数、token 与金额成本、墙钟延迟、无效动作比例，以及副作用（是否删了不该删的文件、是否发了不该发的请求）；对生产系统还应统计人工接管率与部分完成度[^eval-agentic]。指标之间要交叉看：成功率升高而平均步数暴涨通常意味着「穷举试探」，成本下降而成功率持平才是真正的效率改进[^eval-agentic]。
3. **轨迹评估**：结果正确但过程危险是最常见的假阳性（绕过权限、篡改测试、直接读答案文件、把测试改成永远通过）；实践做法是「结果为主、过程设否决项」——先看是否达成目标，再用规则化检查器筛掉作弊轨迹，最后抽样人工复核；过程合理但结果失败也应记录，那可能是环境问题而非模型问题[^eval-agentic]。
4. **基准局限**：SWE-bench 类基准用真实 issue 与单元测试判分，局限包括测试覆盖率不足、任务多为单点修复而非长周期开发、仓库版本固定导致过拟合、「通过测试」不等于代码可维护；τ-bench 类基准模拟用户与工具交互，强调规则遵循与多轮一致性，但用户模拟器本身是模型会引入模拟器偏见，且规则写死而真实业务规则更模糊[^eval-agentic]。共性问题是几乎只报最终成功率、不报失败分布[^eval-agentic]。
5. **自建评测**：从真实工作流里挑二十到五十个任务并按难度分层；为每个任务写清成功判据（能自动判的自动化，其余人工）；准备作弊检查清单作为否决项；记录完整轨迹以便复盘；每次模型或提示变更都重跑同一批任务并做配对比较；评测集定期轮换以防过拟合[^eval-agentic]。

## 没讲什么

- 未给出任何具体基准的分数、排行榜数据或模型对比结果[^eval-agentic]。
- 未给出容器镜像、工具版本、超时与 token 预算的具体取值[^eval-agentic]。
- 未给出作弊检查清单的具体条目形式与人工复核的抽样比例[^eval-agentic]。
- 未给出「失败类型统计」的分类体系定义[^eval-agentic]。

## 相关页面

- [Agent 评测环境可复现性](../concept/agent-evaluation-environment-reproducibility.md)：容器化、初始状态与工具版本固定、外部依赖隔离、预算写进任务定义。
- [Agent 评测指标](../concept/agent-evaluation-metrics.md)：成功率之外的成本、延迟、无效动作与副作用指标，以及指标交叉看的方法。
- [Agent 轨迹评估](../concept/agent-trajectory-evaluation.md)：过程正确与结果正确的区分、「结果为主、过程设否决项」。
- [Agent 基准的局限](../concept/agent-benchmark-limitations.md)：SWE-bench 与 τ-bench 类基准的局限与失败分布缺失问题。
- [Agent 评测设计检查清单](../procedure/agent-eval-design-checklist.md)：自建评测的任务挑选、判据、否决项与配对比较步骤。
- [评测基准分类](../concept/eval-benchmark-taxonomy.md)：按判分方式与交互形态区分基准类型。

[^eval-agentic]: 47-eval-agentic.md（`/raw/47-eval-agentic.md`）
