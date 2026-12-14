---
type: Source
title: 拒绝采样与 Best-of-N：推理时对齐（资料摘要）
description: 一份讲拒绝采样与 Best-of-N 的资料：同一批「多采样再筛选」思路在微调数据构造与推理时选优两种用法、验证器类型与判别力上限、采样数与成本的递减收益、与强化学习和 RLVR 的适用边界及实践建议。
tags:
  - 拒绝采样
  - Best-of-N
  - 验证器
  - 推理时计算
  - 对齐
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:46:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:45+08:00
x-wiki-brain-content-hash: sha256:27a04227f2a37d58b8d6bd278298743d7c31c4a48ad3166f988a64d4cb7ad297
sources:
  - id: posttrain-rejection-sampling
    resource: /raw/27-posttrain-rejection-sampling.md
    title: 27-posttrain-rejection-sampling.md
---

# 拒绝采样与 Best-of-N：推理时对齐（资料摘要）

# 资料信息

- 原文文件：`/raw/27-posttrain-rejection-sampling.md`[^posttrain-rejection-sampling]
- 标题：拒绝采样与 Best-of-N：推理时对齐[^posttrain-rejection-sampling]
- 作者、版本号、生效日期、发布机构：原文未给出[^posttrain-rejection-sampling]
- 资料性质：概念性综述 + 实践建议，含一份延伸阅读清单（Training Verifiers to Solve Math Word Problems、STaR、Large Language Models Can Self-Improve、Scaling LLM Test-Time Compute Optimally can be More Effective than Scaling Model Parameters、Self-Rewarding Language Models）[^posttrain-rejection-sampling]

# 覆盖范围

## 讲了什么

资料把拒绝采样（rejection sampling）与 Best-of-N 定位为**同一类思路的两种用法**：对同一个问题生成多条候选，用某种验证手段挑出好的，再把好的用于训练（微调）或直接返回（推理）。它们不需要改动强化学习的优化器，工程上比 PPO 简单得多，是「用算力换质量」最直接的手段；代价是采样成本，并且受限于验证器的判别能力[^posttrain-rejection-sampling]。

## 拒绝采样微调流程

典型流程是迭代式的五步[^posttrain-rejection-sampling]：

1. 从当前策略对每个提示采样若干条回答，温度较高以保证多样性；
2. 用验证器筛选：标准答案比对、单元测试、奖励模型打分，或全对全错过滤；
3. 保留通过的样本，可选地做去重、长度过滤、格式规范化；
4. 在筛选后的数据上做监督微调，有时混入原始数据防遗忘；
5. 用新模型回到第一步，形成迭代自我提升。

关键细节：只用「通过」的正样本容易导致分布收窄与过度自信；常见做法是同时保留一部分「接近通过」的样本，或做正负例对比[^posttrain-rejection-sampling]。细化到可执行的检查项见 [拒绝采样微调检查清单](../procedure/rejection-sampling-finetuning-checklist.md)。

## Best-of-N 与验证器

Best-of-N 在推理时对同一输入采样若干条，用打分函数选一条返回。资料区分了四类验证器[^posttrain-rejection-sampling]：

- 规则验证器：答案匹配、单元测试、结构校验，最可靠；
- 奖励模型：覆盖开放任务，但有偏且可被钻空子；
- 自我验证：让模型检查自己的答案，成本低但可靠性有限；
- 多数投票：对可归一的答案（数值、选项）常常出奇有效。

收益呈递减：采样数从一增到八通常提升明显，再往上收益迅速变小，而延迟与成本线性增长；因此实际系统常用「小采样数加强验证器」，而不是「大采样数加弱验证器」[^posttrain-rejection-sampling]。验证器类型的展开与选择偏差的成因见 [验证器类型与选择偏差](../concept/verifier-types-and-selection-bias.md)，共性原理见 [拒绝采样与 Best-of-N](../concept/rejection-sampling-and-best-of-n.md)。

## 成本与收益的权衡

需要同时看三个量[^posttrain-rejection-sampling]：

- 采样数：直接乘推理成本，也乘显存与批处理压力；
- 验证器质量：判别力不足时采样再多也只是在噪声里挑；
- 延迟预算：交互式场景通常只能接受很小的采样数，或改用「先给快答、后台再校验」。

资料特别点出**选择偏差**：如果验证器系统性偏好长回答或特定格式，Best-of-N 会放大这一偏好，最终返回的回答比单次采样更啰嗦、更像模板；上线前应做线上对照实验，而不是只看验证器分数[^posttrain-rejection-sampling]。

## 与强化学习的关系

拒绝采样可看作一种「隐式的策略改进」：不计算梯度，只是把高奖励样本重新加权后做监督学习；这与强化学习目标相近，但缺少显式的优势估计与探索控制[^posttrain-rejection-sampling]。实践中二者常组合：先用拒绝采样快速拉起基线，再用可验证奖励的强化学习做精细优化；或把强化学习训练中的高奖励轨迹回收进监督数据[^posttrain-rejection-sampling]。

适用边界：由于完全依赖已有策略能采到好样本，拒绝采样对「模型已经会一点」的任务有效，对「完全不会」的任务几乎无效——资料指出这一点与 RLVR 的适用边界一致[^posttrain-rejection-sampling]。对照页面：[RLVR：可验证奖励的强化学习](../concept/rlvr-verifiable-rewards.md)。

## 实践建议

资料给出的四条建议[^posttrain-rejection-sampling]：

- 先固定验证器并测它的准确率与偏置，再调采样数；
- 训练侧保留采样日志（提示、候选回答、分数、是否保留），便于事后分析「为什么好样本被丢掉」；
- 监控通过率随迭代的变化：如果通过率快速接近百分百，说明数据难度不足，应换更难的数据而不是继续加大采样数；
- 训练与推理的采样参数要一致，否则筛出来的样本与线上分布对不上。

## 没讲什么

资料未给出任何具体模型、数据集或实验数值（除「采样数从一增到八」这一经验区间外），也没有给出验证器准确率阈值、采样温度取值、成本单价等可量化参数；这些均属原文未给出[^posttrain-rejection-sampling]。它也没有展开 PPO 等优化器内部机制与 RLVR 的算法细节，只做定位性比较。

[^posttrain-rejection-sampling]: 27-posttrain-rejection-sampling.md（/raw/27-posttrain-rejection-sampling.md），全文各节
