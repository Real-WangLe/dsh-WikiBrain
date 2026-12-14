---
type: Concept
title: Agent 评测的环境可复现性
description: Agent 评测结果依赖环境状态、工具版本、外部依赖与预算设置，需用容器快照、固定初始状态与工具版本、隔离网络并把步数/token/墙钟预算写进任务定义；框架层面还要配置即代码、三层缓存、逐样本记录与 CI/离线分层。
tags:
  - Agent 评测
  - 可复现性
  - 环境隔离
  - 基准测试
  - 评测框架
  - 配置即代码
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:24:31+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:28:04+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:54:54+08:00
x-wiki-brain-content-hash: sha256:2d89b301dfe64c59a46f70f0361deaa4e05fc8f08e8f45476c3664b7fe19851b
sources:
  - id: eval-harness-design
    resource: /raw/49-eval-harness-design.md
    title: 49-eval-harness-design.md
  - id: eval-agentic
    resource: /raw/47-eval-agentic.md
    title: 47-eval-agentic.md
---

# Agent 评测的环境可复现性

## 现象

Agent 评测衡量的是模型在获得工具与环境后能否自主完成多步任务，它比单轮问答评测复杂一个量级：结果依赖环境状态、工具版本、超时设置，甚至依赖当天网络是否可用。因此在 Agent 领域「同一个基准、两份不同分数」是常态，评测设计的重点从「出题」转向「造一个可复现的环境」[^eval-agentic]。

典型表现是同一模型、同一提示、同一批任务，两次运行的成功率对不上，且差异无法用模型改动解释；或者某次分数偏高，事后发现是环境里残留了上一次运行的产物[^eval-agentic]。

从框架角度看，可复现性的验收标准很直接：换一台机器、换一个人，用同一个提交与配置，能得到同样的数字[^eval-harness-design]。达不到这条，后面的分数对比都无从谈起。

## 可能原因

原文把不可复现的来源归为五类，逐条对应一种环境失控方式[^eval-agentic]：

- **容器未隔离**：任务之间共用环境，状态串味。原文要求每个任务一个干净快照，任务结束后销毁[^eval-agentic]。
- **初始状态未固定**：仓库提交、数据库快照、文件树、依赖版本都要锁定；镜像用摘要固定比用标签可靠[^eval-agentic]。
- **工具版本漂移**：浏览器、编译器、包管理器、命令行工具的版本变化会直接改变成功率[^eval-agentic]。
- **外部依赖未隔离**：网络请求要拦截或限制到白名单，否则结果不可重跑[^eval-agentic]。
- **预算未写进任务定义**：步数上限、token 预算、墙钟时间都要固定，否则「多跑几步」就能刷分[^eval-agentic]。

此外，只看成功率这一个数字也会掩盖成本与风险：成功率升高而平均步数暴涨，通常意味着模型在「穷举试探」；成本下降而成功率持平，才是真正的效率改进[^eval-agentic]。

框架层面还有几类常被忽略的失控方式[^eval-harness-design]：

- **配置未版本化**：一次评测的完整定义应是一个可版本化的文件，包含模型标识与版本（写具体快照，不要写「某系列最新版」）、系统提示与用户模板、采样参数（温度、top-p、最大输出、是否贪心）、判分器与判分提示、数据集版本与抽样种子、并发与重试策略。把提示硬编码在脚本里，几周后没人记得当时用的是哪一版[^eval-harness-design]。
- **缓存键不完整**：请求级缓存以模型、完整提示、采样参数的哈希为键，键里漏掉采样参数就会拿到旧结果[^eval-harness-design]。
- **并发与重试失控**：并发过高触发限流后，大量失败样本会被当成「模型不会」；幂等请求可安全重试，但带工具调用的 Agent 任务重试可能污染状态，应重建环境[^eval-harness-design]。
- **只存汇总不存明细**：结果只存一个总分，就无法做归因分析、换判分器复算与审计，「为什么降了」永远查不清[^eval-harness-design]。

## 排查入口

1. 先按清单逐项核对环境是否真的被固定住（容器快照、初始状态、工具版本、网络白名单、预算），见 [Agent 评测设计检查清单](../procedure/agent-eval-design-checklist.md)。
2. 确认指标是否只报了成功率，需要补记平均步数与工具调用次数、token 与金额成本、墙钟延迟、无效动作比例与副作用，见 [Agent 评测指标](../concept/agent-evaluation-metrics.md)。
3. 结果正确但过程危险（绕过权限、篡改测试、直接读答案文件）属于假阳性，需要轨迹层面的否决项检查，见 [Agent 轨迹评估](../concept/agent-trajectory-evaluation.md)。
4. 分数波动本身要能量化，才能判断是环境噪声还是真实改进，见 [评测方差与置信区间](../concept/eval-variance-confidence-intervals.md)。
5. 自建评测集时，原文建议从真实工作流里挑二十到五十个任务并按难度分层，为每个任务写清成功判据、准备作弊检查清单作为否决项、记录完整轨迹，每次模型或提示变更都重跑同一批任务并做配对比较，且评测集要定期轮换以防过拟合[^eval-agentic]。
6. 原始资料的完整论述（含 SWE-bench 与 τ-bench 类基准的局限）见 [47-eval-agentic.md](../source/eval-agentic.md)。
7. 怀疑问题出在框架而非任务本身时，按配置即代码、缓存与并发、结果存储与对比、CI 与离线分层四条线检查，见 [评测框架设计](../concept/evaluation-harness-design.md)。
8. 落地核对用 [评测框架实施检查清单](../procedure/eval-harness-implementation-checklist.md)，逐项确认配置快照、缓存键、并发上限与逐样本记录是否齐备。
9. 框架部分的原文论述（含三层缓存、分层筛、CI 冒烟评测与离线大评测的分工）见 [49-eval-harness-design.md](../source/eval-harness-design.md)。

[^eval-agentic]: 47-eval-agentic.md，《Agent 评测：任务环境、轨迹与成功率》「环境可复现性」「指标：不只看成功率」「设计自己的 Agent 评测」各节。
[^eval-harness-design]: 49-eval-harness-design.md，《评测框架设计：可复现、可扩展与成本》「配置即代码」「缓存与并发」「结果存储与对比」「CI 中的小评测与离线大评测」「常见误区」各节。
