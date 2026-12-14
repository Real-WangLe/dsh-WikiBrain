---
type: Procedure
title: 蒸馏落地检查清单：数据配比、评估与许可
description: 落地蒸馏前先确认教师许可，再混入真实任务数据做配比实验，用学生对比教师胜率与任务指标评估，并分别评估量化与蒸馏的损失。
tags:
  - 蒸馏
  - 数据配比
  - 评估
  - 合规许可
  - 落地检查
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:44:00+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:08+08:00
x-wiki-brain-content-hash: sha256:749b9d72a9fefb390345f5c220462c9492f5ce98e906c7890b4384dc1d3fbe28
sources:
  - id: posttrain-distillation
    resource: /raw/28-posttrain-distillation.md
    title: 28-posttrain-distillation.md
---

# 蒸馏落地检查清单：数据配比、评估与许可

本清单依据 [蒸馏：logit 蒸馏、序列蒸馏与能力迁移](../source/posttrain-distillation.md) 整理，用于在真正投入训练前逐项确认。

# 适用条件

- 目标是把较大或较强的教师模型的能力转移到更小或更便宜的学生模型上，以降低推理成本[^posttrain-distillation]。
- 计划使用教师模型的输出（概率分布或生成文本）作为训练学生的信号[^posttrain-distillation]。
- 需要事先判断蒸馏产物能否商用、是否要求署名或沿用相同许可[^posttrain-distillation]。
- 不适用：把蒸馏当作「免费获得同等能力」的捷径。原文明确指出这是常见误区，蒸馏能显著缩小差距但很难完全消除，教师越强、学生越小差距越明显[^posttrain-distillation]。

# 步骤

1. 先确认教师模型的许可：核对服务条款是否允许用其输出训练学生、是否要求署名或沿用相同许可、是否限制商业竞争场景；这一步直接决定蒸馏产物的可用范围，详见 [蒸馏的合规与许可](../concept/distillation-licensing.md)[^posttrain-distillation]。
2. 选择蒸馏信号类型：logit 蒸馏让学生匹配教师在每个词上的完整分布（损失通常是教师分布与学生分布之间的 KL 散度，常与真实标签的交叉熵加权组合），序列蒸馏只做教师生成文本上的下一词预测；两者的信息量与实现成本不同，详见 [知识蒸馏](../concept/knowledge-distillation.md)[^posttrain-distillation]。
3. 检查词表对齐：教师与学生分词器不同时 logit 无法直接对齐，需要做词表映射，或退化为序列蒸馏[^posttrain-distillation]。
4. 若存储与通信开销受限，可用截断到前若干名或带温度的 softmax 近似教师分布作为折中方案[^posttrain-distillation]。
5. 评估是否需要在线蒸馏：让学生自己生成序列、再由教师逐词打分，可缓解「训练时见教师输出、推理时自己生成」的曝光偏差，在长序列生成上通常更稳；代价是必须同时跑两个模型，教师前向是额外开销[^posttrain-distillation]。
6. 做数据配比实验：纯蒸馏数据容易让学生过拟合教师的风格而丢失多样性，通常需要混入一定比例的真实任务数据（原文未给出具体比例），相关背景见 [合成数据](../concept/synthetic-data.md) 与 [SFT 数据质量](../concept/sft-data-quality.md)[^posttrain-distillation]。
7. 确定评估口径：用「学生对比教师」在留出集上的胜率，以及任务指标，而不是训练损失来评估效果[^posttrain-distillation]。
8. 若目标是压缩部署成本并叠加量化：分别评估量化与蒸馏各自带来的损失，避免把小误差累积成不可用[^posttrain-distillation]。
9. 校准能力预期：区分较易迁移（输出格式与风格、常见任务的解题套路、语言与术语习惯、拒答边界）、部分迁移（推理链的步骤结构、取决于教师覆盖度的领域知识）与较难迁移（长上下文细节保持、复杂多步规划、罕见知识召回），详见 [蒸馏的能力迁移边界](../concept/distillation-capability-transfer.md)[^posttrain-distillation]。

# 注意

- 许可不是纯法律细节：部分商用接口明确禁止用其输出训练竞争模型，部分开放权重许可对「用输出改进其他模型」有额外限制，必须在训练前确认[^posttrain-distillation]。
- 序列蒸馏丢掉了分布信息，但实现简单、可直接复用现有监督微调流程，且不受教师与学生词表不一致的限制；不要因为「信息量少」而忽略它的工程价值[^posttrain-distillation]。
- 软标签比硬标签提供更多信息，这一优势在学生容量较小、数据较少时更明显[^posttrain-distillation]。
- 学生容量不够时，教师的表现无法被「压」进去；容量红利属于较难迁移的部分[^posttrain-distillation]。
- 原文未给出数据配比的具体比例、胜率阈值或损失容差，落地时需自行实验确定，不要套用未经出处的数值[^posttrain-distillation]。

[^posttrain-distillation]: 28-posttrain-distillation.md，《蒸馏：logit 蒸馏、序列蒸馏与能力迁移》
