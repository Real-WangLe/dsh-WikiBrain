---
type: Source
title: 监督微调（SFT）：数据、损失与灾难性遗忘（资料摘要）
description: 一份讲 SFT 真正在教什么、数据质量与多样性、损失掩码与 packing、多轮样本处理、灾难性遗忘及实践建议的资料。
tags:
  - SFT
  - 监督微调
  - 数据质量
  - 灾难性遗忘
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:42:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:30+08:00
x-wiki-brain-content-hash: sha256:325c36ecbebc8c628849fb2cebb61aa67404b1f1b03ed86bb7fcfde8a0652af8
sources:
  - id: posttrain-sft
    resource: /raw/21-posttrain-sft.md
    title: 21-posttrain-sft.md
---

# 监督微调（SFT）：数据、损失与灾难性遗忘（资料摘要）

# 资料信息

- 标题：监督微调（SFT）：数据、损失与灾难性遗忘[^posttrain-sft]
- 版本、作者、生效日期：原文未给出[^posttrain-sft]
- 资料性质：面向工程实践的经验性说明，含少量可操作阈值（如忽略位取值、epoch 数量），但未给出实验数据与出处[^posttrain-sft]

# 覆盖范围

本资料把 SFT 定位为「行为与接口的再塑形」，而不是知识灌输：预训练已把语言能力与世界知识压进参数，SFT 数据量通常只占预训练语料的极小比例，因此它塑造的是指令跟随、输出格式、多轮对话的角色感、拒答与澄清的默认习惯；若模型答不出某个事实，靠堆 SFT 数据补知识效率很低，不如检索增强或继续预训练[^posttrain-sft]。资料同时指出把 SFT 当知识注入通道（用大量百科问答去训）会导致「学会问答腔调却没学会事实」，并更容易出现幻觉式的自信[^posttrain-sft]。相关概念页见 [监督微调（SFT）](../concept/supervised-fine-tuning.md)。

数据部分的核心结论是质量与多样性优先于数量：几千条精心筛选的样本往往胜过几十万条噪声数据；可操作做法包括去重与近重复检测、难度分层并按比例混合、用覆盖度清单逐项打勾（任务类型、长度分布、语言、拒答与澄清场景）、保持风格一致，因为同一份数据里互相矛盾的格式偏好会让模型学到「随机挑一种」[^posttrain-sft]。展开见 [SFT 数据质量与多样性](../concept/sft-data-quality.md)。

训练实现部分讲了三件事：只对回答部分计算损失，把输入部分标签置为忽略位（常见实现里是 -100），多轮样本逐轮掩码、系统提示与用户输入全部忽略；packing 把多条短样本拼进定长序列以提高吞吐，但必须用注意力掩码或按样本重置位置编码来隔离，否则后一条样本的注意力会落到前一条的答案上，且这类 bug 不报错、只让评估分数莫名偏低或偏「背答案」；截断策略上优先保留答案完整，超长时对输入做截断或直接丢弃该样本[^posttrain-sft]。展开见 [SFT 损失掩码与 packing](../concept/sft-loss-masking-and-packing.md)。

灾难性遗忘部分说明：SFT 数据分布远窄于预训练，训久了会出现通用能力、长尾知识、其他语言表现下降；缓解手段包括混入预训练数据做回放（比例通常很小但有效）、降低学习率并限制训练轮数（多数实现一到三个 epoch 就够）、只训练部分参数（LoRA 等参数高效方法）、用正则项约束输出分布偏离基座模型的程度，以及训练中持续跑一组「通用能力回归」评测而不是只看 SFT 验证集[^posttrain-sft]。展开见 [灾难性遗忘](../concept/catastrophic-forgetting.md)。

实践建议的顺序是：先定评测（任务成功率、格式合规率、拒答正确率、通用能力回归四类指标同时看），再做小规模消融（同一份数据比较全参微调与 LoRA、一轮与三轮、有无回放），最后才扩数据量；若出现「训练集很好、线上变差」，优先怀疑格式过拟合与遗忘，而不是数据不够[^posttrain-sft]。可对照 [SFT 训练检查清单](../procedure/sft-training-checklist.md) 执行。

本资料未覆盖的内容：未给出具体数据集名称与规模、未给出各缓解手段的量化收益、未给出评测集构造方法与判定阈值、未讨论偏好优化与强化学习阶段的具体算法[^posttrain-sft]。文末延伸阅读列出 InstructGPT、FLAN、LIMA、Self-Instruct 与 Hugging Face TRL 文档中的 SFTTrainer 部分，但正文未展开其内容[^posttrain-sft]。

[^posttrain-sft]: /raw/21-posttrain-sft.md（《监督微调（SFT）：数据、损失与灾难性遗忘》全文）
