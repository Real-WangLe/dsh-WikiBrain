---
type: Source
title: 可验证奖励强化学习：RLVR 与 GRPO（资料摘要）
description: 一份讲可验证奖励强化学习（RLVR）与 GRPO 的资料：程序化奖励的四类来源、用组内相对优势替代价值模型、适用边界与稀疏奖励、奖励投机与难度塌缩等风险，以及验证器与监控方面的实践建议。
tags:
  - 强化学习
  - RLVR
  - GRPO
  - 后训练
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:45:24+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:47+08:00
x-wiki-brain-content-hash: sha256:0b822c3f36d14665d6b1f948c8f28936937e0d3cd27979e47374c5e073cd3b93
sources:
  - id: posttrain-rlvr-grpo
    resource: /raw/24-posttrain-rlvr-grpo.md
    title: 24-posttrain-rlvr-grpo.md
---

# 可验证奖励强化学习：RLVR 与 GRPO（资料摘要）

本文是对《可验证奖励强化学习：RLVR 与 GRPO》一文的摘要。该文围绕两条主线展开：用程序化判定代替人类偏好打分（RLVR），以及用组内相对比较代替价值模型（GRPO）[^posttrain-rlvr-grpo]。

## 资料信息

- **标题**：可验证奖励强化学习：RLVR 与 GRPO[^posttrain-rlvr-grpo]
- **原始文件**：`/raw/24-posttrain-rlvr-grpo.md`[^posttrain-rlvr-grpo]
- **版本 / 作者 / 生效日期**：原文未给出[^posttrain-rlvr-grpo]
- **正文结构**：可验证奖励从哪来、GRPO 去掉价值模型、适用边界与稀疏奖励、风险、实践建议、延伸阅读[^posttrain-rlvr-grpo]
- **延伸阅读**：列出了 DeepSeekMath（提出 GRPO）、DeepSeek-R1、Tulu 3 与《Let's Verify Step by Step》四项；其中最后一篇被指向[过程奖励 vs 结果奖励](../concept/process-vs-outcome-reward.md)一页[^posttrain-rlvr-grpo]

## 覆盖范围

**讲到的内容：**

1. 可验证奖励的四类来源：答案匹配（抽取最终答案后做规范化比较）、单元测试（沙箱运行并按通过比例给分）、格式与结构校验、约束满足（长度、引用来源、禁用词等硬性规则）[^posttrain-rlvr-grpo]。
2. 奖励工程建议：格式奖励与正确性奖励分开加权，先学会按格式输出再追求正确率；奖励最好带部分分（如测试通过率），纯零一信号在长链条任务上很难学[^posttrain-rlvr-grpo]。
3. GRPO 的机制：对同一提示采样一组若干条回答，用组内奖励的均值与标准差归一化得到每条回答的相对优势，再用类似 PPO 的裁剪目标更新策略，并保留对参考模型的 [KL 惩罚](../concept/kl-penalty-and-reward-hacking.md)；基线来自组内统计量，不再需要单独的价值网络[^posttrain-rlvr-grpo]。
4. 采样成本：每个提示要生成整组完整回答，组大小在开源实现里常见 8 到 16，原始 GRPO 论文用的组更大（64）；原文提醒按上限估算会严重低估采样预算[^posttrain-rlvr-grpo]。
5. 组内奖励全部相同（全对或全错）时归一化后优势全为零，该样本对训练没有贡献，这正是难度过滤在 RLVR 里重要的原因[^posttrain-rlvr-grpo]。
6. 适用边界：适合「答案可判定、且模型已有一定基础能力」的任务——数学、代码、结构化抽取、工具调用、格式服从；成功率接近零时拿不到正例，接近一时组内又没有区分度，实践中常做难度分层并保留「中等偏难」的样本[^posttrain-rlvr-grpo]。
7. 探索瓶颈的常见做法：提高采样温度、增大组大小、混入少量提示，或使用由易到难的课程式数据[^posttrain-rlvr-grpo]。
8. 四类风险：奖励投机（猜测答案格式、针对可见用例写死输出、在代码里直接打印期望值，对抗手段是隐藏测试、多套判定与人工抽检）、难度塌缩（训练集刷到接近满分后有效梯度消失）、答案泄漏（需做词面与语义两级去污染，见[评测数据去污染](../concept/benchmark-decontamination.md)）、能力窄化（需混入通用数据并做回归评测）[^posttrain-rlvr-grpo]。
9. 实践建议：先把验证器写对并给判定函数本身写测试用例；用小规模实验确认奖励与人工判断的相关性；训练时监控组内奖励分布、有效样本比例、平均长度与 KL；长度暴涨而正确率不涨通常是模型在钻格式或长度的空子[^posttrain-rlvr-grpo]。

**没讲到的内容（缺口）：**

- 具体超参数取值（学习率、KL 系数、裁剪范围、采样温度具体数值）：原文未给出。
- 训练代码、伪代码与显存占用的实测数据：原文未给出，只定性描述「显著降低了显存与工程复杂度」[^posttrain-rlvr-grpo]。
- 采样预算的绝对数值：原文只提醒按上限估算会严重低估采样预算，未给出具体卡时或费用[^posttrain-rlvr-grpo]。
- 数据集名称与规模、基准分数与对比表格：原文未给出。
- 难度分层的具体阈值：原文未给出，仅写保留「中等偏难」的样本[^posttrain-rlvr-grpo]。

**相关页面：**

- [可验证奖励（RLVR）](../concept/rlvr-verifiable-rewards.md)
- [GRPO（分组相对策略优化）](../concept/grpo.md)
- [KL 惩罚与奖励投机](../concept/kl-penalty-and-reward-hacking.md)
- [过程奖励 vs 结果奖励](../concept/process-vs-outcome-reward.md)
- [评测数据去污染](../concept/benchmark-decontamination.md)
- [RLVR / GRPO 实施检查清单](../procedure/rlvr-grpo-implementation-checklist.md)

[^posttrain-rlvr-grpo]: 可验证奖励强化学习：RLVR 与 GRPO（原始文件 `/raw/24-posttrain-rlvr-grpo.md`）
