---
type: Procedure
title: 拒绝采样微调与 Best-of-N 落地检查清单
description: 先固定验证器并测其准确率与偏置、再调采样数；保留包含提示、候选、分数与是否保留的采样日志；监控通过率随迭代的变化以判断数据难度；保持训练与推理采样参数一致的检查清单。
tags:
  - 拒绝采样
  - Best-of-N
  - 后训练
  - 检查清单
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:46:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:44+08:00
x-wiki-brain-content-hash: sha256:3637e9ca863dcf9c930393e42a9fb7453c97eed328e51826647c6e66aa80e337
sources:
  - id: posttrain-rejection-sampling
    resource: /raw/27-posttrain-rejection-sampling.md
    title: 27-posttrain-rejection-sampling.md
---

# 拒绝采样微调与 Best-of-N 落地检查清单

本清单把[拒绝采样与 Best-of-N](../concept/rejection-sampling-and-best-of-n.md) 的通用流程拆成可逐项核对的落地动作，适用于用采样加筛选来造监督数据、或在推理时选优返回的场景[^posttrain-rejection-sampling]。

# 适用条件

- 任务上模型「已经会一点」：拒绝采样完全依赖已有策略能采到好样本，对「完全不会」的任务几乎无效，这一点与可验证奖励强化学习的适用边界一致[^posttrain-rejection-sampling]。
- 存在可用的验证手段：规则验证器（答案匹配、单元测试、结构校验）、奖励模型、自我验证或多数投票之一[^posttrain-rejection-sampling]。
- 能接受采样带来的成本与延迟：采样数直接乘推理成本，也乘显存与批处理压力；交互式场景通常只能接受很小的采样数，或改用「先给快答、后台再校验」[^posttrain-rejection-sampling]。
- 想用比 PPO 更简单的路径拉起基线：这类方法不改动强化学习优化器，工程上比 PPO 简单得多[^posttrain-rejection-sampling]。

# 步骤

1. 先固定验证器，测出它的准确率与偏置，再动采样数——顺序不要颠倒[^posttrain-rejection-sampling]。
2. 对每个提示从当前策略采样若干条回答，温度调高以保证多样性[^posttrain-rejection-sampling]。
3. 用验证器筛选候选：标准答案比对、单元测试、奖励模型打分，或全对全错过滤[^posttrain-rejection-sampling]。
4. 保留「通过」的样本，并可选地做去重、长度过滤、格式规范化[^posttrain-rejection-sampling]。
5. 同时保留一部分「接近通过」的样本，或构造正负例对比，避免只用正样本导致分布收窄与过度自信[^posttrain-rejection-sampling]。
6. 在筛选后的数据上做监督微调，必要时混入原始数据防遗忘[^posttrain-rejection-sampling]。
7. 用新模型回到第 2 步重新采样，形成迭代自我提升[^posttrain-rejection-sampling]。
8. 推理侧用 Best-of-N 时优先选「小采样数 + 强验证器」，而不是「大采样数 + 弱验证器」：采样数从 1 增到 8 通常提升明显，再往上收益迅速变小，而延迟与成本线性增长[^posttrain-rejection-sampling]。
9. 按任务形态选验证器：规则验证器最可靠；奖励模型覆盖开放任务但有偏且可被钻空子；自我验证成本低但可靠性有限；多数投票对可归一的答案（数值、选项）常常有效——详见[验证器类型与选择偏差](../concept/verifier-types-and-selection-bias.md)[^posttrain-rejection-sampling]。
10. 保留采样日志：提示、候选回答、分数、是否保留，便于事后分析「为什么好样本被丢掉」[^posttrain-rejection-sampling]。
11. 监控通过率随迭代的变化：若通过率快速接近百分百，说明数据难度不足，应换更难的数据而不是继续加大采样数[^posttrain-rejection-sampling]。
12. 核对训练与推理的采样参数是否一致，否则筛出来的样本与线上分布对不上[^posttrain-rejection-sampling]。
13. 上线前做线上对照实验，而不是只看验证器分数，以防验证器的系统性偏好被 Best-of-N 放大[^posttrain-rejection-sampling]。
14. 微调环节的其余细节按 [SFT 训练检查清单](../procedure/sft-training-checklist.md) 逐项核对；若要接强化学习做精细优化，接 [RLVR/GRPO 实现检查清单](../procedure/rlvr-grpo-implementation-checklist.md)[^posttrain-rejection-sampling]。

# 注意

- 验证器判别力不足时，采样再多也只是在噪声里挑，加采样数不是第一手段[^posttrain-rejection-sampling]。
- 选择偏差会被放大：若验证器系统性偏好长回答或特定格式，Best-of-N 返回的回答会比单次采样更啰嗦、更像模板[^posttrain-rejection-sampling]。
- 三种用量要一起看：采样数、验证器质量、延迟预算，任何一项单独优化都可能失衡[^posttrain-rejection-sampling]。
- 与强化学习常组合使用：先用拒绝采样快速拉起基线，再用可验证奖励的强化学习做精细优化；也可把强化学习中的高奖励轨迹回收进监督数据[^posttrain-rejection-sampling]。
- 本页流程的原始出处与延伸阅读见[原始资料页](../source/posttrain-rejection-sampling.md)[^posttrain-rejection-sampling]。

[^posttrain-rejection-sampling]: 27-posttrain-rejection-sampling.md
