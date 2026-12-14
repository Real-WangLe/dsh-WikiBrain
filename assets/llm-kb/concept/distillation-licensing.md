---
type: Concept
title: 蒸馏的许可与合规边界
description: 用教师模型输出训练学生受教师服务条款与开放权重许可约束，需确认是否允许该用途、署名/相同许可要求与商业竞争限制。
tags:
  - 蒸馏
  - 许可
  - 合规
  - 教师模型
  - 学生模型
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:44:00+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:37+08:00
x-wiki-brain-content-hash: sha256:3453b766c053e1060b45531fbecc74f6bf95c8b4a8230ce62b6c79d6dc8c9e17
sources:
  - id: posttrain-distillation
    resource: /raw/28-posttrain-distillation.md
    title: 28-posttrain-distillation.md
---

# 蒸馏的许可与合规边界

## 现象

用教师模型的输出训练学生模型，合规风险通常不会在训练脚本里报错，而是在蒸馏产物要商用或对外发布时才暴露。原文明确指出：部分商用接口明确禁止用其输出训练竞争模型，部分开放权重许可对「用输出改进其他模型」有额外限制[^posttrain-distillation]。也就是说，蒸馏产物的可用范围在开工前就已被教师侧的条款决定，原文强调这「不是纯法律细节，它直接决定蒸馏产物的可用范围」[^posttrain-distillation]。

需要区分的是，蒸馏的两种信号形态都落在同一个许可问题下：logit 蒸馏让学生匹配教师在每个词上的完整分布，序列蒸馏只使用教师生成的文本做下一词预测[^posttrain-distillation]。后者实现简单、可直接复用现有监督微调流程，但「简单」只指工程实现，不改变「用教师输出训练学生」这一事实[^posttrain-distillation]。

## 可能原因

- **教师是商用 API**：服务条款可能明确禁止用其输出训练竞争模型[^posttrain-distillation]。
- **教师是开放权重**：许可可能对「用输出改进其他模型」设有额外限制，开放权重不等于无条件可用于蒸馏[^posttrain-distillation]。
- **署名或相同许可要求**：部分许可要求署名，或要求衍生作品沿用相同许可，需逐条确认[^posttrain-distillation]。
- **商业竞争场景限制**：许可可能对特定竞争用途另设限制[^posttrain-distillation]。
- **蒸馏形态带来的额外约束**：教师与学生分词器不同时，logit 无法直接对齐，需要做词表映射或退化为序列蒸馏；这一技术选择会改变可用的监督信号，但不改变许可判断[^posttrain-distillation]。
- **对蒸馏能力的误判**：把蒸馏当作免费获得同等能力的捷径是常见误区，经验上蒸馏能显著缩小差距但很难完全消除，教师越强、学生越小差距越明显[^posttrain-distillation]。能力预期错位常与许可问题一起在落地阶段集中暴露。

## 排查入口

1. 确认教师模型的许可是否允许「用其输出训练学生」这一用途[^posttrain-distillation]。
2. 确认是否要求署名，或是否要求蒸馏产物沿用相同许可[^posttrain-distillation]。
3. 确认是否限制商业竞争场景，据此划定蒸馏产物的可用范围[^posttrain-distillation]。
4. 记录教师与学生的分词器是否一致，决定走 logit 蒸馏还是退化为序列蒸馏[^posttrain-distillation]。
5. 规划数据配比：纯蒸馏数据容易让学生过拟合教师风格而丢失多样性，通常需要混入一定比例的真实任务数据；真实数据的获取同样有许可问题，参见[数据采集的许可与合规边界](../concept/data-collection-licensing.md)[^posttrain-distillation]。
6. 评估时用「学生对比教师」在留出集上的胜率与任务指标，而不是训练损失[^posttrain-distillation]。

相关页面：

- [蒸馏：logit 蒸馏、序列蒸馏与能力迁移](../source/posttrain-distillation.md)：本页所依据的资料摘要。
- [数据采集的许可与合规边界](../concept/data-collection-licensing.md)：真实数据与教师输出混合配比时的另一侧许可约束。
- [合成数据](../concept/synthetic-data.md)：教师输出作为训练数据的上游概念。

[^posttrain-distillation]: 28-posttrain-distillation.md，「合规与许可」「logit 蒸馏与序列蒸馏」「能迁移什么、不能迁移什么」「实践建议」各节。
