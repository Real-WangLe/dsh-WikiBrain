---
type: Concept
title: 选型前的任务分解与自建测试集
description: 把业务拆成意图分类、信息抽取、摘要、长文档问答、代码修改、多轮工具调用等原子任务，定义输入分布、输出判据与错误代价，并从真实流量抽五十到两百条样本构成测试集，同时保留端到端组合任务。
tags:
  - 模型选型
  - 评测
  - 任务分解
  - 测试集
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:29:45+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:40+08:00
x-wiki-brain-content-hash: sha256:74eba07e6ce3359bd718356f717a6cfa07f8ad4711fa75bf5e8a715b61f9a414
sources:
  - id: eval-model-selection
    resource: /raw/50-eval-model-selection.md
    title: 50-eval-model-selection.md
---

# 选型前的任务分解与自建测试集

# 现象

选型讨论常常一上来就问「哪个模型好」，结论依赖主观感觉而非可复现的跑分；公开榜单只能给出大致能力区间，决定项目成败的往往是榜单不测的东西[^eval-model-selection]。

更典型的症状出现在后期：单个原子任务都达标，组合起来却失败。真实请求常常一次包含分类、检索、生成三段，这种「单任务达标、端到端失败」是选型后期最常见的问题[^eval-model-selection]。

# 可能原因

- 需求没有被拆成可测的原子任务，因此无法定义输入分布、输出判据与可接受的错误代价[^eval-model-selection]。
- 测试样本不是来自自己的真实流量，跑分跑的是别人的分布，含脏数据与边界的真实样本没有进入测试集[^eval-model-selection]。
- 拆任务时漏掉了组合任务，测试集里没有保留端到端样本[^eval-model-selection]。
- 只按「每百万 token」比价，忽略了不同模型输出长度与重试率不同带来的差异[^eval-model-selection]。

# 排查入口

## 第一步：拆成原子任务

把业务拆成原子任务，例如意图分类、信息抽取、摘要、长文档问答、代码修改、多轮工具调用等[^eval-model-selection]。每个原子任务需要定义三件事[^eval-model-selection]：

1. 输入分布：真实样本，含脏数据与边界。
2. 输出判据：可自动判的用规则或单元测试，其余用 rubric 加人工。
3. 可接受的错误代价。

## 第二步：从真实流量抽测试集

从真实流量里抽五十到两百条构成测试集，并标注好答案。这一步做完，选型就从「感觉」变成了「跑分」，而且跑的是你自己的分布[^eval-model-selection]。

## 第三步：补上端到端组合样本

测试集里要保留一部分端到端样本，用来覆盖「分类 + 检索 + 生成」这类一次请求包含多段处理的组合任务[^eval-model-selection]。

## 后续衔接

任务分解与测试集是选型流程的输入，后续按维度打分与加权决策见[模型选型流程](../procedure/model-selection-workflow.md)与[选型维度](../concept/model-selection-dimensions.md)；公开榜单结果如何映射到这些原子任务，见[榜单能力到业务的映射](../concept/benchmark-to-business-mapping.md)。本页内容整理自[50-eval-model-selection.md](../source/eval-model-selection.md)。

[^eval-model-selection]: 50-eval-model-selection.md，《如何为业务选模型：评测之外的维度》「任务分解：把需求变成可测用例」一节及「成本、延迟、上下文与工具调用」一节。
