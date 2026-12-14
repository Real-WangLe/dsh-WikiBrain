---
type: Procedure
title: SFT 训练与评估检查清单
description: 先定任务成功率、格式合规率、拒答正确率与通用能力回归四类指标，再做全参微调与 LoRA、一轮与三轮、有无回放的小规模消融，最后才扩数据量。
tags:
  - SFT
  - 监督微调
  - 评测
  - 灾难性遗忘
  - 排障
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:42:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:25+08:00
x-wiki-brain-content-hash: sha256:0ce79d092ebd1362343d2cab6405847e9baed42cce97a407d99436774e540ff1
sources:
  - id: posttrain-sft
    resource: /raw/21-posttrain-sft.md
    title: 21-posttrain-sft.md
---

# SFT 训练与评估检查清单

本清单把 [监督微调（SFT）](../concept/supervised-fine-tuning.md) 的落地顺序固定为「先定评测 → 再做小规模消融 → 最后扩数据量」，避免一上来就堆数据、训完才发现线上变差[^posttrain-sft]。原始资料见 [21-posttrain-sft.md](../source/posttrain-sft.md)。

# 适用条件

- 模型「知道但答得不像助手」：不守格式、不追问、不给步骤，属于行为与接口问题，SFT 对症下药[^posttrain-sft]。
- 模型答不出某个事实时，靠堆 SFT 数据补知识效率很低，应改走检索增强或继续预训练，不要用本清单[^posttrain-sft]。
- 已经准备好「输入—理想输出」成对数据，且数据经过 [SFT 数据质量](../concept/sft-data-quality.md) 的去重、难度分层与覆盖度检查[^posttrain-sft]。
- 训练侧已确认 [损失掩码与 packing](../concept/sft-loss-masking-and-packing.md) 的实现正确，否则评估分数会莫名偏低或偏「背答案」[^posttrain-sft]。

# 步骤

1. 先定四类评测指标，并同时看：任务成功率、格式合规率、拒答正确率、通用能力回归[^posttrain-sft]。
2. 固定同一份数据做小规模消融，比较全参微调与 LoRA 两种训练方式[^posttrain-sft]。
3. 在同一份数据上比较一轮与三轮训练轮数的影响[^posttrain-sft]。
4. 在同一份数据上比较混入预训练数据做回放与不做回放的差异[^posttrain-sft]。
5. 消融结论确定后，才扩大数据量[^posttrain-sft]。
6. 训练过程中持续跑一组「通用能力回归」评测，而不是只看 SFT 验证集，用于观察 [灾难性遗忘](../concept/catastrophic-forgetting.md)[^posttrain-sft]。
7. 出现「训练集很好、线上变差」时，优先怀疑格式过拟合与遗忘，而不是数据不够[^posttrain-sft]。

# 注意

- 数据侧：完全重复会让模型死记模板，语义近重复同样降低多样性收益；同一份数据里出现互相矛盾的格式偏好，模型会学到「随机挑一种」[^posttrain-sft]。
- 数据量级：公开经验里几千条精心筛选的样本往往胜过几十万条噪声数据[^posttrain-sft]。
- 损失掩码：只对回答部分计算损失，输入部分标签置为忽略位（常见实现里是 -100）；多轮样本要逐轮掩码，系统提示与用户输入全部忽略[^posttrain-sft]。
- packing：多条短样本拼进同一定长序列时必须用注意力掩码或按样本重置位置编码来隔离，否则后一条样本的注意力会落到前一条的答案上，训练信号被污染，且这类 bug 不会报错[^posttrain-sft]。
- 截断策略：从尾部截断会切掉答案，从头部截断会切掉指令；常见做法是优先保留答案完整，超长时对输入做截断或直接丢弃该样本[^posttrain-sft]。
- 训练轮数：多数实现一到三个 epoch 就够，配合降低学习率可缓解遗忘[^posttrain-sft]。
- 其他缓解遗忘的手段：混入预训练数据做回放（比例通常很小但有效）、只训练部分参数（LoRA 等参数高效方法）、用正则项约束输出分布偏离基座模型的程度[^posttrain-sft]。
- 常见误区：把 SFT 当知识注入通道，用大量百科问答去训，结果是模型学会了问答腔调却没学会事实，还更容易出现幻觉式的自信[^posttrain-sft]。

[^posttrain-sft]: 21-posttrain-sft.md，《监督微调（SFT）：数据、损失与灾难性遗忘》全文（含「实践建议」「数据：质量与多样性优先于数量」「损失掩码、packing 与多轮样本」「灾难性遗忘与缓解」各节）。
