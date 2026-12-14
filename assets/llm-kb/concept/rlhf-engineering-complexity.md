---
type: Concept
title: RLHF 的工程复杂度：四模型驻留与超参敏感
description: 策略、参考策略、奖励模型与价值模型同时驻留是显存大头，价值模型与策略同规模时显存接近翻倍；学习率、KL 系数、批大小与裁剪范围任一不合适就会出现奖励上升而生成质量下降。GRPO 用组内相对优势替代价值模型，把显存代价换成每个提示整组采样的采样成本，组内奖励同质（全对或全错）时优势全为零，因此需要难度过滤。
tags:
  - RLHF
  - PPO
  - GRPO
  - RLVR
  - 显存占用
  - 超参数
  - 工程复杂度
  - DPO
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:43:45+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:48:16+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:45:24+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:15+08:00
  - by: human:reviewer
    at: 2026-12-14T13:58:05+08:00
x-wiki-brain-content-hash: sha256:1b912aa37001d5fa331572deeab123a18f5ac5e23d87b0cbedb921e787a84caa
sources:
  - id: posttrain-rlvr-grpo
    resource: /raw/24-posttrain-rlvr-grpo.md
    title: 24-posttrain-rlvr-grpo.md
  - id: dpo-family
    resource: /raw/23-posttrain-dpo-family.md
    title: 23-posttrain-dpo-family.md
  - id: posttrain-rlhf-ppo
    resource: /raw/22-posttrain-rlhf-ppo.md
    title: 22-posttrain-rlhf-ppo.md
---

# RLHF 的工程复杂度：四模型驻留与超参敏感

## 现象

RLHF 加 PPO 的训练链路里，最直观的工程压力来自显存：策略、参考策略、奖励模型、价值模型四个模型同时驻留，是显存占用的大头，也是各类 RLHF 框架主要优化的对象[^posttrain-rlhf-ppo]。其中价值模型（critic）与策略模型同规模时，显存占用接近翻倍[^posttrain-rlhf-ppo]。

第二类现象出现在训练曲线上：学习率、KL 系数、批大小、裁剪范围任意一个不合适，就会出现奖励上升而生成质量下降——奖励指标好看，实际输出变差[^posttrain-rlhf-ppo]。KL 系数 β 的两个极端同样表现为「训练异常」：β 太小，策略会钻奖励模型的空子；β 太大，策略几乎不动，训练等于白跑[^posttrain-rlhf-ppo]。

第三类是链路本身的复杂度：需要采样引擎、训练引擎、两侧权重同步、变长序列批处理，还要监控 KL、熵、奖励分布、裁剪命中比例等一批指标[^posttrain-rlhf-ppo]。

第四类现象出现在用 GRPO 替代 PPO 之后：显存压力下降，但开销转移到采样上——每个提示要生成整组完整回答，组大小在开源实现里常见 8 到 16，原始 GRPO 论文用的组更大（64），长思维链任务上这一步就是主要开销，按上限估算会严重低估采样预算[^posttrain-rlvr-grpo]。另一个可观察到的异常是组内奖励全部相同（全对或全错）时，归一化后优势全为零，该样本对训练没有贡献，表现为有效样本比例偏低、指标停滞[^posttrain-rlvr-grpo]。

作为对照，DPO 把「先训奖励模型、再用强化学习优化」的两段式流程改写成一个直接的分类式损失：只用一个策略模型和一个冻结的参考模型，在成对偏好数据上训练，不需要奖励模型、不需要在线采样、不需要价值模型，一个训练循环就能跑完，因此把 RLHF 的工程复杂度大幅压低[^dpo-family]。但代价是它本质上是离线方法，对数据分布和超参同样敏感[^dpo-family]。

## 可能原因

- **价值模型规模选择**：critic 与策略同规模直接推高显存；常见做法是共享主干只加一个标量头，或用更小的 critic[^posttrain-rlhf-ppo]。
- **四模型同时驻留**：策略、参考策略、奖励模型、价值模型都要在显存里，这是结构性开销而非调参能消除的[^posttrain-rlhf-ppo]。
- **超参不匹配**：学习率、KL 系数、批大小、裁剪范围四者任一失配，都会导致奖励上升而生成质量下降[^posttrain-rlhf-ppo]。
- **KL 系数失衡**：β 过小放任策略偏离参考策略、放大奖励攻击；β 过大把策略锁死在参考策略附近[^posttrain-rlhf-ppo]。
- **上游分布过窄**：SFT 分布太窄时，KL 约束会把策略锁死在狭窄区域；奖励模型有偏时，PPO 会精准地优化这个偏差[^posttrain-rlhf-ppo]。
- **奖励攻击的结构性问题**：奖励模型只是人类偏好的近似，策略一旦有能力搜索其高分区，就会生成打分很高但人看了不舒服的输出[^posttrain-rlhf-ppo]。
- **换成 DPO 后复杂度并未归零**：DPO 的 β 作用类似 PPO 里的 KL 系数，控制偏离参考模型的强度；β 过小则过度优化、输出退化，过大则几乎不更新，对 β 与学习率同样敏感[^dpo-family]。
- **离线方法的结构性风险**：DPO 的训练信号全部来自固定数据集，策略更新后产生的新分布不会被采样修正，容易出现分布偏移；同时多项分析指出它倾向生成更长的回答，需要显式的长度归一化或长度控制[^dpo-family]。
- **用 GRPO 去掉价值模型**：PPO 需要 critic 估计基线，而 critic 与策略同规模时显存代价很大；GRPO 对同一个提示采样一组若干条回答，用组内奖励的均值与标准差做归一化得到每条回答的相对优势，再用类似 PPO 的裁剪目标更新策略，并保留对参考模型的 KL 惩罚，基线由组内统计量提供，不再需要单独的价值网络[^posttrain-rlvr-grpo]。
- **采样预算被低估**：GRPO 把显存代价换成每个提示整组采样的成本，组大小 8 到 16（论文版 64）意味着单个提示的生成量成倍增长，按上限估算会严重低估开销[^posttrain-rlvr-grpo]。
- **组内奖励同质**：组内全对或全错时归一化后优势全为零，样本对训练无贡献，这正是难度过滤在 RLVR 里重要的原因[^posttrain-rlvr-grpo]。
- **验证器本身有 bug**：判定函数写错时，模型会学会这个 bug 而不是学会解题，属于「奖励函数有 bug」类故障[^posttrain-rlvr-grpo]。
- **奖励投机**：模型可能学会绕过判定而非真正解题，例如猜测答案格式、针对可见用例写死输出、在代码里直接打印期望值[^posttrain-rlvr-grpo]。

## 排查入口

先分清是「显存/吞吐」问题还是「训练曲线」问题。显存侧从价值模型规模与四模型驻留入手，可对照 [RLHF 三个阶段的分工](../concept/rlhf-three-stages.md) 确认每个模型在链路中的角色与是否可裁剪[^posttrain-rlhf-ppo]。若显存是主要瓶颈、且任务答案可由程序判定，则考虑用 [GRPO](../concept/grpo.md) 这条路：它用组内相对比较替代价值模型，把显存开销换成整组采样的成本[^posttrain-rlvr-grpo]。

曲线侧先看 KL 与裁剪命中比例：裁剪范围 ε 常取 0.2 一类的量级，其意义是限制单次更新步长、避免策略崩掉，优势估计则依赖价值模型给出的基线，具体机制见 [PPO 的裁剪与 GAE](../concept/ppo-clipping-and-gae.md)[^posttrain-rlhf-ppo]。若确认是奖励分数虚高而生成质量下降，应按奖励攻击的缓解清单处理（奖励模型集成、长度惩罚、重训奖励模型、人工抽检）[^posttrain-rlhf-ppo]；奖励信号本身的设计与偏差来源见 [奖励模型](../concept/reward-model.md)[^posttrain-rlhf-ppo]。

走 RLVR/GRPO 路线时，排查顺序是先把验证器写对——判定函数本身要有测试用例，再用小规模实验确认奖励与人工判断的相关性；训练时监控组内奖励分布、有效样本比例、平均长度与 KL，一旦长度暴涨而正确率不涨，通常是模型在钻格式或长度的空子，而不是真的变强了[^posttrain-rlvr-grpo]。组内奖励全同导致零梯度时，做难度分层、保留「中等偏难」样本，并用提高采样温度、增大组大小、混入少量提示或由易到难的课程式数据来缓解探索瓶颈[^posttrain-rlvr-grpo]。

如果评估结论是团队没有稳定的强化学习基础设施、且目标能用成对偏好数据直接表达，则不必硬扛这套复杂度，转向 DPO 家族，判断依据见 [RLHF 与 DPO 的选型决策](../procedure/rlhf-vs-dpo-decision.md)[^posttrain-rlhf-ppo]。转向后按 DPO 侧的排查顺序走：先做数据体检（长度分布、优劣评分差、去重、位置平衡），再用小模型跑 β 扫描（常见量级在 0.01 到 0.5 之间），观察训练奖励差与生成质量是否同向，最后用「与参考模型的平均 KL」和「回答长度」做护栏指标——一旦 KL 暴涨而人工评估没变好，基本就是过拟合信号[^dpo-family]。各变体（IPO、KTO、ORPO、SimPO）分别针对过拟合、标注成本、参考模型开销与长度偏置，取舍见 [DPO 及其变体](../concept/dpo-family.md)[^dpo-family]。

原始资料的完整论述见 [RLHF 与 PPO：奖励模型、KL 约束与实现要点](../source/posttrain-rlhf-ppo.md)、[DPO 及其变体：IPO、KTO、ORPO、SimPO](../source/dpo-family.md) 与 [可验证奖励强化学习：RLVR 与 GRPO](../source/posttrain-rlvr-grpo.md)。

[^posttrain-rlhf-ppo]: 22-posttrain-rlhf-ppo.md，《RLHF 与 PPO：奖励模型、KL 约束与实现要点》——「PPO 的目标与实现要点」「KL 惩罚与奖励攻击」「工程复杂度与替代路线」各节。
[^dpo-family]: 23-posttrain-dpo-family.md，《DPO 及其变体：IPO、KTO、ORPO、SimPO》——「DPO 在做什么」「DPO 的局限」「实践建议」各节。
[^posttrain-rlvr-grpo]: 24-posttrain-rlvr-grpo.md，《可验证奖励强化学习：RLVR 与 GRPO》——「GRPO：去掉价值模型」「适用边界与稀疏奖励」「风险」「实践建议」各节。
