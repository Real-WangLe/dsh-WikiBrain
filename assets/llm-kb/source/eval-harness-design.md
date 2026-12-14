---
type: Source
title: 评测框架设计：可复现、可扩展与成本（资料摘要）
description: 一份讲评测框架如何用配置即代码、三层缓存与并发控制、逐样本结果存储以及 CI 冒烟与离线大评测分层来保证可复现、可扩展与成本可控的资料。
tags:
  - 评测框架
  - 可复现性
  - 缓存与并发
  - CI 评测
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:28:04+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:14+08:00
x-wiki-brain-content-hash: sha256:e7c94936942c82bfda18eeed14d3dcf8f319d635cdd83fd005525b662117e22a
sources:
  - id: eval-harness-design
    resource: /raw/49-eval-harness-design.md
    title: 49-eval-harness-design.md
---

# 评测框架设计：可复现、可扩展与成本（资料摘要）

# 资料信息

- 标题：评测框架设计：可复现、可扩展与成本[^eval-harness-design]
- 版本：原文未给出
- 作者：原文未给出
- 生效日期：原文未给出
- 文件：`/raw/49-eval-harness-design.md`

本资料把评测框架定位为「把『想测什么』变成『可重复执行的流水线』的那层基础设施」，并指出它要解决三个问题：同一份配置能在任何机器上跑出同样结果；新增模型、新增任务不需要改核心代码；在有限预算下把该测的都测完[^eval-harness-design]。

# 覆盖范围

## 讲了什么

- **配置即代码**：一次评测的完整定义应是一个可版本化的文件，包含模型标识与版本（写具体快照，不要写「某系列最新版」）、系统提示与用户模板、采样参数（温度、top-p、最大输出、是否贪心）、判分器与判分提示、数据集版本与抽样种子、并发与重试策略；把这些从代码里抽出来，复现只需一个提交，差异可归因到配置而不是「环境玄学」，历史结果自带配置快照[^eval-harness-design]。这部分内容对应概念页 [评测框架设计](../concept/evaluation-harness-design.md) 与 [Agent 评测环境可复现性](../concept/agent-evaluation-environment-reproducibility.md)。
- **缓存与并发**：成本主要在重复调用，资料给出三层缓存——请求级缓存（以模型、完整提示、采样参数的哈希为键）、判分缓存（同样的输出与 rubric 只判一次）、数据集缓存（避免每次重新下载与预处理）；并发要设上限并做指数退避重试，幂等请求可安全重试，带工具调用的 Agent 任务重试可能污染状态，应重建环境[^eval-harness-design]。
- **分层筛与解码策略**：先用小样本排除明显不合格的候选，再对入围者跑全量；确定性任务用贪心解码减少采样次数[^eval-harness-design]。
- **结果存储与对比**：结果不要只存一个总分，要存逐样本记录（样本 ID、输入哈希、模型原始输出、判分结果与理由、耗时、token 用量、配置指纹），以支持归因分析、复算与审计；对比要成对，即在同一批样本上比较两个配置，而不是比较两次独立运行的均值；建议维护基线表，每次变更都与基线做配对显著性检验，并在报表中标出回归项[^eval-harness-design]。存储格式上，逐样本明细优先落成可查询的结构化文件（如 JSONL），汇总报表由明细派生[^eval-harness-design]。相关概念见 [评测方差与置信区间](../concept/eval-variance-confidence-intervals.md)。
- **CI 小评测与离线大评测两层分工**：CI 里跑冒烟评测——几十到一两百条覆盖关键能力的样本，几分钟内完成，目标是拦住明显回归（输出格式崩了、拒答率飙升、工具调用失败）；离线大评测按天或按版本跑，覆盖完整基准与自建集，允许数小时，产出可对比的报告。CI 评测要稳定（低温度、固定种子）且快（并发加缓存），否则会被开发者绕过；离线评测要全（多任务、多语言、长上下文）且贵，适合在发布前与供应商切换时执行[^eval-harness-design]。
- **常见误区**：把不同版本的判分器结果混在一张表里；用同一次运行的分数据做显著性判断；缓存键漏掉采样参数而拿到旧结果；并发过高触发限流后，大量失败样本被当成「模型不会」；没有记录失败原因，无法区分「模型错」与「管线错」[^eval-harness-design]。
- **验收标准**：换一台机器、换一个人，用同一个提交与配置，能得到同样的数字[^eval-harness-design]。落地步骤见 [评测框架落地检查清单](../procedure/eval-harness-implementation-checklist.md)。

## 没讲什么

- 未给出任何具体框架的安装、命令与代码示例，也未给出各缓存层的实现细节或存储后端选型[^eval-harness-design]。
- 未给出成本预算的具体数值、并发上限的具体取值、重试次数与退避参数的具体数值[^eval-harness-design]。
- 未给出显著性检验的具体方法、样本量估算公式或置信区间的计算方式[^eval-harness-design]。
- 延伸阅读仅列出 HELM、lm-evaluation-harness (EleutherAI)、OpenCompass、SWE-bench 四项名称，未展开比较[^eval-harness-design]。

[^eval-harness-design]: 49-eval-harness-design.md（评测框架设计：可复现、可扩展与成本）
