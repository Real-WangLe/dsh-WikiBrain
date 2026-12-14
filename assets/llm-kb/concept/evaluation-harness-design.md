---
type: Concept
title: 评测框架设计：配置即代码、缓存与结果存储
description: 把一次评测定义成可版本化配置，并用请求级/判分/数据集三层缓存、并发退避、逐样本明细存储与 CI/离线分层来保证结果可复现、可归因与成本可控。
tags:
  - 评测
  - 评测框架
  - 可复现性
  - 缓存
  - 结果存储
  - CI
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:28:04+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:55+08:00
x-wiki-brain-content-hash: sha256:ab1bfcba79ae66481c4dd512fd6725292f7909d1bedb1c3196f8364f83749c69
sources:
  - id: eval-harness-design
    resource: /raw/49-eval-harness-design.md
    title: 49-eval-harness-design.md
---

# 评测框架设计：配置即代码、缓存与结果存储

评测框架是把「想测什么」变成「可重复执行的流水线」的那层基础设施，它要同时解决三件事：同一份配置在任何机器上跑出同样结果、新增模型与任务不改核心代码、在有限预算下把该测的都测完[^eval-harness-design]。

# 现象

框架设计不到位时，团队会看到下面这些典型症状：

- 换一台机器、换一个人跑同一套评测，数字对不上，差异无法归因到任何具体改动，只能归因于「环境玄学」[^eval-harness-design]。
- 提示被硬编码在脚本里，几周后没人记得当时用的是哪一版提示[^eval-harness-design]。
- 报表里只有一个总分，指标下降后「为什么降了」永远查不清，重跑一次又要花钱[^eval-harness-design]。
- 不同版本的判分器结果被混在同一张表里比较；或用同一次运行的分数据做显著性判断[^eval-harness-design]。
- 并发过高触发限流后，大量失败样本被当成「模型不会」，而失败原因没有记录，无法区分「模型错」与「管线错」[^eval-harness-design]。
- 缓存键漏掉采样参数，于是拿到旧结果[^eval-harness-design]。

# 可能原因

## 配置没有从代码里抽出来

一次评测的完整定义应当是一个可版本化的文件，至少包含：模型标识与版本（写具体快照，不要写「某系列最新版」）、系统提示与用户模板、采样参数（温度、top-p、最大输出、是否贪心）、判分器与判分提示、数据集版本与抽样种子、并发与重试策略[^eval-harness-design]。抽出来的收益是：复现只需一个提交；不同人跑出的差异可归因到配置；历史结果自带配置快照[^eval-harness-design]。

## 重复调用没有被缓存

成本主要来自重复调用，原文给出三层缓存：请求级缓存（以模型、完整提示、采样参数的哈希为键）、判分缓存（同样的输出与 rubric 只判一次）、数据集缓存（避免每次重新下载与预处理）[^eval-harness-design]。

## 并发与重试策略缺失

并发要设上限并做退避重试：限流、超时、服务端错误都需要指数退避；幂等请求可安全重试，而带工具调用的 Agent 任务重试可能污染状态，应重建环境[^eval-harness-design]。进一步的控制是分层筛：先用小样本排除明显不合格的候选，再对入围者跑全量；确定性任务用贪心解码减少采样次数[^eval-harness-design]。

## 结果只存了汇总

结果不要只存一个总分，要存逐样本记录：样本 ID、输入哈希、模型原始输出、判分结果与理由、耗时、token 用量、配置指纹；这样才能做归因分析（哪类题退步）、复算（换判分器重判）与审计[^eval-harness-design]。对比要成对：在同一批样本上比较两个配置，而不是比较两次独立运行的均值；建议维护基线表，每次变更都与基线做配对显著性检验，并在报表中标出回归项[^eval-harness-design]。存储格式上，逐样本明细优先落成可查询的结构化文件（如 JSONL），汇总报表由明细派生[^eval-harness-design]。

## CI 与离线评测没有分层

两层分工：CI 里跑冒烟评测——几十到一两百条覆盖关键能力的样本，几分钟内完成，目标是拦住明显回归（输出格式崩了、拒答率飙升、工具调用失败）；离线大评测按天或按版本跑，覆盖完整基准与自建集，允许数小时，产出可对比的报告[^eval-harness-design]。CI 评测要稳定（低温度、固定种子）且快（并发加缓存），否则会被开发者绕过；离线评测要全（多任务、多语言、长上下文）且贵，适合在发布前与供应商切换时执行[^eval-harness-design]。

# 排查入口

按「配置 → 缓存 → 并发 → 存储 → 分层」的顺序自查，框架的验收标准很简单：换一台机器、换一个人，用同一个提交与配置，能得到同样的数字[^eval-harness-design]。

- 原始资料摘要：[评测框架设计：可复现、可扩展与成本](../source/eval-harness-design.md)
- 环境侧的可复现问题：[Agent 评测环境可复现性](../concept/agent-evaluation-environment-reproducibility.md)
- 数字波动与显著性判断：[评测方差与置信区间](../concept/eval-variance-confidence-intervals.md)
- 落地动作清单：[评测框架实现检查清单](../procedure/eval-harness-implementation-checklist.md)

[^eval-harness-design]: 49-eval-harness-design.md（评测框架设计：可复现、可扩展与成本）
