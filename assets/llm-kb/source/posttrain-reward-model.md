---
type: Source
title: 奖励模型：偏好数据、校准与奖励攻击（资料摘要）
description: 一份讲奖励模型如何用成对偏好数据与 Bradley-Terry 排序损失训练，并覆盖校准、长度偏置、多目标与奖励攻击缓解的资料。
tags:
  - 奖励模型
  - RLHF
  - 偏好数据
  - 奖励攻击
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:28:39+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:46+08:00
x-wiki-brain-content-hash: sha256:a0a34bf453e51585f3cb02942afd59cefa2735cdd02fd7290019bfd32cf43ccd
sources:
  - id: posttrain-rm
    resource: /raw/25-posttrain-reward-model.md
    title: 25-posttrain-reward-model.md
---

# 奖励模型：偏好数据、校准与奖励攻击（资料摘要）

# 资料信息

- 资料文件：`/raw/25-posttrain-reward-model.md`[^posttrain-rm]
- 版本、作者、生效日期：原文未给出[^posttrain-rm]
- 主题定位：奖励模型（Reward Model, RM）是把「回答有多好」压缩成标量分数的模型，是 RLHF 的核心部件，也常被单独用于 Best-of-N 重排、数据过滤与质量评估[^posttrain-rm]
- 核心论点：奖励模型的质量与偏差会原样放大到后续优化里——奖励模型错了，强化学习只会更高效地学错[^posttrain-rm]

# 覆盖范围

## 讲了什么

1. **偏好数据采集**：标准方式是给标注者同一提示下的两个回答，让其选出更好的一个或判定「差不多」；设计要点包括成对而非绝对打分、允许平局、多人标注与一致性度量、覆盖难负例、防位置偏置[^posttrain-rm]。
2. **训练目标**：主流做法基于 Bradley-Terry 模型，假设回答 i 优于回答 j 的概率是两个分数之差的 sigmoid；标准训练目标是对分数差取 sigmoid 后对「更优者胜出」标签做二元交叉熵，等价于让更优回答分数更高的负对数似然[^posttrain-rm]。实现上通常把语言模型最后一层的表示接一个标量头；只有少数直接拟合人工绝对评分的实现才用回归目标；也有生成式判定（直接输出选 A 还是选 B）的做法，省掉标量头但更难校准[^posttrain-rm]。
3. **奖励攻击与过度优化**：奖励攻击指策略找到让奖励模型打高分、但人类并不更满意的输出；原因包括奖励模型是偏好的低维投影必然丢失信息、偏好数据只覆盖有限分布导致外推不可靠、优化压力会主动搜索模型盲区[^posttrain-rm]。经验规律是随优化强度增加，代理奖励持续上升而真实质量先升后降[^posttrain-rm]。缓解手段有奖励模型集成（多模型取平均或取最小值）、加惩罚项（长度惩罚、重复惩罚）、KL 约束限制策略偏离、定期用新分布数据重训奖励模型、保留预算做人工评估作为真实信号锚点[^posttrain-rm]。
4. **校准、长度偏置与多目标**：纯成对损失只约束分数差、不约束绝对尺度，因此分数绝对值本身没有意义；若要用于阈值判断（如「低于某个分数就转人工」）需额外校准[^posttrain-rm]。校准可用保序回归或分位数映射把原始分数转到概率尺度，再用留出集验证[^posttrain-rm]。长度偏置指更长的回答常被打高分，可用长度归一化、在数据中配对长度，或把长度作为特征显式建模[^posttrain-rm]。多目标（有用性、无害性、格式合规）互相冲突时，可做多头模型分别打分再加权，或把目标作为输入的条件打分[^posttrain-rm]。
5. **实践建议**：先验证奖励模型本身——在留出偏好集上看准确率，再人工复评一批高分输出检查是否存在系统性讨好；如果准确率只比随机猜略高，就不要指望用它做强化学习，此时更该回头改偏好定义与标注指南而不是换算法；训练与使用应保持同一套提示模板与截断长度，否则分数偏移会被误读成模型变差[^posttrain-rm]。

## 没讲什么

- 未给出任何具体阈值、准确率数值、样本量或超参数取值（原文未给出）[^posttrain-rm]。
- 未给出奖励模型的具体网络规模、训练算力与训练时长（原文未给出）[^posttrain-rm]。
- 未给出标注者间一致率的具体计算口径与合格线（原文未给出）[^posttrain-rm]。
- 延伸阅读仅列出文献名（InstructGPT、Learning to summarize from human feedback、Scaling Laws for Reward Model Overoptimization、Reward Model Ensembles Help Mitigate Overoptimization、Defining and Characterizing Reward Hacking），未展开内容[^posttrain-rm]。

## 相关页面

- 概念：[奖励模型](../concept/reward-model.md)
- 概念：[KL 约束与奖励攻击](../concept/kl-penalty-and-reward-hacking.md)
- 概念：[RLHF 三阶段](../concept/rlhf-three-stages.md)
- 流程：[奖励模型验证清单](../procedure/reward-model-validation-checklist.md)

[^posttrain-rm]: 25-posttrain-reward-model.md（`/raw/25-posttrain-reward-model.md`）
