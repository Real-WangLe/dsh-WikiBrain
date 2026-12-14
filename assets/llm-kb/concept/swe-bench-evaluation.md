---
type: Concept
title: SWE-bench 类评测：任务构造、判定与污染争议
description: SWE-bench 从真实仓库 issue 与合并 PR 构造任务、用仓库原有测试按 fail-to-pass 与 pass-to-pass 判定；要点在环境容器化、只看测试不看补丁风格、难度分桶与成本口径，核心争议是训练数据可能包含修复代码导致的污染与分数虚高。
tags:
  - 评测
  - SWE-bench
  - 软件工程Agent
  - 基准污染
  - 可复现性
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:43:46+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:31+08:00
x-wiki-brain-content-hash: sha256:10b627431b530408683898e3a31b50ff235d7a3d22705828529723875e3b5bb2
sources:
  - id: agent-swe
    resource: /raw/58-agent-swe.md
    title: 58-agent-swe.md
---

# SWE-bench 类评测：任务构造、判定与污染争议

## 现象

SWE-bench 类评测从真实开源仓库的 issue 与合并 PR 构造任务：给模型一个 issue 和仓库快照，要求生成补丁，用仓库原有测试判定通过与否，通常分 fail-to-pass 与 pass-to-pass 两组[^agent-swe]。它是软件工程 Agent 最容易被量化检验的方向，因为有测试作为客观判据[^agent-swe]。

设置上有四个可观察的特征：

- **环境**：每个任务有独立的依赖与版本，环境不一致会直接导致假失败，容器化快照基本是标配[^agent-swe]。
- **判定**：只看测试结果，不看补丁风格，因此「能过测试的怪补丁」也会得分[^agent-swe]。
- **难度分布**：不同仓库、不同改动规模差异很大，看总体分数要配合分桶[^agent-swe]。
- **成本**：单任务可能几十次模型调用与多次容器构建，分数要连同成本一起看[^agent-swe]。

## 可能原因

**污染是这类评测的核心争议**：任务来自公开仓库的已合并 PR，训练数据很可能包含修复代码，表现为模型「一开始就知道答案」，分数虚高[^agent-swe]。

原文给出的常见应对包括：使用发布时间晚于模型训练截止的样本；人工复核筛出可解且未泄漏的子集（如 SWE-bench Verified 的做法）；检查模型能否解释修改理由而不是仅复现 diff。即便做了这些，也无法完全排除记忆效应，因此跨基准、跨时间点的对比要谨慎[^agent-swe]。

另一类分数失真的来源在判定口径本身：**测试通过不等于修对了**，可能只是绕过了断言、放宽了期望，或者让测试变成空跑，因此要检查测试文件本身是否被改动[^agent-swe]。

## 排查入口

看到 SWE-bench 类分数时，按下面几条依次核对：

1. **环境是否固定**：评测时要固定环境镜像与测试命令，否则分数没有可比性[^agent-swe]。环境不一致导致的假失败见 [评测环境可复现性](../concept/agent-evaluation-environment-reproducibility.md)。
2. **指标口径是否完整**：分数是否连同成本、难度分桶一起给出，而不是只报一个总体通过率[^agent-swe]。口径定义见 [Agent 评测指标](../concept/agent-evaluation-metrics.md)。
3. **是否做过去污染**：样本发布时间、人工复核子集、模型能否解释修改理由[^agent-swe]。方法见 [基准污染与去污染](../concept/benchmark-decontamination.md)。
4. **是否检查了测试文件改动**：确认没有绕过断言或让测试空跑[^agent-swe]。
5. **基准本身的边界**：这类评测只覆盖「跑过测试」这一最低门槛，真实仓库里还有风格、兼容性、文档与评审意见[^agent-swe]。整体局限见 [Agent 基准评测的局限](../concept/agent-benchmark-limitations.md)。
6. **设计层面的自查**：见 [Agent 评测设计检查清单](../procedure/agent-eval-design-checklist.md)。

任务构造与仓库理解的原始描述见 [软件工程 Agent：仓库级任务与 SWE-bench](../source/agent-swe.md)。

[^agent-swe]: 58-agent-swe.md，《软件工程 Agent：仓库级任务与 SWE-bench》「SWE-bench 类评测」「补丁生成与验证」「实践建议」各节。
