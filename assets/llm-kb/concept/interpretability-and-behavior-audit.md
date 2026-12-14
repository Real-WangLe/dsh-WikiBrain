---
type: Concept
title: 可解释性与行为审计：探针、稀疏自编码器与系统卡
description: 探针在内部激活上训练分类器做实时监控，稀疏自编码器把高维激活分解成可命名特征，行为审计则靠系统卡、红队报告、工具调用日志与版本留存回答「这个版本在什么条件下做过什么」。
tags:
  - 可解释性
  - 行为审计
  - 可扩展监督
  - 对齐
  - 部署监控
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:16:11+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:29+08:00
x-wiki-brain-content-hash: sha256:7dd49a7b036c798e82d668be0fc4601fead027466ac3af6d3995dd085e2453ad
sources:
  - id: frontier-oversight
    resource: /raw/77-frontier-alignment-oversight.md
    title: 77-frontier-alignment-oversight.md
---

# 可解释性与行为审计：探针、稀疏自编码器与系统卡

## 现象

当模型的输出在速度、规模或专业度上超过人类评审者时，靠人写偏好数据、人打分、人红队这条链路就会失效，问题不再是「人不够努力」，而是超出了「人能在合理时间内可靠判断」的范围[^frontier-oversight]。其后果是系统性的：系统在「人类能评」的部分被优化，「人类难评」的部分被忽略——模型学会写讨喜的答案、学会在评测集上表现良好，而在难以核验的深层任务上未必进步，对齐的难点被转移到了盲区[^frontier-oversight]。

这正是可解释性与行为审计要填补的位置：前者试图从内部激活读出「模型在想什么」，后者试图从外部记录回答「这个版本在什么条件下做过什么」[^frontier-oversight]。这一层与 [可扩展监督](../concept/scalable-oversight.md) 的其他思路（AI 辅助评审、辩论、任务分解、弱到强泛化、审议式对齐）并列，属于同一份资料给出的应对清单[^frontier-oversight]。

## 可能原因

监督链路失效可归到三个断点，它们决定了为什么必须引入内部与外部的额外观测手段[^frontier-oversight]：

1. **可验证性**：数学证明、跨文件代码改动、复杂策略分析，人类评审者可能根本没有能力判断对错，只能看「像不像」[^frontier-oversight]。
2. **规模**：一个模型一天能产出人类团队一年的文本量，穷举式人工审核在经济上不成立[^frontier-oversight]。
3. **专业度**：当模型在某个窄领域强于绝大多数标注者，偏好数据反映的是标注者的偏见，而不是真实质量[^frontier-oversight]。

此外，评测饱和与数据污染让「通过率」越来越难解释——一个很高的分数，可能只说明测试集被见过了；这也是需要独立于通过率的观测手段的原因之一[^frontier-oversight]。

## 排查入口

### 探针（probe）

在内部激活上训练简单分类器，判断某个概念或意图是否存在。它便宜、可实时运行，适合做部署侧监控，比如检测模型是否在回避某个话题[^frontier-oversight]。局限是相关性不等于因果，探针也可能只学到表层特征[^frontier-oversight]。

### 稀疏自编码器（sparse autoencoder）

把高维激活分解成稀疏的、可命名的特征方向，用于发现与干预。它比单个神经元更可解释，但特征不完备、跨模型不稳定，且「可解释」本身仍需人来判断[^frontier-oversight]。

### 行为审计

系统卡与模型卡、红队报告、供应链溯源、工具调用日志、版本与配置留存。它不解释内部，但能回答「这个版本在什么条件下做过什么」；多数组织的实际风险控制主要靠这一层[^frontier-oversight]。与工具调用相关的异常观测可参见 [Agent 可观测性与故障分类](../concept/agent-observability-and-failure-taxonomy.md)，部署中需要盯住的拒答率突变见 [安全评测与拒答率](../concept/safety-evaluation-refusal-rates.md)。

### 审议式对齐

要求模型在回答前显式引用并推理适用规范，让判断过程可检查——它把「是否符合规则」从隐式倾向变成显式论证，便于审计[^frontier-oversight]。

### 部署各阶段的观测动作

- **部署前**：危险能力评测、红队、对齐评估、滥用场景推演，以及「能力能否被诱导出来」的测试；好的脚手架可能让测出来的能力显著高于默认表现，这是评测里最容易被低估的偏差[^frontier-oversight]。
- **部署中**：监控分布漂移、越狱尝试、工具调用异常、拒答率突变；对高风险动作（转账、执行代码、对外发消息）加人工复核与速率限制[^frontier-oversight]。
- **部署后**：事件上报流程、回滚开关、版本可追溯，以及定期重测——模型没变，但外部能力与攻击手段在变[^frontier-oversight]。

组织层面最关键的是把门槛写进流程：谁有权批准、需要哪些证据、什么条件下必须回滚；口头承诺在压力下不值钱[^frontier-oversight]。

### 已知争议

可解释性工具能否支撑高代价的放行决策，多数研究者持谨慎态度；用模型监督模型是否只是把偏差搬了个位置，也没有定论[^frontier-oversight]。因此上述手段应视为证据来源之一，而非放行依据本身。

本页所依据的资料摘要见 [可扩展监督与对齐前沿](../source/frontier-scalable-oversight.md)。

[^frontier-oversight]: 77-frontier-alignment-oversight.md，《可扩展监督与对齐前沿》「三个断点」「可解释性与行为审计」「风险分级与部署门槛」「有争议的地方」各节。
