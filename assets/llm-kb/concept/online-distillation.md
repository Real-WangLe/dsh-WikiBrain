---
type: Concept
title: 在线蒸馏与曝光偏差
description: 让学生在自己生成的序列上接受教师逐词打分，以缓解训练与推理分布不匹配，代价是双模型前向开销与错误状态处理。
tags:
  - 蒸馏
  - 曝光偏差
  - 训练分布
  - 模型压缩
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:44:00+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:32+08:00
x-wiki-brain-content-hash: sha256:bd0e33b1303d120b5ddce66481edadec74b6320260935b231818ffb4d672b099
sources:
  - id: posttrain-distillation
    resource: /raw/28-posttrain-distillation.md
    title: 28-posttrain-distillation.md
---

# 在线蒸馏与曝光偏差

## 现象

- 传统蒸馏用教师生成的序列训练学生，学生会遇到「训练时见的是教师的输出、推理时要自己生成」的分布不匹配[^posttrain-distillation]。
- 这种不匹配即曝光偏差（exposure bias）；在线蒸馏能缓解它，在长序列生成上通常更稳[^posttrain-distillation]。

## 可能原因

- 序列蒸馏只使用教师生成的文本做普通的下一词预测，学生从未在自己实际到达过的状态上受过训练[^posttrain-distillation]。
- 在线蒸馏的做法是：让学生自己生成序列，再由教师对这些序列逐词打分，学生在这个自己到达过的状态上学习[^posttrain-distillation]。
- 代价是必须同时跑两个模型，教师前向是额外开销，且要处理学生生成中的错误状态[^posttrain-distillation]。
- 这些「学生才会犯的错」正是价值所在：教师在这些错误状态上给出纠正信号[^posttrain-distillation]。

## 排查入口

- 先分清信号类型：logit 蒸馏传递教师完整分布，序列蒸馏只传递文本序列，二者信息量差别很大；概念背景见 [知识蒸馏](../concept/knowledge-distillation.md)[^posttrain-distillation]。
- 词表对齐是前置约束：教师与学生分词器不同时 logit 无法直接对齐，需要做词表映射或退化为序列蒸馏[^posttrain-distillation]。
- 评估方式：用「学生对比教师」在留出集上的胜率、以及任务指标，而不是训练损失[^posttrain-distillation]。
- 数据配比：纯蒸馏数据容易让学生过拟合教师风格而丢失多样性，通常需要混入一定比例的真实任务数据（原文未给出具体比例）[^posttrain-distillation]。
- 合规前置检查：确认教师模型的许可是否允许用其输出训练学生、是否要求署名或沿用相同许可、是否限制商业竞争场景[^posttrain-distillation]。
- 原始资料摘要见 [蒸馏：logit 蒸馏、序列蒸馏与能力迁移](../source/posttrain-distillation.md)[^posttrain-distillation]。

[^posttrain-distillation]: 28-posttrain-distillation.md，《蒸馏：logit 蒸馏、序列蒸馏与能力迁移》「在线蒸馏」「能迁移什么、不能迁移什么」「合规与许可」「实践建议」各节。
