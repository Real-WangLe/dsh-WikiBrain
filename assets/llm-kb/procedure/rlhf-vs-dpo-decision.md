---
type: Procedure
title: 要不要上 PPO：RLHF 与 DPO 路线判断
description: 按目标能否用成对偏好数据直接表达、团队是否具备稳定的强化学习基础设施、是否需要可验证奖励上的长链条推理优化或在线采样探索，来判断走 DPO 家族还是 PPO/GRPO 这类在线方法；补充答案可程序化判定时走 RLVR + GRPO 的路线判断与其采样成本，以及先用拒绝采样拉起基线的过渡选项。
tags:
  - RLHF
  - PPO
  - DPO
  - GRPO
  - RLVR
  - 拒绝采样
  - 训练路线
  - 后训练
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:43:45+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:48:16+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:45:24+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:46:30+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:25+08:00
  - by: human:reviewer
    at: 2026-12-14T13:59:46+08:00
x-wiki-brain-content-hash: sha256:776724a17a3e580d2ff0df74896f32ff441b1b3d9185cf37e802e8ea7d1f905b
sources:
  - id: posttrain-rejection-sampling
    resource: /raw/27-posttrain-rejection-sampling.md
    title: 27-posttrain-rejection-sampling.md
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

# 要不要上 PPO：RLHF 与 DPO 路线判断

## 适用条件

本判断适用于「有用、无害、语气得体」这类难以写成标准答案、但很容易比较两个回答优劣的目标[^posttrain-rlhf-ppo]，也适用于奖励可由程序判定的推理任务[^posttrain-rlvr-grpo]。先确认自己处在哪种情形：

- 目标能用成对偏好数据直接表达、团队没有稳定的强化学习基础设施 → DPO 家族通常是更划算的起点：它把「先训奖励模型、再用强化学习优化」的两段式流程改写成一个分类式损失，只用一个策略模型和一个冻结的参考模型[^dpo-family]。
- 需要在线采样与探索，或要在可验证奖励上做长链条推理优化 → PPO 与 GRPO 这类在线方法才有不可替代的价值[^posttrain-rlhf-ppo][^posttrain-rlvr-grpo]。
- 两条在线路线都还没铺好、但模型对任务「已经会一点」→ 先用拒绝采样把基线拉起来，它不改动强化学习的优化器，工程上比 PPO 简单得多，是「用算力换质量」最直接的手段[^posttrain-rejection-sampling]。

经典 RLHF 的三阶段（SFT 打底、偏好数据训奖励模型、PPO 微调策略）见 [RLHF 的三个阶段](../concept/rlhf-three-stages.md)[^posttrain-rlhf-ppo]；RLVR 与 GRPO 的原始资料摘要见 [RLVR 与 GRPO 资料摘要](../source/posttrain-rlvr-grpo.md)[^posttrain-rlvr-grpo]；拒绝采样这条过渡路线的原理见 [拒绝采样与 Best-of-N](../concept/rejection-sampling-and-best-of-n.md)，原始资料摘要见 [拒绝采样与 Best-of-N 资料摘要](../source/posttrain-rejection-sampling.md)[^posttrain-rejection-sampling]。

## 步骤

1. 先问目标能否用「人更喜欢哪个回答」刻画。能，则不必引入显式奖励模型与在线采样[^posttrain-rlhf-ppo]。
2. 盘点强化学习基础设施：PPO 路线需要采样引擎、训练引擎、两侧权重同步、变长序列批处理，还要监控 KL、熵、奖励分布、裁剪命中比例等指标；缺这些条件时工程代价会压过收益[^posttrain-rlhf-ppo]。工程复杂度清单见 [RLHF 的工程复杂度](../concept/rlhf-engineering-complexity.md)。
3. 判断奖励能否程序化判定：答案匹配、单元测试、格式与结构校验、约束满足。能，则走 RLVR；工程上把格式奖励与正确性奖励分开加权，先让模型学会按格式输出再追正确率，并尽量给部分分（如测试通过率）[^posttrain-rlvr-grpo]。奖励类型与边界见 [可验证奖励强化学习（RLVR）](../concept/rlvr-verifiable-rewards.md)。
4. 若走 RLVR，再定算法：GRPO 对同一提示采样一组回答，用组内奖励的均值与标准差归一化得到相对优势，沿用类似 PPO 的裁剪目标并保留对参考模型的 KL 惩罚；基线由组内统计量提供，不再需要单独的价值网络[^posttrain-rlvr-grpo]。细节见 [GRPO](../concept/grpo.md) 与 [PPO 的裁剪与 GAE](../concept/ppo-clipping-and-gae.md)。
5. 估采样预算：组大小在开源实现里常见 8 到 16，原始 GRPO 论文用的组更大（64）；长思维链任务上这一步就是主要开销，按上限估算会严重低估采样预算[^posttrain-rlvr-grpo]。
6. 做难度过滤：组内奖励全部相同（全对或全错）时归一化后优势全为零，该样本对训练没有贡献，因此要保留「中等偏难」样本并按成功率分层；成功率接近零或接近一的任务都不适合直接上[^posttrain-rlvr-grpo]。
7. 处理探索瓶颈：纯贪心采样会让模型反复走同一条错误路径，常见做法是提高采样温度、增大组大小、混入少量提示，或使用由易到难的课程式数据[^posttrain-rlvr-grpo]。
8. 若判定走 DPO，先做数据体检（长度分布、优劣评分差、去重、位置平衡），再用小模型跑 β 扫描（常见量级在 0.01 到 0.5 之间），以「与参考模型的平均 KL」和「回答长度」作护栏指标[^dpo-family]。完整检查项见 [DPO 偏好对齐检查清单](../procedure/dpo-preference-alignment-checklist.md)。
9. 按数据形态选 DPO 变体：只有单条回答好坏标签时考虑 KTO；要从基座单阶段完成 SFT 与偏好对齐时考虑 ORPO；想省掉参考模型、用序列平均对数似然作隐式奖励时考虑 SimPO；担心偏好数据接近无噪声导致过拟合时考虑 IPO[^dpo-family]。整体图景见 [DPO 家族](../concept/dpo-family.md)。
10. 无论走哪条路线，先确认 SFT 质量：SFT 给出初始策略并定义「合理的输出分布」，后续所有 KL 约束都相对这个分布计算[^posttrain-rlhf-ppo]。检查项见 [SFT 训练检查清单](../procedure/sft-training-checklist.md)。
11. 若走 PPO，按「重要性采样比 + 裁剪」实现：比值 r 为新策略下该回答的概率除以旧策略下的概率，裁剪范围 ε 常取 0.2 一类的量级；优势 A 通常用广义优势估计（GAE）计算，需要价值模型估计基线，并把「末端奖励 + 逐步 KL 惩罚」沿时间累加成回报再反推优势[^posttrain-rlhf-ppo]。
12. 若先走拒绝采样这条过渡路线，按迭代流程做：从当前策略对每个提示用较高温度采样若干条以保证多样性，用验证器筛选（标准答案比对、单元测试、奖励模型打分，或全对全错过滤），保留通过的样本并可选做去重、长度过滤、格式规范化，在筛选后的数据上做监督微调（有时混入原始数据防遗忘），再用新模型回到第一步，形成迭代自我提升。验证器选型上，规则验证器（答案匹配、单元测试、结构校验）最可靠，奖励模型覆盖面广但有偏且可被钻空子，自我验证成本低但可靠性有限，多数投票对可归一的答案（数值、选项）常常有效[^posttrain-rejection-sampling]。
13. 给这条路线也估一次采样预算：采样数直接乘推理成本，也乘显存与批处理压力；收益呈递减，采样数从一增到八通常提升明显，再往上收益迅速变小，而延迟与成本线性增长，因此实际系统常用「小采样数加强验证器」，而不是「大采样数加弱验证器」；交互式场景还要受延迟预算约束[^posttrain-rejection-sampling]。
14. 把拒绝采样与强化学习组合起来：先用拒绝采样快速拉起基线，再用可验证奖励的强化学习做精细优化；或把强化学习训练中的高奖励轨迹回收进监督数据。拒绝采样可看作一种「隐式的策略改进」——不计算梯度，只把高奖励样本重新加权后做监督学习，缺少显式的优势估计与探索控制，因此它对「模型已经会一点」的任务有效，对「完全不会」的任务几乎无效，这条边界与 RLVR 的适用边界一致[^posttrain-rejection-sampling][^posttrain-rlvr-grpo]。

## 注意

- 显存是 PPO 路线的主要成本项：策略、参考策略、奖励模型、价值模型四个模型同时驻留是显存的大头；价值模型与策略模型同规模时显存占用接近翻倍，常见做法是共享主干只加一个标量头，或用更小的 critic[^posttrain-rlhf-ppo]。
- 超参敏感：学习率、KL 系数、批大小、裁剪范围任意一个不合适，就会出现奖励上升而生成质量下降[^posttrain-rlhf-ppo]。
- KL 项把策略约束在参考策略（通常是 SFT 模型）附近；β 太小策略会钻奖励模型的空子，β 太大策略几乎不动，训练等于白跑[^posttrain-rlhf-ppo]。DPO 的 β 作用类似，过小则过度优化、输出退化，过大则几乎不更新[^dpo-family]。
- 奖励投机（reward hacking）是结构性问题：模型可能学会绕过判定而非真正解题，例如猜测答案格式、针对可见用例写死输出、在代码里直接打印期望值；对抗手段包括隐藏测试、多套判定与人工抽检[^posttrain-rlvr-grpo]。PPO 侧的对应缓解手段是奖励模型集成、长度惩罚、重训奖励模型与人工抽检[^posttrain-rlhf-ppo]。
- 难度塌缩：训练集被刷到接近满分后有效梯度消失，指标停滞，需要持续补充更难的数据[^posttrain-rlvr-grpo]。
- 答案泄漏与能力窄化：训练数据与评测数据重叠会让分数虚高，必须做词面与语义两级去污染；过度在数学与代码上做强化学习可能损害写作、长文理解等通用能力，需要混入通用数据并做回归评测[^posttrain-rlvr-grpo]。
- DPO 侧成本结构不同：不需要奖励模型、在线采样与价值模型，但同时也失去在线探索能力；它存在长度偏置，且变体在强约束任务上是否优于调好的 PPO 或 GRPO，公开结论并不统一，不要仅凭「DPO 更简单」就断定它效果更好[^dpo-family]。
- 拒绝采样的两个隐含成本：一是只保留「通过」的正样本容易导致分布收窄与过度自信，常见做法是同时保留一部分「接近通过」的样本，或做正负例对比；二是选择偏差，若验证器系统性偏好长回答或特定格式，Best-of-N 会放大这一偏好，返回的回答比单次采样更啰嗦、更像模板，上线前应做线上对照实验而不是只看验证器分数[^posttrain-rejection-sampling]。
- 拒绝采样的运维动作：先固定验证器并测它的准确率与偏置，再调采样数；训练侧保留采样日志（提示、候选回答、分数、是否保留）；监控通过率随迭代的变化，如果通过率快速接近百分百，说明数据难度不足，应换更难的数据而不是继续加大采样数；训练与推理的采样参数要一致，否则筛出来的样本与线上分布对不上[^posttrain-rejection-sampling]。

[^posttrain-rlhf-ppo]: 22-posttrain-rlhf-ppo.md，《RLHF 与 PPO：奖励模型、KL 约束与实现要点》
[^dpo-family]: 23-posttrain-dpo-family.md，《DPO 及其变体：IPO、KTO、ORPO、SimPO》
[^posttrain-rlvr-grpo]: 24-posttrain-rlvr-grpo.md，《可验证奖励强化学习：RLVR 与 GRPO》
[^posttrain-rejection-sampling]: 27-posttrain-rejection-sampling.md，《拒绝采样与 Best-of-N：推理时对齐》
