---
type: Procedure
title: 评测框架落地检查清单：配置、缓存、存储与 CI 分层
description: 从把模型快照、提示模板、采样参数、判分器、数据集版本与种子写进配置开始，依次检查缓存与重试、逐样本结果存储、成对对比与 CI/离线分层。
tags:
  - 评测
  - 可复现性
  - CI
  - 缓存
  - 结果存储
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:28:04+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:10+08:00
x-wiki-brain-content-hash: sha256:6d1b790c10c2dad4755f28e7ccf0f049c6e877cb5b441a0546fb9201648ff424
sources:
  - id: eval-harness-design
    resource: /raw/49-eval-harness-design.md
    title: 49-eval-harness-design.md
---

# 评测框架落地检查清单：配置、缓存、存储与 CI 分层

本清单把 [评测框架设计：可复现、可扩展与成本](../source/eval-harness-design.md) 中的设计要点转成可逐项勾选的落地动作，设计动机与取舍见 [评测框架设计](../concept/evaluation-harness-design.md)。

# 适用条件

- 团队已经能把「想测什么」写清楚，但还没有把它变成「可重复执行的流水线」，或者现有流水线换机器、换人就跑不出同样的数字[^eval-harness-design]。
- 需要新增模型、新增任务而不改核心代码，并要在有限预算下把该测的都测完[^eval-harness-design]。
- 适用于自建评测流水线的搭建与评审；框架的验收标准是：换一台机器、换一个人，用同一个提交与配置，能得到同样的数字[^eval-harness-design]。
- 环境层面的可复现要求见 [Agent 评测环境可复现性](../concept/agent-evaluation-environment-reproducibility.md)，统计口径见 [评测方差与置信区间](../concept/eval-variance-confidence-intervals.md)。

# 步骤

1. 把一次评测的完整定义抽成一个可版本化文件，而不是散落在脚本里；常见错误是把提示硬编码在脚本里，几周后没人记得当时用的是哪一版[^eval-harness-design]。
2. 在配置里写模型标识与版本，写具体快照，不要写「某系列最新版」[^eval-harness-design]。
3. 在配置里写系统提示与用户模板[^eval-harness-design]。
4. 在配置里写采样参数：温度、top-p、最大输出、是否贪心[^eval-harness-design]。
5. 在配置里写判分器与判分提示[^eval-harness-design]。
6. 在配置里写数据集版本与抽样种子[^eval-harness-design]。
7. 在配置里写并发与重试策略[^eval-harness-design]。
8. 确认配置抽离后的三个收益成立：复现只需一个提交；不同人跑出的差异可归因到配置而不是「环境玄学」；历史结果自带配置快照[^eval-harness-design]。
9. 加请求级缓存，以模型、完整提示、采样参数的哈希为键[^eval-harness-design]。
10. 加判分缓存，同样的输出与 rubric 只判一次[^eval-harness-design]。
11. 加数据集缓存，避免每次重新下载与预处理[^eval-harness-design]。
12. 给并发设上限，并对限流、超时、服务端错误做指数退避重试[^eval-harness-design]。
13. 区分重试安全性：幂等请求可安全重试；带工具调用的 Agent 任务重试可能污染状态，应重建环境[^eval-harness-design]。
14. 加分层筛：先用小样本排除明显不合格的候选，再对入围者跑全量；确定性任务用贪心解码减少采样次数[^eval-harness-design]。
15. 结果不要只存一个总分，要存逐样本记录：样本 ID、输入哈希、模型原始输出、判分结果与理由、耗时、token 用量、配置指纹[^eval-harness-design]。
16. 用逐样本记录支撑归因分析（哪类题退步）、复算（换判分器重判）与审计[^eval-harness-design]。
17. 对比要成对：在同一批样本上比较两个配置，而不是比较两次独立运行的均值[^eval-harness-design]。
18. 维护基线表，每次变更都与基线做配对显著性检验，并在报表中标出回归项[^eval-harness-design]。
19. 存储格式上，逐样本明细优先落成可查询的结构化文件（如 JSONL），汇总报表由明细派生[^eval-harness-design]。
20. 在 CI 里跑冒烟评测：几十到一两百条覆盖关键能力的样本，几分钟内完成，目标是拦住明显回归（输出格式崩了、拒答率飙升、工具调用失败）[^eval-harness-design]。
21. 让 CI 评测稳定（低温度、固定种子）且快（并发加缓存），否则会被开发者绕过[^eval-harness-design]。
22. 离线大评测按天或按版本跑，覆盖完整基准与自建集，允许数小时，产出可对比的报告；它要全（多任务、多语言、长上下文）且贵，适合在发布前与供应商切换时执行[^eval-harness-design]。

# 注意

- 不要把不同版本的判分器结果混在一张表里[^eval-harness-design]。
- 不要用同一次运行的分数据做显著性判断[^eval-harness-design]。
- 缓存键不要漏掉采样参数，否则会拿到旧结果[^eval-harness-design]。
- 并发过高触发限流后，不要把大量失败样本当成「模型不会」[^eval-harness-design]。
- 必须记录失败原因，否则无法区分「模型错」与「管线错」[^eval-harness-design]。
- 只存汇总会让「为什么降了」永远查不清，重跑一次又要花钱[^eval-harness-design]。

[^eval-harness-design]: 49-eval-harness-design.md，评测框架设计：可复现、可扩展与成本（配置即代码、缓存与并发、结果存储与对比、CI 中的小评测与离线大评测、常见误区各节）
