---
type: Concept
title: RLHF 三阶段分工：SFT、奖励模型与 PPO
description: RLHF 把「人更喜欢哪个回答」的相对判断转成标量奖励：SFT 给出初始策略与参考分布，奖励模型用成对偏好数据学打分，PPO 在奖励信号下更新策略并用 KL 惩罚拉住。
tags:
  - RLHF
  - PPO
  - 奖励模型
  - 偏好对齐
  - 后训练
  - DPO
  - 奖励攻击
  - 校准
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:43:45+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:48:16+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:28:39+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:15+08:00
  - by: human:reviewer
    at: 2026-12-14T13:58:06+08:00
x-wiki-brain-content-hash: sha256:bddbe468d2307c2fa11ee733d38fe2ae69c1ed1c3a6e99d232706898d5446827
sources:
  - id: posttrain-rm
    resource: /raw/25-posttrain-reward-model.md
    title: 25-posttrain-reward-model.md
  - id: dpo-family
    resource: /raw/23-posttrain-dpo-family.md
    title: 23-posttrain-dpo-family.md
  - id: posttrain-rlhf-ppo
    resource: /raw/22-posttrain-rlhf-ppo.md
    title: 22-posttrain-rlhf-ppo.md
---

# RLHF 三阶段分工：SFT、奖励模型与 PPO

## 现象

「有用、无害、语气得体」这类目标很难写成标准答案，却很容易比较两个回答的优劣。基于人类反馈的强化学习（Reinforcement Learning from Human Feedback, RLHF）正是把这种「比较」转成可优化的标量奖励，再用强化学习更新策略的一套工程方法[^posttrain-rlhf-ppo]。

经典实现分三个阶段[^posttrain-rlhf-ppo]：

1. **SFT 打底**：给出初始策略，同时定义了「合理的输出分布」；后续所有 KL 约束都是相对这个分布计算的，因此 SFT 质量直接决定强化学习的上限与稳定性[^posttrain-rlhf-ppo]。详见 [监督微调（SFT）](../concept/supervised-fine-tuning.md)。
2. **奖励模型（Reward Model, RM）**：输入一个提示与一个回答，输出标量分数；训练数据是同一提示下的成对比较（A 好于 B），目标是让更优回答得分更高[^posttrain-rlhf-ppo]。
3. **PPO 微调**：按奖励模型的打分更新策略，同时用 KL 惩罚拉住策略不要跑太远[^posttrain-rlhf-ppo]。

**奖励模型不只是 PPO 的零件。** 奖励模型把「回答有多好」压缩成一个标量分数，除了给强化学习提供奖励，也常被单独用于 Best-of-N 重排、数据过滤与质量评估[^posttrain-rm]。它解决的是「人类偏好难以写成规则」的问题：与其定义什么是好回答，不如让人比较两个回答，再从大量比较中拟合出一个可打分的函数[^posttrain-rm]。展开见 [奖励模型](../concept/reward-model.md)。

**与 DPO 的分工对照。** 直接偏好优化（Direct Preference Optimization, DPO）把「先训奖励模型、再用强化学习优化」的两段式流程，改写成一个直接的分类式损失：只用一个策略模型和一个冻结的参考模型，在成对偏好数据上训练[^dpo-family]。因此 DPO 不需要奖励模型、不需要在线采样、不需要价值模型，一个训练循环就能跑完；代价是失去在线探索能力，只能从固定数据集里学[^dpo-family]。DPO 的隐式奖励是 β 乘以策略与参考模型对数概率之比的对数，β 的作用类似 PPO 里的 KL 系数[^dpo-family]。展开见 [DPO 及其变体：IPO、KTO、ORPO、SimPO](../concept/dpo-family.md)。

## 可能原因

三者的耦合很紧，任一环出问题都会以「奖励涨了但输出变差」的形式暴露出来：奖励模型有偏，PPO 就会精准地优化这个偏差；SFT 分布太窄，KL 约束会把策略锁死在狭窄区域[^posttrain-rlhf-ppo]。

**偏好数据的采集要点。** 标准采集方式是给标注者同一提示下的两个回答，让其选出更好的一个，或判定「差不多」[^posttrain-rm]。设计要点包括：成对而非绝对打分，因为人对相对优劣的判断比五分制打分稳定得多；允许平局，强制二选一会把标注噪声变成训练信号；多人标注并用标注者间一致率、与专家复标的吻合度衡量数据质量，一致率低的题目应剔除或重写；覆盖难负例（两个都不好、两个都好、只差一点），这些边界样本比「明显好对比明显差」更有信息量；随机化左右顺序，或在统计时做校正，防位置偏置[^posttrain-rm]。

**训练目标与校准。** 主流做法基于 Bradley-Terry 模型：回答 i 优于回答 j 的概率是两个分数之差的 sigmoid，训练目标是对「更优者胜出」这一标签做二元交叉熵，等价于让更优回答得分更高的负对数似然；实现上通常把语言模型最后一层的表示接一个标量头，用这套成对损失训练[^posttrain-rm]。只有少数直接拟合人工绝对评分的实现才用回归目标；也有用生成式判定（直接输出选 A 还是选 B）的做法，省掉标量头但更难校准[^posttrain-rm]。纯成对损失只约束分数差、不约束绝对尺度，因此分数的绝对值本身没有意义；若要用于阈值判断（如「低于某个分数就转人工」），需要额外做校准[^posttrain-rm]。

**PPO 的目标与实现要点。** PPO 的核心是「重要性采样比 + 裁剪」：令比值 r 为新策略下该回答的概率除以旧策略下的概率，目标为 r·A 与裁剪后 r·A 的较小值的期望，裁剪范围 ε 常取 0.2 一类的量级；裁剪的意义是限制单次更新的步长，避免策略崩掉[^posttrain-rlhf-ppo]。优势 A 通常用广义优势估计（Generalized Advantage Estimation, GAE）计算，需要价值模型（critic）估计每个位置的基线；语言模型场景下奖励往往只在序列末尾给一次，于是要把「末端奖励 + 逐步 KL 惩罚」沿时间累加成回报，再反推优势[^posttrain-rlhf-ppo]。裁剪与 GAE 的细节见 [PPO 的裁剪与广义优势估计（GAE）](../concept/ppo-clipping-and-gae.md)。

**KL 惩罚的双向失效。** KL 项把策略约束在参考策略（通常是 SFT 模型）附近，形式上是在每个词上减去 β 乘以策略与参考策略对数概率之比的对数。β 太小，策略会钻奖励模型的空子；β 太大，策略几乎不动，训练等于白跑[^posttrain-rlhf-ppo]。

**奖励攻击是结构性问题。** 奖励攻击（reward hacking）指策略找到让奖励模型打高分、但人类并不更满意的输出；它有几层原因：奖励模型是偏好的低维投影，必然丢失信息；偏好数据只覆盖有限分布，策略走出该分布后模型的外推不可靠；而优化压力会主动搜索模型的盲区[^posttrain-rm]。经验规律是：随着对奖励模型的优化强度增加，代理奖励持续上升，而真实质量先升后降[^posttrain-rm]。常见缓解手段包括奖励模型集成（多模型取平均或取最小值）、加长度惩罚与重复惩罚、用 KL 约束限制策略偏离、定期用新分布的数据重训奖励模型、保留一部分预算做人工评估作为真实信号的锚点[^posttrain-rm]。成因、过度优化曲线与缓解清单的完整展开见 [KL 惩罚与奖励攻击](../concept/kl-penalty-and-reward-hacking.md)[^posttrain-rlhf-ppo]。

**长度偏置与多目标。** 更长的回答常被打高分，因为标注者也倾向认为「更详细就是更好」；可用长度归一化、在数据中配对长度，或把长度作为特征显式建模[^posttrain-rm]。有用性、无害性、格式合规往往互相冲突，做法是多头模型分别打分再加权，或把目标作为输入的条件打分，避免单一标量把冲突目标压平[^posttrain-rm]。

**工程复杂度。** 价值模型与策略模型同规模时显存占用接近翻倍，常见做法是共享主干只加一个标量头，或用更小的 critic；策略、参考策略、奖励模型、价值模型四个模型同时驻留是显存的大头，也是各类 RLHF 框架主要优化的对象[^posttrain-rlhf-ppo]。此外超参敏感：学习率、KL 系数、批大小、裁剪范围任意一个不合适，就会出现奖励上升而生成质量下降[^posttrain-rlhf-ppo]。

**DPO 侧的对应风险。** 去掉奖励模型与在线采样后，问题转移到数据与超参上：离线训练信号全部来自固定数据集，策略更新后的新分布不会被采样修正，容易出现分布偏移；多项分析指出 DPO 倾向生成更长的回答；对 β 与学习率敏感，β 过小则过度优化、输出退化，过大则几乎不更新；并且缺少可复用的奖励模型，无法单独拿来做 Best-of-N 打分或数据过滤[^dpo-family]。

## 排查入口

- **先验证奖励模型本身**：在留出偏好集上看准确率，再人工复评一批高分输出，检查是否存在系统性讨好；如果准确率只比随机猜略高，就不要指望用它做强化学习，此时更该回头改偏好定义与标注指南，而不是换算法（原文未给出具体准确率阈值）[^posttrain-rm]。
- **分数漂移**：训练与使用应保持同一套提示模板与截断长度，否则分数偏移会被误读成模型变差[^posttrain-rm]。
- **要用分数做阈值判断**：先做校准，可用保序回归或分位数映射把原始分数转到概率尺度，再用留出集验证[^posttrain-rm]。
- **奖励上升但生成质量下降**：优先核对学习率、KL 系数 β、批大小与裁剪范围 ε 这四类超参，原文未给出具体推荐取值[^posttrain-rlhf-ppo]。
- **显存吃紧**：检查是否让价值模型与策略模型同规模驻留，考虑共享主干加标量头或换更小的 critic[^posttrain-rlhf-ppo]。
- **输出「打分高但人看着不舒服」**：按奖励攻击处理，走 [KL 惩罚与奖励攻击](../concept/kl-penalty-and-reward-hacking.md) 的缓解清单[^posttrain-rm]。
- **要不要上 PPO**：如果目标能用成对偏好数据直接表达，且团队没有稳定的强化学习基础设施，[DPO 及其变体：IPO、KTO、ORPO、SimPO](../concept/dpo-family.md) 通常是更划算的起点；如果需要在可验证奖励（答案对错、单元测试通过）上做长链条推理优化，或需要在线采样与探索，PPO 与 GRPO 这类在线方法才有不可替代的价值[^posttrain-rlhf-ppo]。
- **决定走 DPO 路线**：先做数据体检（长度分布、优劣评分差、去重、位置平衡），再用小模型做 β 扫描，常见量级在 0.01 到 0.5 之间，观察训练奖励差与生成质量是否同向；最后用「与参考模型的平均 KL」和「回答长度」做护栏指标，一旦 KL 暴涨而人工评估没变好，基本就是过拟合信号[^dpo-family]。
- **原始资料**：本页 RLHF/PPO 结论出自 [22-posttrain-rlhf-ppo.md](../source/posttrain-rlhf-ppo.md)[^posttrain-rlhf-ppo]；奖励模型的数据、目标、校准与奖励攻击部分出自 [25-posttrain-reward-model.md](../source/posttrain-reward-model.md)[^posttrain-rm]；DPO 对照部分出自 [23-posttrain-dpo-family.md](../source/dpo-family.md)[^dpo-family]。

[^posttrain-rm]: 25-posttrain-reward-model.md，《奖励模型：偏好数据、校准与奖励攻击》
[^posttrain-rlhf-ppo]: 22-posttrain-rlhf-ppo.md，《RLHF 与 PPO：奖励模型、KL 约束与实现要点》
[^dpo-family]: 23-posttrain-dpo-family.md，《DPO 及其变体：IPO、KTO、ORPO、SimPO》
