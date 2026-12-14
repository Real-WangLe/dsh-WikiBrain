---
type: Concept
title: 奖励模型：偏好数据、Bradley-Terry 与校准
description: 把回答质量压缩成标量分数的模型：成对偏好数据、Bradley-Terry 排序损失、校准与长度偏置，以及奖励攻击的成因与缓解；并区分结果奖励（ORM）与过程奖励（PRM）的分工与局限，补充其作为 Best-of-N 验证器时判别力有限且偏好会被采样放大。
tags:
  - 奖励模型
  - RLHF
  - 偏好数据
  - 校准
  - 奖励攻击
  - 过程奖励
  - 结果奖励
  - Best-of-N
  - 拒绝采样
  - 验证器
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:28:39+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:30:09+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:46:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:04+08:00
x-wiki-brain-content-hash: sha256:b553dabcfe934caa898389bddfbbe3a3646cff5fc4c2277092938cdea997f02b
sources:
  - id: posttrain-rejection-sampling
    resource: /raw/27-posttrain-rejection-sampling.md
    title: 27-posttrain-rejection-sampling.md
  - id: prm-orm
    resource: /raw/26-posttrain-process-reward.md
    title: 26-posttrain-process-reward.md
  - id: posttrain-rm
    resource: /raw/25-posttrain-reward-model.md
    title: 25-posttrain-reward-model.md
---

# 奖励模型：偏好数据、Bradley-Terry 与校准

# 现象

奖励模型（Reward Model, RM）是一个把「回答有多好」压缩成标量分数的模型，它是 RLHF 的核心部件，也常被单独用于 Best-of-N 重排、数据过滤与质量评估[^posttrain-rm]。它解决的是「人类偏好难以写成规则」的问题：与其定义什么是好回答，不如让人比较两个回答，再从大量比较中拟合出一个可打分的函数[^posttrain-rm]。

需要警惕的现象是：奖励模型的质量与偏差会原样放大到后续优化里——奖励模型错了，强化学习只会更高效地学错[^posttrain-rm]。

另一个可观察现象是过度优化曲线：随着对奖励模型的优化强度增加，代理奖励持续上升，而真实质量先升后降[^posttrain-rm]。

奖励模型不只用于给整段回答打分，也按粒度分化出结果奖励与过程奖励两条路线：前者只看最终答案对不对，后者对推理的每一步或每个中间结论给出评分[^prm-orm]。

# 可能原因

## 偏好数据层面的偏差

- 成对而非绝对打分：人对相对优劣的判断比五分制打分稳定得多[^posttrain-rm]。
- 允许平局：强制二选一会把标注噪声变成训练信号[^posttrain-rm]。
- 多人标注与一致性度量：用标注者间一致率、以及与专家复标的吻合度衡量数据质量，一致率低的题目应剔除或重写[^posttrain-rm]。
- 覆盖难负例：两个都不好、两个都好、只差一点，这些边界样本比「明显好对比明显差」更有信息量[^posttrain-rm]。
- 防位置偏置：随机化左右顺序，或在统计时做校正[^posttrain-rm]。

## 训练目标层面的限制

主流做法基于 Bradley-Terry 模型：假设回答 i 优于回答 j 的概率是两个分数之差的 sigmoid；给定偏好对，标准训练目标就是成对排序损失——对两个分数的差取 sigmoid，再对「更优者胜出」这一标签做二元交叉熵（等价于让更优回答分数更高的负对数似然）[^posttrain-rm]。实现上通常把语言模型最后一层的表示接一个标量头，用这套成对损失训练；只有少数直接拟合人工绝对评分的实现才用回归目标；也有用生成式判定（直接输出选 A 还是选 B）的做法，省掉标量头但更难校准[^posttrain-rm]。

纯成对损失只约束分数差，不约束绝对尺度，因此分数的绝对值本身没有意义；若要用于阈值判断（如「低于某个分数就转人工」），需要额外做校准[^posttrain-rm]。

## 奖励攻击的成因

奖励攻击（reward hacking）指策略找到让奖励模型打高分、但人类并不更满意的输出。它有几层原因：奖励模型是偏好的低维投影，必然丢失信息；偏好数据只覆盖有限分布，策略走出该分布后模型的外推不可靠；而优化压力会主动搜索模型的盲区[^posttrain-rm]。

## 校准、长度偏置与多目标

- 校准（calibration）：分数应能对应「胜率」，可用保序回归或分位数映射把原始分数转到概率尺度，再用留出集验证[^posttrain-rm]。
- 长度偏置：更长的回答常被打高分，因为标注者也倾向认为「更详细就是更好」；可用长度归一化、在数据中配对长度，或把长度作为特征显式建模[^posttrain-rm]。
- 多目标：有用性、无害性、格式合规往往互相冲突；做法是多头模型分别打分再加权，或把目标作为输入的条件打分，避免单一标量把冲突目标压平[^posttrain-rm]。

## 作为验证器时的判别力与偏好放大

奖励模型只是推理时挑选候选的验证手段之一，而每种验证器各有代价边界：规则验证器（答案匹配、单元测试、结构校验）最可靠；奖励模型覆盖开放任务，但有偏且可被钻空子；自我验证让模型检查自己的答案，成本低但可靠性有限；多数投票对可归一的答案（数值、选项）常常出奇有效[^posttrain-rejection-sampling]。验证器类型与选择偏差的系统对比见 [验证器类型与选择偏差](../concept/verifier-types-and-selection-bias.md)，完整采样流程见 [拒绝采样与 Best-of-N](../concept/rejection-sampling-and-best-of-n.md)。

- 判别力是上限：验证器质量不足时，采样再多也只是在噪声里挑[^posttrain-rejection-sampling]。
- 收益递减：采样数从一增到八通常提升明显，再往上收益迅速变小，而延迟与成本线性增长；因此实际系统常用「小采样数加强验证器」，而不是「大采样数加弱验证器」[^posttrain-rejection-sampling]。
- 偏好放大：如果验证器系统性偏好长回答或特定格式，Best-of-N 会放大这一偏好，最终返回的回答比单次采样更啰嗦、更像模板；上线前应做线上对照实验，而不是只看验证器分数[^posttrain-rejection-sampling]。这与上文「长度偏置」是同一问题在两个环节的表现：训练时学到的偏置，会在推理时的多候选挑选中被再放大一次。
- 依赖已有能力：拒绝采样完全依赖已有策略能采到好样本，对「模型已经会一点」的任务有效，对「完全不会」的任务几乎无效[^posttrain-rejection-sampling]。

## 结果奖励与过程奖励的分工

- 结果奖励模型（Outcome Reward Model, ORM）只看最终答案对不对：输入问题与完整解答，输出一个标量或对错概率；信号稀疏但便宜，可用标准答案自动生成标签[^prm-orm]。
- 过程奖励模型（Process Reward Model, PRM）对推理的每一步或每个中间结论给出评分：输入问题、前若干步与当前步，输出该步正确的概率；信号密集，能做步级搜索与重排，但需要步级标签[^prm-orm]。
- 过程奖励的价值在于「定位」：它不只说整段解答好不好，还能指出哪一步开始出错，因此可用于剪枝、引导搜索，以及为强化学习提供更细的信用分配[^prm-orm]。
- 标注成本：人工逐步标注极其昂贵，需要拆步、判定每步是否必要且正确，还要处理「这一步不严谨但后面能救回来」的灰色地带；主流做法是自动构造标签[^prm-orm]。
- 自动标注的三条路径：蒙特卡洛 rollout（从某个中间步出发让模型续写多条完整解答，用最终正确率作为该步的软标签）、强模型改写与补全、形式化验证（在可形式化的领域用证明助手直接判定）[^prm-orm]。
- 自动标注的偏差要正面承认：用同一个模型做 rollout 会继承它的系统性错误；通过率低也不等于该步逻辑错，也可能只是后续太难；这类标签本质上是「该步之后能走到正确答案的概率」，而非严格的逻辑正确性[^prm-orm]。
- 用法：在树搜索中按过程分数保留前若干分支、对多条候选解答逐步打分后重排、把过程奖励作为密集奖励或优势估计的中间信号、用过程模型给合成数据打标并过滤过程混乱的样本[^prm-orm]。
- 局限：过程正确不等于结果正确，过程奖励无法替代最终校验；一旦被优化，模型会生成「每步看起来都很规范」但实质空洞的推理；不同标注者对「一步」的切分与正确性判断不一致，模型学到的可能是风格而非逻辑；自动标注需要大量采样，训练与推理都比结果奖励贵[^prm-orm]。

## 常见缓解手段

奖励模型集成（多模型取平均或取最小值，降低单点偏差）、加惩罚项（如长度惩罚、重复惩罚）、用 KL 约束限制策略偏离、定期用新分布的数据重训奖励模型、保留一部分预算做人工评估作为真实信号的锚点[^posttrain-rm]。KL 约束与奖励攻击的关系另见 [KL 约束与奖励攻击](../concept/kl-penalty-and-reward-hacking.md)。

# 排查入口

1. 先验证奖励模型本身：在留出偏好集上看准确率，再人工复评一批高分输出，检查是否存在系统性讨好；如果准确率只比随机猜略高，就不要指望用它做强化学习，此时更该回头改偏好定义与标注指南，而不是换算法[^posttrain-rm]。逐项清单见 [奖励模型验收检查清单](../procedure/reward-model-validation-checklist.md)。
2. 若奖励模型被用作 Best-of-N 或拒绝采样的验证器，先固定验证器并测它的准确率与偏置，再调采样数；判别力不足时加大采样数只是更贵地在噪声里挑[^posttrain-rejection-sampling]。
3. 检查训练与使用是否一致：应保持同一套提示模板与截断长度，否则分数偏移会被误读成模型变差[^posttrain-rm]。
4. 检查分数是否被当作绝对阈值使用：纯成对损失下绝对值无意义，需先做校准[^posttrain-rm]。
5. 检查长度偏置与多目标冲突是否被单一标量压平[^posttrain-rm]；若用它做候选重排，还要确认返回结果没有比单次采样更啰嗦、更像模板[^posttrain-rejection-sampling]。
6. 判断该用结果奖励还是过程奖励：先用结果奖励加多次采样建立基线，再判断过程奖励是否值得投入；如果瓶颈是「答案对但不可信」，过程奖励有帮助；如果瓶颈是「根本算不对」，应该先补数据与 SFT，或直接做可验证奖励的强化学习[^prm-orm]。引入过程奖励时务必保留最终答案校验作为兜底，并把过程分数与人工评审做相关性验证；若两者相关性很低，说明这个奖励模型捕捉的是排版与口吻，不是推理质量[^prm-orm]。两者的系统对比见 [过程奖励与结果奖励](../concept/process-vs-outcome-reward.md)。
7. 若问题出在整体流程编排（奖励模型只是其中一环），回到 [RLHF 三阶段](../concept/rlhf-three-stages.md)；若考虑跳过显式奖励模型的替代路线，见 [DPO 家族](../concept/dpo-family.md)。
8. 原始资料的摘要与出处见 [奖励模型：偏好数据、校准与奖励攻击（资料）](../source/posttrain-reward-model.md)；过程奖励与结果奖励的原始资料摘要见 [过程奖励 vs 结果奖励（资料）](../source/process-vs-outcome-reward.md)；拒绝采样与 Best-of-N 的原始资料摘要见 [拒绝采样与 Best-of-N：推理时对齐（资料）](../source/posttrain-rejection-sampling.md)。

[^posttrain-rm]: 25-posttrain-reward-model.md，《奖励模型：偏好数据、校准与奖励攻击》全文。
[^prm-orm]: 26-posttrain-process-reward.md，《过程奖励 vs 结果奖励：PRM 的用途与局限》全文。
[^posttrain-rejection-sampling]: 27-posttrain-rejection-sampling.md，《拒绝采样与 Best-of-N：推理时对齐》全文。
