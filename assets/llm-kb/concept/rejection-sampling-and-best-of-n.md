---
type: Concept
title: 拒绝采样与 Best-of-N：迭代筛选与推理时选优
description: 对同一提示采样多条候选再用验证器筛选：用于构造微调数据时形成采样—筛选—SFT—回到起点的迭代自我提升循环，用于推理时则直接返回打分最高的一条；收益随采样数递减，且只对「模型已经会一点」的任务有效。
tags:
  - 对齐
  - 拒绝采样
  - Best-of-N
  - 验证器
  - 后训练
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:46:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:55+08:00
x-wiki-brain-content-hash: sha256:ad90e724df73c6be95eab4a03b2d630e2d1d433fb54a363a766523b5609b6e27
sources:
  - id: posttrain-rejection-sampling
    resource: /raw/27-posttrain-rejection-sampling.md
    title: 27-posttrain-rejection-sampling.md
---

# 拒绝采样与 Best-of-N：迭代筛选与推理时选优

## 现象

拒绝采样与 Best-of-N 是同一类思路的两种用法：让模型对同一个问题生成多条候选，用某种验证手段挑出好的，好的样本要么用于训练（微调），要么直接返回（推理）[^posttrain-rejection-sampling]。它们不改动强化学习的优化器，工程上比 PPO 简单得多，是「用算力换质量」最直接的手段，但同时也要付出采样成本，并受限于验证器的判别能力[^posttrain-rejection-sampling]。

训练侧的典型形态是迭代式的自我提升循环：从当前策略采样、用验证器筛选、在筛选后的数据上做监督微调、再用新模型回到第一步[^posttrain-rejection-sampling]。这条链路与 [监督微调（SFT）](../concept/supervised-fine-tuning.md) 直接衔接。

推理侧的形态是 Best-of-N：对同一输入采样若干条，用打分函数选一条返回[^posttrain-rejection-sampling]。

## 可能原因

### 数据构造侧

拒绝采样微调的流程为：①从当前策略对每个提示采样若干条回答，温度较高以保证多样性；②用验证器筛选（标准答案比对、单元测试、奖励模型打分，或全对全错过滤）；③保留通过的样本，可选地做去重、长度过滤、格式规范化；④在筛选后的数据上做监督微调，有时混入原始数据防遗忘；⑤用新模型回到第一步[^posttrain-rejection-sampling]。

关键细节是：只用「通过」的正样本容易导致分布收窄与过度自信；常见做法是同时保留一部分「接近通过」的样本，或做正负例对比[^posttrain-rejection-sampling]。前一种风险与 [模型崩溃](../concept/model-collapse.md) 的机制相关。

### 选优侧

Best-of-N 可用的验证器分四类：规则验证器（答案匹配、单元测试、结构校验，最可靠）、奖励模型（覆盖开放任务，但有偏且可被钻空子）、自我验证（让模型检查自己的答案，成本低但可靠性有限）、多数投票（对可归一的答案，如数值、选项，常常出奇有效）[^posttrain-rejection-sampling]。各类型的取舍与偏差来源见 [验证器类型与选择偏差](../concept/verifier-types-and-selection-bias.md) 与 [奖励模型](../concept/reward-model.md)。

收益呈递减：采样数从一增到八通常提升明显，再往上收益迅速变小，而延迟与成本线性增长；因此实际系统常用「小采样数加强验证器」，而不是「大采样数加弱验证器」[^posttrain-rejection-sampling]。

需要同时看三个量：采样数（直接乘推理成本，也乘显存与批处理压力）、验证器质量（判别力不足时采样再多也只是在噪声里挑）、延迟预算（交互式场景通常只能接受很小的采样数，或改用「先给快答、后台再校验」）[^posttrain-rejection-sampling]。

### 偏差被放大的机制

一个常被忽略的点是选择偏差：如果验证器系统性偏好长回答或特定格式，Best-of-N 会放大这一偏好，最终返回的回答比单次采样更啰嗦、更像模板；上线前应做线上对照实验，而不是只看验证器分数[^posttrain-rejection-sampling]。

### 与强化学习的关系

拒绝采样可以看作一种「隐式的策略改进」：它不计算梯度，只是把高奖励样本重新加权后做监督学习；这与强化学习的目标相近，但缺少显式的优势估计与探索控制[^posttrain-rejection-sampling]。实践中二者常组合：先用拒绝采样快速拉起基线，再用可验证奖励的强化学习做精细优化，或把强化学习训练中的高奖励轨迹回收进监督数据[^posttrain-rejection-sampling]。相关页面：[RLVR：可验证奖励强化学习](../concept/rlvr-verifiable-rewards.md)。

## 排查入口

拒绝采样完全依赖已有策略能采到好样本，因此它对「模型已经会一点」的任务有效，对「完全不会」的任务几乎无效——这一点与 RLVR 的适用边界一致[^posttrain-rejection-sampling]。判断方法就是看采样阶段能否出现通过样本。

实施顺序上，先固定验证器并测它的准确率与偏置，再调采样数[^posttrain-rejection-sampling]。逐项核对可用 [拒绝采样微调检查清单](../procedure/rejection-sampling-finetuning-checklist.md)。

运行期建议：训练侧保留采样日志（提示、候选回答、分数、是否保留），便于事后分析「为什么好样本被丢掉」；同时监控通过率随迭代的变化，如果通过率快速接近百分百，说明数据难度不足，应换更难的数据而不是继续加大采样数；注意训练与推理的采样参数要一致，否则筛出来的样本与线上分布对不上[^posttrain-rejection-sampling]。

本页内容整理自 [27-posttrain-rejection-sampling.md](../source/posttrain-rejection-sampling.md)。

[^posttrain-rejection-sampling]: 27-posttrain-rejection-sampling.md，「拒绝采样与 Best-of-N：推理时对齐」全文（拒绝采样微调流程 / Best-of-N 与验证器 / 成本与收益的权衡 / 与强化学习的关系 / 实践建议）
