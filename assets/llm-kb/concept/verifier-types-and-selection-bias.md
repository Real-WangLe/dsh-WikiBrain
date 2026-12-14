---
type: Concept
title: 验证器类型与选择偏差
description: 四类验证手段（规则验证、奖励模型、自我验证、多数投票）在可靠性与覆盖面上的差异；验证器判别力不足时采样再多也只是在噪声里挑，验证器系统性偏好长回答或特定格式时 Best-of-N 会放大该偏好。
tags:
  - 对齐
  - 拒绝采样
  - Best-of-N
  - 验证器
  - 选择偏差
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:46:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:47+08:00
x-wiki-brain-content-hash: sha256:f56a1ac89acea00b7a518f4bab07ecea568de256466e4cc355022f5a758f56ef
sources:
  - id: posttrain-rejection-sampling
    resource: /raw/27-posttrain-rejection-sampling.md
    title: 27-posttrain-rejection-sampling.md
---

# 验证器类型与选择偏差

拒绝采样与 Best-of-N 都是「用算力换质量」的手段，工程上比 PPO 简单得多，但代价是采样成本，并且效果上限被验证器的判别能力卡死[^posttrain-rejection-sampling]。本页把四类验证器的能力边界与验证器自身的偏差放在一起看。

# 现象

- **收益递减**：采样数从一增到八通常提升明显，再往上收益迅速变小，而延迟与成本线性增长；因此实际系统常用「小采样数加强验证器」，而不是「大采样数加弱验证器」[^posttrain-rejection-sampling]。
- **判别力不足时采样无效**：验证器的判别力不足时，采样再多也只是在噪声里挑，增加采样数换不来质量[^posttrain-rejection-sampling]。
- **选择偏差被放大**：如果验证器系统性偏好长回答或特定格式，Best-of-N 会放大这一偏好，最终返回的回答比单次采样更啰嗦、更像模板[^posttrain-rejection-sampling]。
- **分布收窄与过度自信**：拒绝采样微调如果只用「通过」的正样本，容易导致分布收窄与过度自信；常见做法是同时保留一部分「接近通过」的样本，或做正负例对比[^posttrain-rejection-sampling]。
- **通过率虚高**：监控通过率随迭代的变化，如果通过率快速接近百分百，说明数据难度不足，应换更难的数据而不是继续加大采样数[^posttrain-rejection-sampling]。

# 可能原因

验证器的可靠性与其覆盖面之间存在结构性取舍，四类手段各有短板[^posttrain-rejection-sampling]：

1. **规则验证器**：答案匹配、单元测试、结构校验，最可靠，但只适用于答案可自动判定的任务[^posttrain-rejection-sampling]。
2. **奖励模型**：能覆盖开放任务，但有偏且可被钻空子[^posttrain-rejection-sampling]；详见 [奖励模型](../concept/reward-model.md)。
3. **自我验证**：让模型检查自己的答案，成本低但可靠性有限[^posttrain-rejection-sampling]；可参见 [LLM-as-a-Judge](../concept/llm-as-a-judge.md)。
4. **多数投票**：对可归一的答案（数值、选项）常常出奇有效，但要求答案可归一[^posttrain-rejection-sampling]。

选择偏差的根源在于打分函数本身：Best-of-N 只是按验证器打分选一条返回，验证器的偏好会被无差别地放大成输出分布的偏好[^posttrain-rejection-sampling]。此外，拒绝采样完全依赖已有策略能采到好样本，对「模型已经会一点」的任务有效，对「完全不会」的任务几乎无效——这一点与 RLVR 的适用边界一致[^posttrain-rejection-sampling]。

与强化学习的关系可以这样理解：拒绝采样是一种「隐式的策略改进」，它不计算梯度，只是把高奖励样本重新加权后做监督学习，缺少显式的优势估计与探索控制[^posttrain-rejection-sampling]。实践中二者常组合：先用拒绝采样快速拉起基线，再用可验证奖励的强化学习做精细优化，或把强化学习训练中的高奖励轨迹回收进监督数据[^posttrain-rejection-sampling]。

# 排查入口

- **先验验证器，再调采样数**：先固定验证器并测它的准确率与偏置，再调采样数[^posttrain-rejection-sampling]。
- **做线上对照实验**：上线前应做线上对照实验，而不是只看验证器分数，否则选择偏差不会被发现[^posttrain-rejection-sampling]。
- **保留采样日志**：训练侧建议保留采样日志（提示、候选回答、分数、是否保留），便于事后分析「为什么好样本被丢掉」[^posttrain-rejection-sampling]。
- **对齐采样参数**：训练与推理的采样参数要一致，否则筛出来的样本与线上分布对不上[^posttrain-rejection-sampling]。
- **核对采样数与延迟预算**：同时看采样数、验证器质量与延迟预算三个量；交互式场景通常只能接受很小的采样数，或改用「先给快答、后台再校验」[^posttrain-rejection-sampling]。

相关页面：

- [拒绝采样与 Best-of-N](../concept/rejection-sampling-and-best-of-n.md)：本页所讨论的采样与筛选框架。
- [奖励模型](../concept/reward-model.md)：作为验证器使用时的偏差与可被钻空子的风险。
- [LLM-as-a-Judge](../concept/llm-as-a-judge.md)：自我验证与模型评分的实现方式。
- [过程奖励与结果奖励](../concept/process-vs-outcome-reward.md)：验证信号落在过程还是结果上的取舍。
- [27-posttrain-rejection-sampling.md](../source/posttrain-rejection-sampling.md)：本页内容的原始资料页。

[^posttrain-rejection-sampling]: 27-posttrain-rejection-sampling.md（拒绝采样与 Best-of-N：推理时对齐），「Best-of-N 与验证器」「成本与收益的权衡」「拒绝采样微调流程」「与强化学习的关系」「实践建议」各节。
