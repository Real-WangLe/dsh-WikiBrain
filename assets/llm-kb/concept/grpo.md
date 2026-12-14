---
type: Concept
title: GRPO（分组相对策略优化）：去掉价值模型的组内基线
description: 对同一提示采样一组回答，用组内奖励的均值与标准差归一化得到每条回答的相对优势，再用类似 PPO 的裁剪目标更新策略并保留对参考模型的 KL 惩罚，因而不需要与策略同规模的价值网络；代价是每个提示要生成整组完整回答，组内奖励全同则优势全为零。
tags:
  - 强化学习
  - GRPO
  - RLVR
  - 后训练
  - 优势估计
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:45:24+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:10+08:00
x-wiki-brain-content-hash: sha256:aa320251416095633e29cc00b7e68993f4ffdf3d3bbcd3f4634d0ce19de7c785
sources:
  - id: posttrain-rlvr-grpo
    resource: /raw/24-posttrain-rlvr-grpo.md
    title: 24-posttrain-rlvr-grpo.md
---

# GRPO（分组相对策略优化）：去掉价值模型的组内基线

## 现象

PPO 需要 critic 估计基线，而 critic 与策略同规模时显存代价很大；GRPO 的出现正是为了消掉这个与策略同规模的价值网络[^posttrain-rlvr-grpo]。它的典型使用场景是可验证奖励强化学习（RLVR）：数学题比对最终答案、代码题跑单元测试、工具调用校验参数与返回、格式题用解析器检查，奖励信号客观且可自动大规模生成[^posttrain-rlvr-grpo]。

## 可能原因

- **基线替代机制**：对同一个提示采样一组若干条回答，用组内奖励的均值与标准差做归一化，得到每条回答的相对优势；再用类似 PPO 的裁剪目标更新策略，并保留对参考模型的 KL 惩罚。基线由组内统计量提供，不再需要单独的价值网络[^posttrain-rlvr-grpo]。
- **采样成本是主要代价**：每个提示要生成整组完整回答，组大小在开源实现里常见 8 到 16，原始 GRPO 论文用的组更大（64）；长思维链任务上这一步就是主要开销，按上限估算会严重低估采样预算[^posttrain-rlvr-grpo]。
- **组内奖励无区分度**：如果组内奖励全部相同（全对或全错），归一化后优势全为零，该样本对训练没有贡献——这正是难度过滤在 RLVR 里重要的原因[^posttrain-rlvr-grpo]。
- **成功率两端的梯度消失**：模型在任务上成功率接近零时随机采样拿不到任何正例，成功率接近一时组内又没有区分度，实践中常做难度分层，保留「中等偏难」的样本[^posttrain-rlvr-grpo]。
- **探索不足**：纯贪心采样会让模型反复走同一条错误路径，常见做法是提高采样温度、增大组大小、混入少量提示，或使用由易到难的课程式数据[^posttrain-rlvr-grpo]。

## 排查入口

训练 GRPO 时先看这几个量，再决定改数据还是改超参[^posttrain-rlvr-grpo]：

1. **组内奖励分布**：若大量组的奖励全同（全对或全错），优势全为零、样本无效，应先做难度过滤或补数据[^posttrain-rlvr-grpo]。
2. **有效样本比例**：与组内奖励分布一起监控，反映当前数据对训练的实际贡献[^posttrain-rlvr-grpo]。
3. **平均长度与 KL**：一旦长度暴涨而正确率不涨，通常是模型在钻格式或长度的空子，而不是真的变强了[^posttrain-rlvr-grpo]。
4. **验证器本身**：先把验证器写对，判定函数本身要有测试用例，避免「奖励函数有 bug，模型学会了 bug」；再用小规模实验确认奖励与人工判断的相关性[^posttrain-rlvr-grpo]。
5. **奖励结构**：工程上通常把「格式奖励」和「正确性奖励」分开加权，先让模型学会按格式输出，再追求正确率；奖励最好有部分分（如测试通过率），纯零一信号在长链条任务上很难学[^posttrain-rlvr-grpo]。

相关风险与延伸阅读：奖励投机（猜测答案格式、针对可见用例写死输出、在代码里直接打印期望值，对抗手段包括隐藏测试、多套判定与人工抽检）、难度塌缩、答案泄漏与能力窄化[^posttrain-rlvr-grpo]。算法本身的裁剪目标与优势估计细节见 [PPO 的裁剪目标与 GAE](../concept/ppo-clipping-and-gae.md)；对参考模型的 KL 惩罚及其与奖励投机的关系见 [KL 惩罚与奖励投机](../concept/kl-penalty-and-reward-hacking.md)；为什么省掉 critic 在工程上有意义见 [RLHF 的工程复杂度](../concept/rlhf-engineering-complexity.md)；可验证奖励怎么设计见 [RLVR：可验证奖励](../concept/rlvr-verifiable-rewards.md)；本页依据的原始资料见 [24-posttrain-rlvr-grpo](../source/posttrain-rlvr-grpo.md)。

[^posttrain-rlvr-grpo]: 24-posttrain-rlvr-grpo.md，《可验证奖励强化学习：RLVR 与 GRPO》——「GRPO：去掉价值模型」「适用边界与稀疏奖励」「风险」「实践建议」各节。
