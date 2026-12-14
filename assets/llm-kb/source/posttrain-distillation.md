---
type: Source
title: 蒸馏：logit 蒸馏、序列蒸馏与能力迁移（资料摘要）
description: 一份讲教师到学生蒸馏的资料：logit 蒸馏与序列蒸馏的信号差异、在线蒸馏缓解曝光偏差、能力迁移边界、教师输出许可与落地实践建议。
tags:
  - 蒸馏
  - 模型压缩
  - 能力迁移
  - 许可合规
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:44:00+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:44+08:00
x-wiki-brain-content-hash: sha256:34ad7067c22c95da84054cb33887681a198c1a90c3b8985e16cbe7f38b09fd55
sources:
  - id: posttrain-distillation
    resource: /raw/28-posttrain-distillation.md
    title: 28-posttrain-distillation.md
---

# 蒸馏：logit 蒸馏、序列蒸馏与能力迁移（资料摘要）

# 资料信息

- 资料标题：蒸馏：logit 蒸馏、序列蒸馏与能力迁移[^posttrain-distillation]
- 原始文件：`/raw/28-posttrain-distillation.md`[^posttrain-distillation]
- 版本、作者、生效日期：原文未给出[^posttrain-distillation]
- 主题定位：把较大或较强的教师模型的能力转移到更小或更便宜的学生模型上，既是降低推理成本的主要手段，也是「用强模型产出数据来训练弱模型」整套流程的理论基础[^posttrain-distillation]

# 覆盖范围

## 讲了什么

**两类蒸馏信号。** 资料把蒸馏信号分为教师输出的概率分布（logit）与教师生成的文本序列两类，并强调二者能传递的信息量差别很大[^posttrain-distillation]。logit 蒸馏又称软标签蒸馏，让学生匹配教师在每个词上的完整分布，损失通常是教师分布与学生分布之间的 KL 散度，常与真实标签的交叉熵加权组合；软标签比硬标签提供更多信息，在学生容量较小、数据较少时更明显[^posttrain-distillation]。序列蒸馏只使用教师生成的文本做普通下一词预测，丢掉分布信息但实现简单、可直接复用现有监督微调流程，且不受教师与学生词表不一致的限制[^posttrain-distillation]。详见 [知识蒸馏](../concept/knowledge-distillation.md)。

**工程折中与词表约束。** 资料给出一个折中做法：用截断到前若干名或带温度的 softmax 近似教师分布，以降低存储与通信开销[^posttrain-distillation]。实际约束是词表对齐——教师与学生分词器不同时 logit 无法直接对齐，需要做词表映射或退化为序列蒸馏[^posttrain-distillation]，相关背景见 [分词器与模型不匹配](../concept/tokenizer-model-mismatch.md)。

**在线蒸馏。** 传统蒸馏存在「训练时见的是教师的输出、推理时要自己生成」的分布不匹配；在线蒸馏让学生自己生成序列、再由教师逐词打分，学生在自己到达过的状态上学习，从而缓解曝光偏差（exposure bias），在长序列生成上通常更稳[^posttrain-distillation]。代价是必须同时跑两个模型，教师前向是额外开销，且要处理学生生成中的错误状态[^posttrain-distillation]。详见 [在线蒸馏](../concept/online-distillation.md)。

**能力迁移的边界。** 资料按迁移难度分三档：较易迁移的是输出格式与风格、常见任务的解题套路、语言与术语习惯、拒答边界；部分迁移的是推理链的步骤结构（学生能模仿形式但不一定复制能力）与领域知识（取决于教师覆盖度）；较难迁移的是教师规模带来的容量红利，例如长上下文中的细节保持、复杂多步规划、罕见知识的召回[^posttrain-distillation]。资料明确指出常见误区是把蒸馏当作免费获得同等能力的捷径：蒸馏能显著缩小差距，但很难完全消除，教师越强、学生越小，差距越明显[^posttrain-distillation]。详见 [蒸馏的能力迁移边界](../concept/distillation-capability-transfer.md)。

**合规与许可。** 用教师模型的输出训练学生，涉及教师模型的服务条款与许可：部分商用接口明确禁止用其输出训练竞争模型，部分开放权重许可对「用输出改进其他模型」有额外限制[^posttrain-distillation]。落地时应确认教师模型的许可是否允许该用途、是否要求署名或沿用相同许可、是否限制商业竞争场景，因为这直接决定蒸馏产物的可用范围[^posttrain-distillation]。详见 [教师输出的许可问题](../concept/distillation-licensing.md) 与 [数据采集与许可](../concept/data-collection-licensing.md)。

**实践建议。** 先做数据配比实验：纯蒸馏数据容易让学生过拟合教师的风格而丢失多样性，通常需要混入一定比例的真实任务数据；评估用「学生对比教师」在留出集上的胜率以及任务指标，而不是训练损失；若目标是压缩部署成本，量化与蒸馏可以叠加，但要分别评估各自带来的损失，避免小误差累积成不可用[^posttrain-distillation]。可操作版本见 [蒸馏落地检查清单](../procedure/distillation-implementation-checklist.md)，蒸馏数据本身属于 [合成数据](../concept/synthetic-data.md) 的一类用法。

## 没讲什么

- 未给出任何具体数值阈值、温度取值、数据配比比例或模型规模，原文均未给出[^posttrain-distillation]。
- 未给出具体教师/学生模型型号、分词器名称或许可条款原文，只作类别性描述[^posttrain-distillation]。
- 未涉及训练框架、显存与吞吐等工程实现细节[^posttrain-distillation]。

## 延伸阅读（原文列出）

Distilling the Knowledge in a Neural Network；Sequence-Level Knowledge Distillation；MiniLLM: Knowledge Distillation of Large Language Models；On-Policy Distillation of Language Models: Learning from Self-Generated Mistakes；The False Promise of Imitating Proprietary LLMs[^posttrain-distillation]。

[^posttrain-distillation]: 28-posttrain-distillation.md（蒸馏：logit 蒸馏、序列蒸馏与能力迁移）
