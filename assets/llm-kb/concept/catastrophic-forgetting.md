---
type: Concept
title: 灾难性遗忘与缓解
description: SFT 数据分布远窄于预训练，训久了会导致通用能力、长尾知识和其他语言表现下降，可用回放、低学习率、限制轮数、LoRA 与正则项缓解。
tags:
  - SFT
  - 灾难性遗忘
  - 微调
  - 对齐
  - 评测
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:42:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:02+08:00
x-wiki-brain-content-hash: sha256:047b05389d3fe40a34210e9d736f1c38067948665f967d69dd7457518960c8db
sources:
  - id: posttrain-sft
    resource: /raw/21-posttrain-sft.md
    title: 21-posttrain-sft.md
---

# 灾难性遗忘与缓解

## 现象

SFT 的数据分布远窄于预训练语料，训练久了会出现灾难性遗忘（catastrophic forgetting）：模型的通用能力、长尾知识、其他语言的表现下降[^posttrain-sft]。

典型表现是「训练集很好、线上变差」——SFT 验证集指标漂亮，但线上通用任务退化。原文建议此时优先怀疑格式过拟合与遗忘，而不是数据不够[^posttrain-sft]。

## 可能原因

- **数据分布过窄**：SFT 数据量通常只占预训练语料的极小比例，它更适合被理解为「行为与接口的再塑形」，而不是知识灌输；把 SFT 当知识注入通道、用大量百科问答去训，结果是模型学会了问答腔调却没学会事实，还更容易出现幻觉式的自信[^posttrain-sft]。
- **训练过久 / 学习率过大**：原文指出多数实现一到三个 epoch 就够[^posttrain-sft]。
- **全参微调扰动过大**：全参更新对原有权重的扰动大于参数高效方法[^posttrain-sft]。
- **只看 SFT 验证集**：缺少「通用能力回归」评测时，遗忘不会被及时发现[^posttrain-sft]。

## 排查入口

常见缓解手段（原文列举）[^posttrain-sft]：

1. 混入预训练数据做回放（replay），比例通常很小但有效；
2. 降低学习率、限制训练轮数，多数实现一到三个 epoch 就够；
3. 只训练部分参数（LoRA 等参数高效方法），减小对原有权重的扰动；
4. 用正则项约束输出分布偏离基座模型的程度；
5. 训练中持续跑一组「通用能力回归」评测，而不是只看 SFT 验证集。

实践顺序上，原文建议先定评测（任务成功率、格式合规率、拒答正确率、通用能力回归四类指标同时看），再做小规模消融：同一份数据比较全参微调与 LoRA、一轮与三轮、有无回放，最后才扩数据量[^posttrain-sft]。

相关页面：

- [21-posttrain-sft.md](../source/posttrain-sft.md)
- [监督微调（SFT）](../concept/supervised-fine-tuning.md)
- [SFT 训练检查清单](../procedure/sft-training-checklist.md)

[^posttrain-sft]: 21-posttrain-sft.md，「灾难性遗忘与缓解」「它真正在教什么」「实践建议」三节
