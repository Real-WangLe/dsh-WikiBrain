---
type: Concept
title: 可验证奖励强化学习（RLVR）：奖励来源与适用边界
description: 用答案匹配、单元测试、格式与结构校验、约束满足等程序化判定代替人类偏好打分；适合答案可判定且模型已有基础能力的任务，成功率接近零或接近一时梯度消失，需难度分层与探索手段，并防奖励投机、难度塌缩、答案泄漏与能力窄化；并补充拒绝采样作为不计算梯度的前置基线手段。
tags:
  - 强化学习
  - RLVR
  - GRPO
  - 奖励设计
  - 后训练
  - 拒绝采样
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:45:24+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:46:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:08+08:00
x-wiki-brain-content-hash: sha256:56037905cd82a61321f7454a0319d4c94c395998937ac9e5d57a814c304ab2af
sources:
  - id: posttrain-rejection-sampling
    resource: /raw/27-posttrain-rejection-sampling.md
    title: 27-posttrain-rejection-sampling.md
  - id: posttrain-rlvr-grpo
    resource: /raw/24-posttrain-rlvr-grpo.md
    title: 24-posttrain-rlvr-grpo.md
---

# 可验证奖励强化学习（RLVR）：奖励来源与适用边界

## 现象

可验证奖励强化学习（Reinforcement Learning with Verifiable Rewards, RLVR）用程序化判定代替人类偏好打分：数学题比对最终答案、代码题跑单元测试、工具调用校验参数与返回、格式题用解析器检查。因为奖励信号客观、可自动大规模生成，它成了提升模型推理能力的主力方法[^posttrain-rlvr-grpo]。

与之配套的常用算法是[分组相对策略优化（GRPO）](../concept/grpo.md)：对同一提示采样一组回答，用组内奖励的均值与标准差归一化得到相对优势，基线由组内统计量提供，不再需要单独的价值网络，从而显著降低显存与工程复杂度[^posttrain-rlvr-grpo]。

在正式上强化学习之前，还有一种不计算梯度的同类手段：拒绝采样与 Best-of-N——对同一提示采样多条候选，用验证手段挑出好的，再把好的用于监督微调（拒绝采样）或直接返回（Best-of-N）[^posttrain-rejection-sampling]。它不需要改动优化器，工程上比 PPO 简单得多，是「用算力换质量」最直接的办法，代价是采样成本与验证器判别力的上限[^posttrain-rejection-sampling]。实践中二者常组合：先用拒绝采样快速拉起基线，再用可验证奖励的强化学习做精细优化，或把强化学习训练中的高奖励轨迹回收进监督数据[^posttrain-rejection-sampling]。详见 [拒绝采样与 Best-of-N](../concept/rejection-sampling-and-best-of-n.md)。

最典型的失效现象是：训练奖励涨、正确率不涨，或指标停滞在某个平台；常见伴随信号是平均长度暴涨而正确率不动，这通常说明模型在钻格式或长度的空子，而不是真的变强了[^posttrain-rlvr-grpo]。

## 可能原因

### 奖励的来源

奖励函数的设计是这类方法的核心工作，常见四类[^posttrain-rlvr-grpo]：

- **答案匹配**：从生成文本中抽取最终答案（如特殊标记内的内容或最后一行），与标准答案做规范化比较。
- **单元测试**：在沙箱中运行生成的代码与隐藏用例，按通过比例给分。
- **格式与结构校验**：是否给出指定字段、是否合法 JSON、是否调用了允许的工具。
- **约束满足**：长度、引用来源、禁用词等硬性规则。

工程上通常把「格式奖励」和「正确性奖励」分开加权，先让模型学会按格式输出，再追求正确率；奖励最好有部分分（如测试通过率），纯零一信号在长链条任务上很难学[^posttrain-rlvr-grpo]。

### 为什么梯度会消失

RLVR 最适合「答案可判定、且模型已有一定基础能力」的任务：数学、代码、结构化抽取、工具调用、格式服从。原因很直接：模型在某个任务上成功率接近零时，随机采样拿不到任何正例；成功率接近一时，组内又没有区分度[^posttrain-rlvr-grpo]。

组内奖励全相同（全对或全错）时，归一化后优势全为零，该样本对训练没有贡献——这正是难度过滤在 RLVR 里重要的原因[^posttrain-rlvr-grpo]。度量模型在某任务上的采样成功率，可参考 [pass@k 估计](../concept/pass-at-k-estimation.md)。

这条边界同样适用于拒绝采样：它完全依赖已有策略能采到好样本，对「模型已经会一点」的任务有效，对「完全不会」的任务几乎无效[^posttrain-rejection-sampling]。

### 验证器质量与选择偏差

拒绝采样与 Best-of-N 的效果由验证器决定，常见四类验证器各有取舍：规则验证器（答案匹配、单元测试、结构校验）最可靠；奖励模型能覆盖开放任务，但有偏且可被钻空子；自我验证由模型检查自己的答案，成本低但可靠性有限；多数投票对可归一的答案（数值、选项）常常出奇有效[^posttrain-rejection-sampling]。

一个常被忽略的点是选择偏差：如果验证器系统性偏好长回答或特定格式，Best-of-N 会放大这一偏好，最终返回的回答比单次采样更啰嗦、更像模板；上线前应做线上对照实验，而不是只看验证器分数[^posttrain-rejection-sampling]。验证器类型的取舍见 [验证器类型与选择偏差](../concept/verifier-types-and-selection-bias.md)。

### 采样开销

GRPO 每个提示要生成整组完整回答，组大小在开源实现里常见 8 到 16，原始 GRPO 论文用的组更大（64）；长思维链任务上这一步就是主要开销，按上限估算会严重低估采样预算[^posttrain-rlvr-grpo]。

拒绝采样与 Best-of-N 的采样成本随采样数线性增长，收益却是递减的：采样数从一增到八通常提升明显，再往上收益迅速变小，而延迟与成本线性增长；因此实际系统常用「小采样数加强验证器」，而不是「大采样数加弱验证器」[^posttrain-rejection-sampling]。

### 探索瓶颈

纯贪心采样会让模型反复走同一条错误路径。常见做法是提高采样温度、增大组大小、混入少量提示，或使用由易到难的课程式数据[^posttrain-rlvr-grpo]。奖励信号本身也可以从只看结果扩展到过程判定，取舍见[过程奖励 vs 结果奖励：PRM 的用途与局限](../concept/process-vs-outcome-reward.md)。

### 四类风险

- **奖励投机**：模型学会绕过判定而非真正解题，例如猜测答案格式、针对可见用例写死输出、在代码里直接打印期望值；对抗手段包括隐藏测试、多套判定与人工抽检[^posttrain-rlvr-grpo]。与 KL 约束的关系见 [KL 惩罚与奖励投机](../concept/kl-penalty-and-reward-hacking.md)。
- **难度塌缩**：训练集被刷到接近满分后有效梯度消失，指标停滞，需要持续补充更难的数据[^posttrain-rlvr-grpo]。拒绝采样路线上的同一信号是：通过率随迭代快速接近百分百，说明数据难度不足，应换更难的数据而不是继续加大采样数[^posttrain-rejection-sampling]。
- **答案泄漏**：训练数据与评测数据重叠会让分数虚高，必须做词面与语义两级去污染，见[评测集去污染](../concept/benchmark-decontamination.md)[^posttrain-rlvr-grpo]。
- **能力窄化**：过度在数学与代码上做强化学习，可能损害写作、长文理解等通用能力，需要混入通用数据并做回归评测[^posttrain-rlvr-grpo]。拒绝采样若只用「通过」的正样本做微调，也容易导致分布收窄与过度自信，常见做法是保留一部分「接近通过」的样本或做正负例对比[^posttrain-rejection-sampling]。

## 排查入口

1. **先验证验证器**：判定函数本身要有测试用例，避免「奖励函数有 bug，模型学会了 bug」；再用小规模实验确认奖励与人工判断的相关性[^posttrain-rlvr-grpo]。走拒绝采样路线时同样先固定验证器、测出它的准确率与偏置，再调采样数[^posttrain-rejection-sampling]。
2. **看组内奖励分布**：若大量样本组内奖励全同、优势为零，先做难度分层，保留「中等偏难」的样本[^posttrain-rlvr-grpo]。
3. **看有效样本比例、平均长度与 KL**：长度暴涨而正确率不涨时，按奖励投机方向排查格式与长度漏洞[^posttrain-rlvr-grpo]。
4. **核对采样预算**：按组大小（常见 8 到 16）重算每条提示的生成成本，不要用上限低估[^posttrain-rlvr-grpo]；拒绝采样侧则注意采样数带来的延迟与显存压力，交互式场景通常只能接受很小的采样数，或改用「先给快答、后台再校验」[^posttrain-rejection-sampling]。
5. **保留采样日志**：记录提示、候选回答、分数与是否保留，便于事后分析「为什么好样本被丢掉」；并确认训练与推理的采样参数一致，否则筛出来的样本与线上分布对不上[^posttrain-rejection-sampling]。
6. **核对去污染与回归评测**：确认训练集与评测集无词面/语义重叠，并保留通用能力回归项[^posttrain-rlvr-grpo]。

实施层面的逐项核对，见 [RLVR 与 GRPO 实施检查清单](../procedure/rlvr-grpo-implementation-checklist.md)；本文所依据的原始资料见 [24-posttrain-rlvr-grpo.md](../source/posttrain-rlvr-grpo.md) 与 [27-posttrain-rejection-sampling.md](../source/posttrain-rejection-sampling.md)[^posttrain-rlvr-grpo][^posttrain-rejection-sampling]。

[^posttrain-rlvr-grpo]: 《可验证奖励强化学习：RLVR 与 GRPO》，见 /raw/24-posttrain-rlvr-grpo.md（章节：可验证奖励从哪来、GRPO：去掉价值模型、适用边界与稀疏奖励、风险、实践建议）

[^posttrain-rejection-sampling]: 《拒绝采样与 Best-of-N：推理时对齐》，见 /raw/27-posttrain-rejection-sampling.md（章节：拒绝采样微调流程、Best-of-N 与验证器、成本与收益的权衡、与强化学习的关系、实践建议）
